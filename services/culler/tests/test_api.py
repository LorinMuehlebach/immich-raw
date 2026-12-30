from __future__ import annotations

import threading
import time
import tomllib
from pathlib import Path

import httpx
import pytest
from conftest import asset, make_scene, variant
from fake_immich import FakeImmich
from fastapi.testclient import TestClient
from test_runner import SPECS, TinyEmbedder, jpeg

from culler.api import create_app
from culler.auth import Authenticator
from culler.config import Config
from culler.features import Analyzer
from culler.service import Service
from culler.store import Store

BASE = "/immich-raw/culler/api/v1"
OWNER = {"immich_access_token": "good"}
OTHER = {"immich_access_token": "other"}
WRITE = {"X-Raw-Editor": "1"}


def immich_users(request: httpx.Request) -> httpx.Response:
    cookie = request.headers.get("cookie", "")
    if "immich_access_token=good" in cookie or request.headers.get("x-api-key") == "key":
        return httpx.Response(200, json={"id": "owner"})
    if "immich_access_token=other" in cookie:
        return httpx.Response(200, json={"id": "someone-else"})
    return httpx.Response(401, json={"message": "Invalid user token"})


@pytest.fixture
def client(tmp_path):
    scenes = {k: make_scene(seed, h=480, w=720) for k, seed in (("A", 1), ("B", 2), ("C", 3))}
    immich = FakeImmich()
    for aid, (scene, sec, kw) in SPECS.items():
        immich.add(asset(aid, f"{aid}.jpg", sec, make="Fuji", model="X-T5"), jpeg(variant(scenes[scene], **kw)))
    cfg = Config(data_dir=tmp_path, webhook_secret="s3cret")
    service = Service(
        cfg, immich, Store(tmp_path / "c.sqlite"), lambda c: Analyzer(c, embedder=TinyEmbedder(), load_models=False)
    )
    service.start(watch=False)
    auth = Authenticator("http://immich", lambda: service.owner_id, transport=httpx.MockTransport(immich_users))
    with TestClient(create_app(service, auth)) as c:
        c.immich = immich
        c.service = service
        yield c
    service.stop()


def wait(c: TestClient, run_id: str) -> dict:
    for _ in range(200):
        r = c.get(f"{BASE}/runs/{run_id}", cookies=OWNER).json()
        if r["status"] in ("done", "failed", "stopped"):
            return r
        time.sleep(0.05)
    raise AssertionError("run did not finish")


def test_health_needs_no_login(client):
    assert client.get(f"{BASE}/health").json()["ok"] is True


def test_health_reports_the_cullers_own_version(client):
    pyproject = tomllib.loads((Path(__file__).parents[1] / "pyproject.toml").read_text())
    assert client.get(f"{BASE}/health").json()["version"] == pyproject["project"]["version"]


def test_login_is_required_and_must_be_the_owner(client):
    assert client.get(f"{BASE}/runs").status_code == 401
    assert client.get(f"{BASE}/runs", cookies={"immich_access_token": "bad"}).status_code == 401
    assert client.get(f"{BASE}/runs", cookies=OTHER).status_code == 403
    assert client.get(f"{BASE}/runs", cookies=OWNER).status_code == 200
    assert client.get(f"{BASE}/runs", headers={"x-api-key": "key"}).status_code == 200


def test_changes_need_the_editor_header_and_same_origin(client):
    body = {"scope": {"kind": "day", "date": "2024-05-01"}}
    assert client.post(f"{BASE}/runs", json=body, cookies=OWNER).status_code == 403
    other_site = {**WRITE, "Origin": "https://evil.example", "Host": "photos.example"}
    assert client.post(f"{BASE}/runs", json=body, cookies=OWNER, headers=other_site).status_code == 403
    same_site = {**WRITE, "Origin": "http://photos.example:8088", "Host": "photos.example"}
    assert client.post(f"{BASE}/runs", json=body, cookies=OWNER, headers=same_site).status_code == 202


def test_bad_scope_or_options_are_rejected(client):
    r = client.post(f"{BASE}/runs", json={"scope": {"kind": "week"}}, cookies=OWNER, headers=WRITE)
    assert r.status_code == 400
    r = client.post(
        f"{BASE}/runs",
        json={"scope": {"kind": "day", "date": "2024-05-01"}, "options": {"blur": {"min_ratio": "x"}}},
        cookies=OWNER,
        headers=WRITE,
    )
    assert r.status_code == 400 and "min_ratio" in r.json()["message"]
    day = {"kind": "day", "date": "2024-05-01"}
    for body in (
        {"scope": day, "dryRun": "false"},
        {"scope": day, "force": 1},
        {"scope": day, "edits": {"remove": "b1"}},
        {"scope": day, "edits": {"remove": ["b1"], "join": {"b1": ["a0"]}}},
    ):
        assert client.post(f"{BASE}/runs", json=body, cookies=OWNER, headers=WRITE).status_code == 400, body


