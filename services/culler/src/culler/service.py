"""The running service: one worker thread does the runs one after another (the models are not
shared between threads), the watcher feeds it new uploads, the API only queues and reads."""

from __future__ import annotations

import logging
import queue
import threading
import time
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

# A watched run (started by a page that keeps asking about it) stops when nobody has asked for this long.
UNWATCHED_SECONDS = 30.0
# Phases in which the run writes to Immich: it can't be stopped half way through them.
WRITING_PHASES = ("applying", "checking tags")


class RunStopped(Exception):
    """Raised inside a run when it was asked to stop; the run ends as `stopped`."""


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
        # Stopping: why each run was asked to stop, when a page last asked about each watched run,
        # the runs still waiting in the queue, and the runs writing to Immich (they can't stop now).
        self._stop_lock = threading.Lock()
        self._stops: dict[str, str] = {}
        self._watched: dict[str, float] = {}
        self._queued: set[str] = set()
        self._writing: set[str] = set()
        self.clock: Callable[[], float] = time.monotonic
        self._worker = threading.Thread(target=self._work, name="worker", daemon=True)
        self._reaper = threading.Thread(target=self._reap, name="reaper", daemon=True)
        self._stopping = threading.Event()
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
        self._reaper.start()
        if watch:
            self.watcher.start()

    def stop(self) -> None:
        self.watcher.stop()
        self._stopping.set()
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
        watched: bool = False,
    ) -> str:
        """`watched`: the caller keeps asking about the run (GET /runs/{id}); when it stops asking for
        UNWATCHED_SECONDS (its page was closed), the run stops."""
        if forget and (not release or dry_run):
            raise ValueError("forget: only when taking the culler's stacks apart (release, not a dry run)")
        parsed = Scope.from_json(scope)
        run_overrides(self.cfg, options)  # validate now, so the caller hears about bad options
        parsed_edits = Edits.from_json(edits)
        rid = new_run_id()
        self.store.create_run(
            rid, origin, parsed.to_json(), options, dry_run, source_run, force=force, edits=parsed_edits.to_json()
        )
        with self._stop_lock:
            self._queued.add(rid)
            if watched:
                self._watched[rid] = self.clock()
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
        with self._stop_lock:
            self._queued.add(rid)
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

    def stop_run(self, run_id: str, why: str = "Stopped") -> None:
        """Stops a queued or running run. A queued run ends at once; a running one at its next photo
        (what it measured so far stays cached). Not while it writes to Immich."""
        with self._stop_lock:
            run = self._run_or_fail(run_id)
            if run["status"] not in ("queued", "running"):
                raise RunError("this run has already ended")
            if run_id in self._writing:
                raise RunError("it is saving to Immich and can't be stopped now")
            self._stop(run_id, why)

    def _stop(self, run_id: str, why: str) -> None:
        """With _stop_lock held."""
        self._stops.setdefault(run_id, why)
        if run_id in self._queued:
            self._queued.discard(run_id)
            self._watched.pop(run_id, None)
            self.store.update_run(run_id, status="stopped", phase=None, error=self._stops[run_id], finished_at=utcnow())

    def _unwatched(self, run_id: str) -> bool:
        seen = self._watched.get(run_id)
        return seen is not None and self.clock() - seen > UNWATCHED_SECONDS

    def reap(self) -> None:
        """Stops the watched runs nobody asked about for UNWATCHED_SECONDS (the reaper thread's step)."""
        with self._stop_lock:
            for rid in [r for r in self._watched if self._unwatched(r) and r not in self._writing]:
                log.info("run %s: nobody is watching it any more, stopping it", rid)
                self._stop(rid, "Stopped: the page that started it was closed")

    def _reap(self) -> None:
        while not self._stopping.wait(5):
            try:
                self.reap()
            except Exception:
                log.exception("reaper")

    def _check_stop(self, run_id: str, phase: str) -> None:
        """Called at each step of a run: raises RunStopped when it should stop (never once it writes)."""
        with self._stop_lock:
            if phase in WRITING_PHASES:
                self._writing.add(run_id)
            if run_id in self._writing:
                return
            if run_id not in self._stops and self._unwatched(run_id):
                self._stops[run_id] = "Stopped: the page that started it was closed"
            if why := self._stops.get(run_id):
                raise RunStopped(why)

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
            with self._stop_lock:
                self._queued.discard(rid)
                if rid in self._stops:  # stopped while it waited (already marked)
                    self._stops.pop(rid)
                    continue
                self.store.update_run(rid, status="running", phase="starting")

            def progress(phase: str, done: int, total: int, rid: str = rid) -> None:
                self._check_stop(rid, phase)
                self.store.update_run(rid, phase=phase, done=done, total=total)

            def partial(item: dict[str, Any], rid: str = rid) -> None:
                with self._partials_lock:
                    self._partials.setdefault(rid, []).append(item)

            try:
                self._check_stop(rid, "starting")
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
            except RunStopped as e:
                log.info("run %s: %s", rid, e)
                self.store.update_run(rid, status="stopped", phase=None, error=str(e), finished_at=utcnow())
            except Exception as e:
                log.exception("run %s failed", rid)
                self.store.update_run(rid, status="failed", phase=None, error=str(e), finished_at=utcnow())
            finally:
                with self._partials_lock:
                    self._partials.pop(rid, None)
                with self._stop_lock:
                    for d in (self._stops, self._watched):
                        d.pop(rid, None)
                    self._writing.discard(rid)

    def run(self, run_id: str, since: int | None = None) -> dict[str, Any] | None:
        """The stored run; with `since`, while it runs, also `partial`: the photos measured or
        scored after the first `since` (`items`), and where to go on from (`next`)."""
        with self._stop_lock:
            if run_id in self._watched:
                self._watched[run_id] = self.clock()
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
