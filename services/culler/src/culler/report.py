"""Plain-text summary of a run report, for the command line."""

from __future__ import annotations

import json
from collections import Counter
from typing import Any

ICON = {"best": "★", "runner-up": "◐", "rejected": "✕", "bracket": "±"}


def describe_metrics(frame: dict[str, Any]) -> str:
    m = frame.get("metrics") or {}
    parts = []
    reason = frame.get("reason")
    if m.get("bracketEv") is not None:
        parts.append(f"bracket {m['bracketEv']:+.1f} EV")
    elif reason == "lighting" or (m.get("evVsBest") and abs(m["evVsBest"]) >= 0.3):
        parts.append(f"{m.get('evVsBest', 0):+.1f} EV vs best")
    if m.get("clipHiPct", 0) >= 1:
        parts.append(f"{m['clipHiPct']:.0f} % blown highlights")
    if m.get("sharpPct") is not None and (reason == "blur" or m["sharpPct"] < 90):
        parts.append(f"sharpness {m['sharpPct']} % of best")
    if m.get("faces"):
        open_ = f" ({m['eyesOpen']} % open, least {m['eyesLeast']} %)" if m.get("eyesOpen") is not None else ""
        parts.append(
            f"{m['closed']} of {m['faces']} faces with closed eyes{open_}"
            if m.get("closed")
            else f"{m['faces']} faces, eyes open{open_}"
        )
    if m.get("smileFaces"):
        parts.append(f"{m.get('smiling', 0)} of {m['smileFaces']} smiling")
    return ", ".join(parts)


def describe_mark(mark: dict[str, Any]) -> str:
    m = mark.get("metrics") or {}
    match mark.get("reason"):
        case "dark":
            src = " (RAW)" if m.get("fromRaw") else ""
            return f"too dark: brightest 1 % at {m.get('high', 0):.1f} EV below white{src}"
        case "bright":
            return f"too bright: {m.get('clipHi', 0) * 100:.0f} % clipped"
        case "unsharp":
            return f"unsharp: fine detail {m.get('fine', 0):.4f}"
    return str(mark.get("reason"))


def format_report(report: dict[str, Any]) -> str:
    c = report["counts"]
    rej = c["rejected"]
    lines = [
        f"{'Dry run' if report['dryRun'] else 'Applied'}: {report['scope']}",
        f"{c['groups']} stacks from {c['photos']} photos ({c['frames']} captures) · {c['runnerUps']} runner-ups · "
        f"rejected: {rej['lighting']} lighting, {rej['blur']} blur, {rej['eyes']} eyes",
    ]
    if c.get("closeCalls"):
        lines.append(f"{c['closeCalls']} close calls: the best and the next shot nearly tied, worth a look")
    if c.get("brackets"):
        lines.append(f"{c['brackets']} of the stacks are exposure brackets (none rejected)")
    if c.get("pending"):
        lines.append(f"{c['pending']} photos are still waiting for Immich's preview and were skipped")
    if c.get("released"):
        lines.append(f"{c['released']} photos are no longer in a stack")
    marked = c.get("marked") or {}
    if any(marked.values()):
        lines.append(
            f"Marked for deletion: {marked.get('dark', 0)} too dark, {marked.get('bright', 0)} too bright, "
            f"{marked.get('unsharp', 0)} unsharp"
        )
    for i, g in enumerate(report["groups"], start=1):
        frames = g["frames"]
        times = sorted(f["taken"] for f in frames)
        kind = " (exposure bracket)" if g.get("kind") == "bracket" else " · close call" if g.get("closeCall") else ""
        lines.append(f"\nStack {i}: {len(frames)} photos, {times[0][11:19]}-{times[-1][11:19]}{kind}")
        for f in frames:
            role = f["role"] if f["role"] != "rejected" else f"rejected ({f['reason']})"
            pin = " (your pick)" if f.get("pinned") else ""
            extra = describe_metrics(f)
            mark = f"  [delete? {describe_mark(f['mark'])}]" if f.get("mark") else ""
            lines.append(f"  {ICON[f['role']]} {f['name']:<28} {role}{pin}{'  ' + extra if extra else ''}{mark}")
    singles = [s for s in report.get("singles", []) if s.get("mark")]
    if singles:
        lines.append("\nSingle photos marked for deletion:")
        for s in singles:
            lines.append(f"  🗑 {s['name']:<28} {describe_mark(s['mark'])}")
    ops = Counter(op["op"] for op in report.get("changes", []))
    if ops:
        lines.append("\nChanges: " + ", ".join(f"{n} {k}" for k, n in sorted(ops.items())))
    else:
        lines.append("\nNo changes needed.")
    for e in report.get("errors", []):
        lines.append(f"error: {e}")
    return "\n".join(lines)


WHY = {"blur": "not sharp", "lighting": "lighting", "eyes": "eyes", "runner-up": "lost on the mix"}


def format_picks(summary: dict[str, Any]) -> str:
    """The `picks` command: how often the user chose another best, and the suggestions."""
    n, total = summary["overruled"], summary["stacks"]
    src = summary["bySource"]
    lines = [
        f"You chose another best than the culler in {n} of {total} stacks "
        f"({src['you']} put in front, {src['favourite']} as the only favourite)."
    ]
    if n:
        why = ", ".join(f"{WHY[k]} {v}" for k, v in summary["byReason"].items() if v)
        lines.append(f"Why it had passed over your shot: {why}.")
    if not summary["suggestions"]:
        lines.append(f"\nNo suggestions: each needs at least {summary['minPicks']} of your picks behind it.")
        return "\n".join(lines)
    lines.append("\nSuggestions (preview one with: culler run --day <day> --options '<options>'):")
    for i, s in enumerate(summary["suggestions"], start=1):
        change = ", ".join(f"{c['key']} {c['from']} -> {c['to']}" for c in s["changes"])
        lines.append(f"\n{i}. {change}  ({s['fixes']} of {s['of']} of your picks)")
        lines.append(f"   {s['why']}")
        lines.append(f"   options: {json.dumps(s['options'])}")
        lines.append("   culler.toml:")
        lines.extend(f"     {line}" for line in s["toml"].splitlines())
    return "\n".join(lines)