def test_dry_run_apply_lookup_pick_and_undo(client):
    scope = {"kind": "day", "date": "2024-05-01"}
    rid = client.post(f"{BASE}/runs", json={"scope": scope, "dryRun": True}, cookies=OWNER, headers=WRITE).json()[
        "runId"
    ]
    dry = wait(client, rid)
    assert dry["status"] == "done" and dry["summary"]["groups"] == 2
    assert not client.immich.stacks

    applied = wait(client, client.post(f"{BASE}/runs/{rid}/apply", cookies=OWNER, headers=WRITE).json()["runId"])
    assert applied["status"] == "done" and client.immich.stacks

    items = client.post(f"{BASE}/assets/lookup", json={"ids": list(SPECS)}, cookies=OWNER).json()["items"]
    assert items["a2"]["role"] == "rejected" and items["a2"]["reason"] == "blur"
    assert "c0" not in items

    group = items["a0"]["groupId"]
    runner_up = next(a for a, i in items.items() if i["groupId"] == group and i["role"] == "runner-up")
    picked = wait(
        client,
        client.post(f"{BASE}/groups/{group}/best", json={"assetId": runner_up}, cookies=OWNER, headers=WRITE).json()[
            "runId"
        ],
    )
    assert picked["status"] == "done"
    assert client.immich.stacks[client.immich.stack_id_of(runner_up)]["primaryAssetId"] == runner_up
    assert client.post(f"{BASE}/assets/lookup", json={"ids": [runner_up]}, cookies=OWNER).json()["items"][runner_up][
        "pinned"
    ]

    # Undo newest first.
    assert client.post(f"{BASE}/runs/{applied['id']}/undo", cookies=OWNER, headers=WRITE).status_code == 202
    blocked = wait(client, client.get(f"{BASE}/runs", cookies=OWNER).json()["runs"][0]["id"])
    assert blocked["status"] == "failed" and "later runs" in blocked["error"]
    wait(client, client.post(f"{BASE}/runs/{picked['id']}/undo", cookies=OWNER, headers=WRITE).json()["runId"])
    wait(client, client.post(f"{BASE}/runs/{applied['id']}/undo", cookies=OWNER, headers=WRITE).json()["runId"])
    assert not client.immich.stacks


def test_ungroup_takes_a_stack_apart_for_good(client):
    rid = client.post(
        f"{BASE}/runs",
        json={"scope": {"kind": "day", "date": "2024-05-01"}, "dryRun": False},
        cookies=OWNER,
        headers=WRITE,
    ).json()["runId"]
    wait(client, rid)
    group = client.post(f"{BASE}/assets/lookup", json={"ids": ["b0"]}, cookies=OWNER).json()["items"]["b0"]["groupId"]
    wait(client, client.delete(f"{BASE}/groups/{group}", cookies=OWNER, headers=WRITE).json()["runId"])
    assert client.immich.stack_id_of("b0") is None
    again = wait(
        client,
        client.post(
            f"{BASE}/runs",
            json={"scope": {"kind": "day", "date": "2024-05-01"}, "dryRun": False},
            cookies=OWNER,
            headers=WRITE,
        ).json()["runId"],
    )
    assert again["status"] == "done"
    assert client.immich.stack_id_of("b0") is None
    assert client.immich.stack_id_of("a0") is not None


def test_release_takes_every_stack_apart_and_a_later_run_may_stack_again(client):
    day = {"kind": "day", "date": "2024-05-01"}

    def start(body: dict) -> dict:
        return wait(client, client.post(f"{BASE}/runs", json=body, cookies=OWNER, headers=WRITE).json()["runId"])

    start({"scope": day, "dryRun": False})
    assert client.immich.stacks and any(t.startswith("Culling/") for t in client.immich.tags_of("a2"))
    # The photos of one stack are enough: the culler takes in the rest of its stacks too.
    released = start({"scope": {"kind": "assets", "ids": list(SPECS)}, "dryRun": False, "release": True})
    assert released["status"] == "done"
    assert not client.immich.stacks
    assert not any(t.startswith("Culling/") for a in SPECS for t in client.immich.tags_of(a))
    assert client.post(f"{BASE}/assets/lookup", json={"ids": list(SPECS)}, cookies=OWNER).json()["items"] == {}
    # Not "for good": the next run stacks them again.
    start({"scope": day, "dryRun": False})
    assert client.immich.stack_id_of("a0") is not None and client.immich.stack_id_of("b0") is not None
    bad = client.post(
        f"{BASE}/runs",
        json={"scope": day, "dryRun": False, "release": True, "force": True},
        cookies=OWNER,
        headers=WRITE,
    )
    assert bad.status_code == 400


