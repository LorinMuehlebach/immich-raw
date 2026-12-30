"""The running service: one worker thread does the runs one after another (the models are not
shared between threads), the watcher feeds it new uploads, the API only queues and reads."""

from __future__ import annotations

import logging
import queue
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from culler import __version__
from culler.config import Config, run_overrides
from culler.features import Analyzer
from culler.immich import ImmichClient
from culler.planner import SINGLE_PREFIX
from culler.runner import Edits, RunError, Runner, Scope, new_run_id
from culler.store import Store, utcnow
from culler.suggest import summarize
from culler.watcher import Watcher

log = logging.getLogger(__name__)


@dataclass
class _Job:
    """One queued run or undo for the worker thread."""

    kind: str  # run | undo
    run_id: str
    scope: Scope | None = None
    dry_run: bool = True
    options: dict | None = None
    force: bool = False
    release: bool = False
    forget: bool = False  # with release: also drop the photos' cached measurements
    edits: Edits = field(default_factory=Edits)
    before: Callable[[], None] | None = None
    after: Callable[[], None] | None = None
    undo_of: str | None = None


class Service:
    def __init__(
        self,
        cfg: Config,
        client: ImmichClient | None = None,
        store: Store | None = None,
        analyzer: Callable[[Config], Analyzer] | None = None,
    ):
        self.cfg = cfg
        self.client = client or ImmichClient(cfg.immich_url, cfg.api_key)
        self.store = store or Store(cfg.data_dir / "culler.sqlite")
        self.runner = Runner(cfg, self.client, self.store, analyzer or (lambda c: Analyzer(c)))
        self.owner_id: str | None = None
        self.owner_email: str | None = None
        self._jobs: queue.Queue = queue.Queue()
        # The running run's photos measured so far (Runner.run's `partial`), until it ends.
        self._partials: dict[str, list[dict[str, Any]]] = {}
        self._partials_lock = threading.Lock()
        self._worker = threading.Thread(target=self._work, name="worker", daemon=True)
        self.watcher = Watcher(
            cfg.watcher, self.client, self.store, lambda scope, dry: self.submit_run(scope, dry, None, "watcher")
        )

    def start(self, watch: bool = True) -> None:
        me = self.client.me()
        self.owner_id, self.owner_email = me["id"], me.get("email")
        known = self.store.get("owner")
        if known and known != self.owner_id:
            raise RuntimeError("the data volume belongs to another Immich user: use a new one for this API key")
        self.store.set("owner", self.owner_id)
        self.store.fail_unfinished_runs()
        self._worker.start()
        if watch:
            self.watcher.start()

    def stop(self) -> None:
        self.watcher.stop()
        self._jobs.put(None)

    # --- queueing -----------------------------------------------------------------------------------
    def submit_run(
        self,
        scope: dict[str, Any],
        dry_run: bool,
        options: dict | None,
        origin: str,
        force: bool = False,
        release: bool = False,
        source_run: str | None = None,
        before: Callable[[], None] | None = None,
        after: Callable[[], None] | None = None,
        edits: dict | None = None,
        forget: bool = False,
    ) -> str:
        if forget and (not release or dry_run):
            raise ValueError("forget: only when taking the culler's stacks apart (release, not a dry run)")
        parsed = Scope.from_json(scope)
        run_overrides(self.cfg, options)  # validate now, so the caller hears about bad options
        parsed_edits = Edits.from_json(edits)
        rid = new_run_id()
        self.store.create_run(
            rid, origin, parsed.to_json(), options, dry_run, source_run, force=force, edits=parsed_edits.to_json()
        )
        self._jobs.put(
            _Job("run", rid, parsed, dry_run, options, force, release, forget, parsed_edits, before=before, after=after)
        )
        return rid

    def submit_apply(self, run_id: str) -> str:
        run = self._run_or_fail(run_id)
        if not run["dryRun"]:
            raise RunError("this run was already applied")
        return self.submit_run(
            run["scope"], False, run["options"], "apply", force=run["force"], source_run=run_id, edits=run["edits"]
        )

    def submit_undo(self, run_id: str) -> str:
        run = self._run_or_fail(run_id)
        if run["dryRun"] or run["status"] != "done":
            raise RunError("only finished, applied runs can be undone")
        if run["undoneAt"]:
            raise RunError("this run was already undone")
        rid = new_run_id()
        self.store.create_run(rid, "undo", run["scope"], None, False, source_run=run_id)
        self._jobs.put(_Job("undo", rid, undo_of=run_id))
        return rid

    def submit_best(self, group_id: str, asset_id: str) -> str:
        ids = self.runner.group_assets(group_id)
        if asset_id not in ids:
            raise RunError("that photo is not in this stack")
        return self.submit_run(
            {"kind": "assets", "ids": ids}, False, None, "pick", before=lambda: self.runner.pin(group_id, asset_id)
        )

    def submit_recull(self, group_id: str) -> str:
        return self.submit_run(
            {"kind": "assets", "ids": self.runner.group_assets(group_id)}, False, None, "recull", force=True
        )

    def submit_ungroup(self, group_id: str) -> str:
        ids = self.runner.group_assets(group_id)
        frames = {s.frame_id for s in self.store.asset_states(ids).values()}
        return self.submit_run(
            {"kind": "assets", "ids": ids},
            False,
            None,
            "ungroup",
            release=True,
            after=lambda: self.store.set_excluded(frames, "ungrouped"),
        )

    def _run_or_fail(self, run_id: str) -> dict:
        run = self.store.run(run_id)
        if not run:
            raise RunError("unknown run")
        return run

    # --- the worker ---------------------------------------------------------------------------------
    def _work(self) -> None:
        while True:
            job = self._jobs.get()
            if job is None:
                return
            rid = job.run_id
            self.store.update_run(rid, status="running", phase="starting")

            def progress(phase: str, done: int, total: int, rid: str = rid) -> None:
                self.store.update_run(rid, phase=phase, done=done, total=total)

            def partial(item: dict[str, Any], rid: str = rid) -> None:
                with self._partials_lock:
                    self._partials.setdefault(rid, []).append(item)

            try:
                if job.kind == "run":
                    if job.before:
                        job.before()
                    report = self.runner.run(
                        rid,
                        job.scope,
                        job.dry_run,
                        job.options,
                        force=job.force,
                        release=job.release,
                        edits=job.edits,
                        progress=progress,
                        partial=partial,
                    )
                    if job.after:
                        job.after()
                    if job.forget:
                        ids = self.runner.collect(job.scope, self.cfg)
                        report["forgotten"] = self.store.forget_measurements(ids)
                else:
                    report = self.runner.undo(job.undo_of)
                self.store.update_run(
                    rid, status="done", phase=None, report=report, summary=run_summary(report), finished_at=utcnow()
                )
            except Exception as e:
                log.exception("run %s failed", rid)
                self.store.update_run(rid, status="failed", phase=None, error=str(e), finished_at=utcnow())
            finally:
                with self._partials_lock:
                    self._partials.pop(rid, None)

    def run(self, run_id: str, since: int | None = None) -> dict[str, Any] | None:
        """The stored run; with `since`, while it runs, also `partial`: the photos measured or
        scored after the first `since` (`items`), and where to go on from (`next`)."""
        run = self.store.run(run_id)
        if run is None or since is None:
            return run
        with self._partials_lock:
            items = list(self._partials.get(run_id, ()))
        since = max(0, since)
        run["partial"] = {"items": items[since:], "next": max(since, len(items))}
        return run

    # --- reading --------------------------------------------------------------------------------------
    def lookup(self, ids: list[str]) -> tuple[dict[str, Any], dict[str, Any]]:
        """What the filmstrip shows for each photo: its stack, role, reason and measurements; and
        the marks for deletion (also of photos in no stack, which are not in the first)."""
        out: dict[str, Any] = {}
        marks: dict[str, Any] = {}
        for aid, s in self.store.asset_states(ids).items():
            m = s.meta or {}
            if m.get("mark"):
                marks[aid] = {"reason": m["mark"], "metrics": m.get("markMetrics") or {}, "frameId": s.frame_id}
            single = s.group_id.startswith(SINGLE_PREFIX)
            # A photo in no stack is only here when auto select set it aside (it has a role then).
            if single and not m.get("role"):
                continue
            out[aid] = {
                "groupId": None if single else s.group_id,
                "frameId": s.frame_id,
                "role": m.get("role"),
                "reason": m.get("reason"),
                "rank": m.get("rank"),
                "groupSize": m.get("groupSize"),
                "pinned": m.get("pinned", False),
                "closeCall": m.get("closeCall", False),
                "margin": m.get("margin"),
                "metrics": m.get("metrics", {}),
                "runId": m.get("runId"),
            }
        return out, marks

    def picks(self) -> dict[str, Any]:
        """How often the user chose another best than the culler, why, and settings that would agree."""
        return summarize(self.store.picks(), self.store.active_group_count(), self.cfg)

    def health(self) -> dict[str, Any]:
        return {
            "ok": self.owner_id is not None,
            "version": __version__,
            "eyes": self.runner.eyes_available(),
            "people": self.runner.people_available(),
            "aesthetic": self.runner.aesthetic_available(),
            "tagRoot": self.cfg.tags.root,
        }


def run_summary(report: dict[str, Any]) -> dict[str, Any]:
    if "counts" in report:
        return {**report["counts"], "errors": len(report.get("errors", []))}
    return {
        "changes": len(report.get("changes", [])),
        "errors": len(report.get("errors", [])),
        "notes": report.get("notes", []),
    }