def test_release_can_be_undone(client):
    day = {"kind": "day", "date": "2024-05-01"}
    first = wait(
        client,
        client.post(f"{BASE}/runs", json={"scope": day, "dryRun": False}, cookies=OWNER, headers=WRITE).json()["runId"],
    )
    before = {a: client.immich.stack_id_of(a) is not None for a in SPECS}
    rel = wait(
        client,
        client.post(
            f"{BASE}/runs", json={"scope": day, "dryRun": False, "release": True}, cookies=OWNER, headers=WRITE
        ).json()["runId"],
    )
    assert not client.immich.stacks
    wait(client, client.post(f"{BASE}/runs/{rel['id']}/undo", cookies=OWNER, headers=WRITE).json()["runId"])
    assert {a: client.immich.stack_id_of(a) is not None for a in SPECS} == before
    assert first["status"] == "done"


def test_a_forced_preview_is_applied_with_force(client):
    day = {"kind": "day", "date": "2024-05-01"}

    def start(body: dict) -> str:
        return client.post(f"{BASE}/runs", json=body, cookies=OWNER, headers=WRITE).json()["runId"]

    wait(client, start({"scope": day, "dryRun": False}))
    client.immich.delete_stack(client.immich.stack_id_of("b0"))
    plain = wait(client, start({"scope": day, "dryRun": True}))
    assert plain["summary"]["takenApart"] == 3 and plain["force"] is False
    forced = wait(client, start({"scope": day, "dryRun": True, "force": True}))
    assert forced["force"] is True and forced["summary"]["takenApart"] == 0
    applied = wait(
        client, client.post(f"{BASE}/runs/{forced['id']}/apply", cookies=OWNER, headers=WRITE).json()["runId"]
    )
    assert applied["status"] == "done" and applied["force"] is True
    assert client.immich.stack_id_of("b0") is not None


def test_edits_are_kept_on_the_run_and_applied_with_it(client):
    day = {"kind": "day", "date": "2024-05-01"}
    edits = {"remove": ["b2"], "join": {"c0": ["a0", "a1"]}}
    rid = client.post(
        f"{BASE}/runs", json={"scope": day, "dryRun": True, "edits": edits}, cookies=OWNER, headers=WRITE
    ).json()["runId"]
    preview = wait(client, rid)
    assert preview["edits"] == edits and not client.immich.stacks
    assert any(s["frameId"] == "b2" for s in preview["report"]["singles"])
    applied = wait(client, client.post(f"{BASE}/runs/{rid}/apply", cookies=OWNER, headers=WRITE).json()["runId"])
    assert applied["status"] == "done" and applied["edits"] == edits
    assert client.immich.stack_id_of("b2") is None
    assert client.immich.stack_id_of("c0") == client.immich.stack_id_of("a0") is not None


def test_webhook_needs_the_secret(client):
    assert client.post(f"{BASE}/hooks/immich", json={}).status_code == 404
    assert client.post(f"{BASE}/hooks/immich", json={}, headers={"X-Culler-Secret": "nope"}).status_code == 404
    payload = {"trigger": "AssetCreate", "data": {"asset": {"id": "x", "ownerId": "owner"}}}
    assert client.post(f"{BASE}/hooks/immich", json=payload, headers={"X-Culler-Secret": "s3cret"}).status_code == 204


def test_a_run_lists_the_photos_measured_so_far(client):
    rid = client.post(
        f"{BASE}/runs",
        json={"scope": {"kind": "day", "date": "2024-05-01"}, "dryRun": True},
        cookies=OWNER,
        headers=WRITE,
    ).json()["runId"]
    done = wait(client, rid)
    assert "partial" not in done
    # Once done, nothing is kept: the report has the final word.
    assert client.get(f"{BASE}/runs/{rid}?since=0", cookies=OWNER).json()["partial"] == {"items": [], "next": 0}
    # While running: the items after `since`, and where to go on from.
    client.service._partials[rid] = [{"frameId": "a"}, {"frameId": "b"}, {"frameId": "c"}]
    r = client.get(f"{BASE}/runs/{rid}?since=1", cookies=OWNER).json()["partial"]
    assert r == {"items": [{"frameId": "b"}, {"frameId": "c"}], "next": 3}


def test_removing_the_auto_cull_data_also_forgets_the_measurements(client):
    day = {"kind": "day", "date": "2024-05-01"}

    def post(body: dict):
        return client.post(f"{BASE}/runs", json=body, cookies=OWNER, headers=WRITE)

    wait(client, post({"scope": day, "dryRun": False}).json()["runId"])
    store = client.service.store
    assert store._q("SELECT COUNT(*) AS n FROM features")[0]["n"] == len(SPECS)
    assets = {"kind": "assets", "ids": list(SPECS)}
    assert post({"scope": assets, "dryRun": True, "forget": True}).status_code == 400  # only with release
    assert post({"scope": assets, "dryRun": False, "forget": True}).status_code == 400

    done = wait(client, post({"scope": assets, "dryRun": False, "release": True, "forget": True}).json()["runId"])
    assert done["status"] == "done" and done["report"]["forgotten"] == len(SPECS)
    assert not client.immich.stacks
    assert store._q("SELECT COUNT(*) AS n FROM features")[0]["n"] == 0
    # The next run measures them from scratch and stacks them as before.
    again = wait(client, post({"scope": day, "dryRun": True}).json()["runId"])
    assert again["summary"]["groups"] == 2


DAY = {"kind": "day", "date": "2024-05-01"}


def blocked_run(service: Service) -> tuple[str, threading.Event]:
    """A run that holds the worker (inside its `before`) until the event is set."""
    go, started = threading.Event(), threading.Event()

    def hold() -> None:
        started.set()
        assert go.wait(10)

    rid = service.submit_run(DAY, True, None, "ui", before=hold)
    assert started.wait(10)
    return rid, go


def test_stop_ends_a_queued_run_at_once_and_a_running_one_at_its_next_step(client):
    first, go = blocked_run(client.service)
    second = client.post(f"{BASE}/runs", json={"scope": DAY}, cookies=OWNER, headers=WRITE).json()["runId"]
    assert client.post(f"{BASE}/runs/{second}/stop", cookies=OWNER).status_code == 403  # needs the editor header
    assert client.post(f"{BASE}/runs/{second}/stop", cookies=OWNER, headers=WRITE).status_code == 202
    queued = client.get(f"{BASE}/runs/{second}", cookies=OWNER).json()
    assert queued["status"] == "stopped" and queued["error"] == "Stopped"

    assert client.post(f"{BASE}/runs/{first}/stop", cookies=OWNER, headers=WRITE).status_code == 202
    go.set()
    running = wait(client, first)
    assert running["status"] == "stopped" and running["report"] is None
    # Ended runs can't be stopped; the worker goes on with the next run.
    assert client.post(f"{BASE}/runs/{first}/stop", cookies=OWNER, headers=WRITE).status_code == 409
    third = client.post(f"{BASE}/runs", json={"scope": DAY}, cookies=OWNER, headers=WRITE).json()["runId"]
    assert wait(client, third)["status"] == "done"


def test_a_watched_run_stops_when_nobody_asks_about_it(client):
    now = [0.0]
    client.service.clock = lambda: now[0]
    first, go = blocked_run(client.service)
    body = {"scope": DAY, "watched": True}
    waiting = client.post(f"{BASE}/runs", json=body, cookies=OWNER, headers=WRITE).json()["runId"]
    asked = client.post(f"{BASE}/runs", json=body, cookies=OWNER, headers=WRITE).json()["runId"]
    unwatched = client.post(f"{BASE}/runs", json={"scope": DAY}, cookies=OWNER, headers=WRITE).json()["runId"]
    now[0] = 20
    client.get(f"{BASE}/runs/{asked}", cookies=OWNER)  # its page is still open
    now[0] = 31
    client.service.reap()
    assert client.get(f"{BASE}/runs/{waiting}", cookies=OWNER).json()["status"] == "stopped"
    assert client.get(f"{BASE}/runs/{asked}", cookies=OWNER).json()["status"] == "queued"
    go.set()
    assert wait(client, first)["status"] == "done"
    done = wait(client, asked)  # wait() keeps asking, so it runs to the end
    assert done["status"] == "done"
    assert wait(client, unwatched)["status"] == "done"
    assert "closed" in client.get(f"{BASE}/runs/{waiting}", cookies=OWNER).json()["error"]


def test_a_watched_run_stops_mid_way_when_its_page_is_gone(client):
    now = [0.0]
    client.service.clock = lambda: now[0]
    go, started = threading.Event(), threading.Event()

    def hold() -> None:
        started.set()
        assert go.wait(10)

    rid = client.service.submit_run(DAY, True, None, "ui", before=hold, watched=True)
    assert started.wait(10)
    now[0] = 31  # nobody asked since it started
    go.set()
    for _ in range(200):
        run = client.service.store.run(rid)
        if run["status"] != "running":
            break
        time.sleep(0.05)
    assert run["status"] == "stopped" and "closed" in run["error"]


def test_a_run_saving_to_immich_cannot_be_stopped(client):
    from culler.runner import RunError

    rid, go = blocked_run(client.service)
    client.service._check_stop(rid, "applying")
    with pytest.raises(RunError, match="saving to Immich"):
        client.service.stop_run(rid)
    go.set()
    assert wait(client, rid)["status"] == "done"
