"""Collect act.v1 local data into a compact, self-contained dataset for HTML rendering.

Stdlib-only, read-only, zero network calls.
Uses the `lifetrace` CLI for authoritative status/stats/timeline aggregation and reads
local JSONL files directly for per-segment drill-down (activity.minute, content.snapshot,
focus.title) and full external source records.
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import datetime as dt
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from typing import Any

from lifetrace_sources.core import DEFAULT_DATA, LOCAL

REPO = Path(__file__).resolve().parent.parent
TEMPLATE_PATH = Path(__file__).resolve().parent / "template.html"
ASSETS_DIR = Path(__file__).resolve().parent / "assets"
DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# Generous limits so full details remain readable without letting a single huge blob bloat HTML.
MAX_SNAPSHOT_CHARS = 2400
MAX_SOURCE_TEXT_CHARS = 4000
MAX_AUTO_SOURCE_TEXT_CHARS = 360
MAX_SNAPSHOTS_PER_SEG = 30
MAX_TOTAL_SNAPSHOTS_PER_DAY = 300
_SKIP_SOURCE_KEYS = frozenset({"v", "project_dir", "summary_revision", "transition", "from_visit_url"})


def find_binary() -> str:
    for cand in (
        os.environ.get("LIFETRACE_BIN"),
        shutil.which("lifetrace"),
        str(Path.home() / ".local/bin/lifetrace"),
        str(REPO / ".build/release/lifetrace"),
        str(REPO / ".build/debug/lifetrace"),
    ):
        if cand and os.access(cand, os.X_OK):
            return cand
    raise RuntimeError(
        "lifetrace binary not found; run `make install` or set LIFETRACE_BIN"
    )


def call_cli(
    *args: str,
    data_dir: Path | None = None,
    binary_path: str | None = None,
) -> dict[str, Any]:
    exe = binary_path or find_binary()
    env = os.environ.copy()
    if data_dir is not None:
        env["LIFETRACE_HOME"] = str(data_dir)
    proc = subprocess.run(
        [exe, *args, "--json"],
        capture_output=True,
        text=True,
        timeout=60,
        env=env,
    )
    text = proc.stdout.strip()
    if not text:
        return {"v": "act.v1", "error": proc.stderr.strip() or f"exit {proc.returncode}"}
    try:
        return json.loads(text)
    except json.JSONDecodeError as exc:
        return {"v": "act.v1", "error": f"invalid JSON from lifetrace: {exc}"}


def discover_days(data_dir: Path) -> list[str]:
    """Return sorted (newest-first) YYYY-MM-DD days that have events or sources."""
    days: set[str] = set()
    events_dir = data_dir / "events"
    if events_dir.is_dir():
        for p in events_dir.glob("*.jsonl"):
            if DAY_RE.match(p.stem) and p.stat().st_size > 0:
                days.add(p.stem)
    sources_dir = data_dir / "sources"
    if sources_dir.is_dir():
        for src_dir in sources_dir.iterdir():
            if not src_dir.is_dir():
                continue
            for p in src_dir.glob("*.jsonl"):
                if DAY_RE.match(p.stem) and p.stat().st_size > 0:
                    days.add(p.stem)
    return sorted(days, reverse=True)


def directory_size_bytes(path: Path) -> int:
    total = 0
    if not path.exists():
        return 0
    for root, _dirs, files in os.walk(path):
        for fname in files:
            try:
                total += (Path(root) / fname).stat().st_size
            except OSError:
                pass
    return total


def _truncate(text: str | None, limit: int) -> tuple[str, bool]:
    if not text:
        return "", False
    if len(text) <= limit:
        return text, False
    return text[:limit] + "…", True


def _iter_jsonl(path: Path):
    if not path.is_file():
        return
    try:
        with path.open("r", encoding="utf-8", errors="replace") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                try:
                    obj = json.loads(line)
                except ValueError:
                    continue
                if isinstance(obj, dict):
                    yield obj
    except OSError:
        return


def collect_day_event_details(data_dir: Path, day: str) -> dict[str, Any]:
    """Extract per-segment input cadence, title evolution, and content snapshots for a day."""
    event_file = data_dir / "events" / f"{day}.jsonl"
    segments: dict[str, dict[str, Any]] = {}
    day_input_totals = {
        "keys": 0,
        "clicks": 0,
        "scrolls": 0,
        "scroll_px": 0,
        "copies": 0,
        "pastes": 0,
    }
    hourly_inputs = [{"keys": 0, "clicks": 0, "scrolls": 0} for _ in range(24)]
    all_snapshots: list[dict[str, Any]] = []
    raw_event_count = 0

    def ensure_seg(seg_id: str) -> dict[str, Any]:
        slot = segments.get(seg_id)
        if slot is None:
            slot = {
                "minutes": [],
                "totals": {
                    "keys": 0,
                    "clicks": 0,
                    "scrolls": 0,
                    "scroll_px": 0,
                    "copies": 0,
                    "pastes": 0,
                },
                "titles": [],
                "snap_ids": [],
            }
            segments[seg_id] = slot
        return slot

    for ev in _iter_jsonl(event_file):
        raw_event_count += 1
        etype = ev.get("type", "")
        seg_id = ev.get("seg")
        ts = ev.get("ts", "")

        if etype == "activity.minute":
            keys = int(ev.get("keys") or 0)
            clicks = int(ev.get("clicks") or 0)
            scrolls = int(ev.get("scrolls") or 0)
            scroll_px = int(ev.get("scroll_px") or 0)
            copies = int(ev.get("copies") or 0)
            pastes = int(ev.get("pastes") or 0)

            day_input_totals["keys"] += keys
            day_input_totals["clicks"] += clicks
            day_input_totals["scrolls"] += scrolls
            day_input_totals["scroll_px"] += scroll_px
            day_input_totals["copies"] += copies
            day_input_totals["pastes"] += pastes

            if len(ts) >= 13 and ts[11:13].isdigit():
                hr = int(ts[11:13])
                if 0 <= hr < 24:
                    hourly_inputs[hr]["keys"] += keys
                    hourly_inputs[hr]["clicks"] += clicks
                    hourly_inputs[hr]["scrolls"] += scrolls

            if seg_id:
                slot = ensure_seg(seg_id)
                slot["minutes"].append(
                    {
                        "t": ts[11:16] if len(ts) >= 16 else ts,
                        "k": keys,
                        "c": clicks,
                        "s": scrolls,
                        "sp": scroll_px,
                        "cp": copies,
                        "p": pastes,
                    }
                )
                tot = slot["totals"]
                tot["keys"] += keys
                tot["clicks"] += clicks
                tot["scrolls"] += scrolls
                tot["scroll_px"] += scroll_px
                tot["copies"] += copies
                tot["pastes"] += pastes

        elif etype in ("focus.start", "focus.title") and seg_id:
            title = ev.get("title") or ""
            url = ev.get("url") or ""
            if title or url:
                slot = ensure_seg(seg_id)
                prev = slot["titles"][-1] if slot["titles"] else None
                if not prev or prev.get("title") != title or prev.get("url") != url:
                    slot["titles"].append(
                        {
                            "ts": ts,
                            "title": title,
                            "url": url,
                        }
                    )

        elif etype in ("content.snapshot", "content.selection"):
            is_repeat = bool(ev.get("repeat"))
            text_raw = ev.get("text")
            if is_repeat and not text_raw:
                # Fold consecutive repeats onto the prior snapshot in the same segment.
                if seg_id and seg_id in segments and segments[seg_id]["snap_ids"]:
                    prev_idx = segments[seg_id]["snap_ids"][-1]
                    if 0 <= prev_idx < len(all_snapshots):
                        all_snapshots[prev_idx]["repeats"] = all_snapshots[prev_idx].get("repeats", 0) + 1
                continue

            text_clean, was_cut = _truncate(str(text_raw or "").strip(), MAX_SNAPSHOT_CHARS)
            if not text_clean:
                continue

            snap_obj = {
                "ts": ts,
                "type": etype,
                "app": ev.get("app") or "",
                "seg": seg_id or "",
                "chars": int(ev.get("chars") or len(text_clean)),
                "why": ev.get("why") or "",
                "truncated": bool(ev.get("truncated")) or was_cut,
                "text": text_clean,
                "repeats": 0,
            }
            if len(all_snapshots) < MAX_TOTAL_SNAPSHOTS_PER_DAY:
                snap_idx = len(all_snapshots)
                all_snapshots.append(snap_obj)
                if seg_id:
                    slot = ensure_seg(seg_id)
                    if len(slot["snap_ids"]) < MAX_SNAPSHOTS_PER_SEG:
                        slot["snap_ids"].append(snap_idx)

    return {
        "raw_event_count": raw_event_count,
        "input_totals": day_input_totals,
        "hourly_inputs": hourly_inputs,
        "segments": segments,
        "snapshots": all_snapshots,
    }


def collect_day_source_records(data_dir: Path, day: str) -> dict[str, Any]:
    """Read full external source records for a day, keyed by record id."""
    sources_dir = data_dir / "sources"
    records_by_id: dict[str, dict[str, Any]] = {}
    counts_by_source: dict[str, int] = {}

    if not sources_dir.is_dir():
        return {"by_id": records_by_id, "counts": counts_by_source}

    for src_dir in sorted(sources_dir.iterdir()):
        if not src_dir.is_dir():
            continue
        day_file = src_dir / f"{day}.jsonl"
        if not day_file.is_file():
            continue
        src_name = src_dir.name
        count = 0
        for rec in _iter_jsonl(day_file):
            count += 1
            rec_id = str(rec.get("id") or f"{src_name}-{count}")
            rec_type = rec.get("type") or ""
            raw_text = rec.get("text") if isinstance(rec.get("text"), str) else ""
            is_auto = (
                bool(rec.get("subagent"))
                or rec_type in ("source.claude.session", "source.codex.session")
                or raw_text.startswith("<scheduled-task")
                or raw_text.startswith("<side-sessions-event")
                or raw_text.startswith("# AGENTS.md instructions")
            )
            text_limit = MAX_AUTO_SOURCE_TEXT_CHARS if is_auto else MAX_SOURCE_TEXT_CHARS
            cleaned: dict[str, Any] = {}
            for k, v in rec.items():
                if k in _SKIP_SOURCE_KEYS:
                    continue
                if k == "tool_calls" and is_auto:
                    continue
                if isinstance(v, str) and k in ("text", "body", "content", "command", "snippet"):
                    clipped, cut = _truncate(v, text_limit)
                    cleaned[k] = clipped
                    if cut:
                        cleaned[f"{k}_clipped"] = True
                else:
                    cleaned[k] = v
            cleaned.setdefault("source", src_name)
            records_by_id[rec_id] = cleaned
        if count:
            counts_by_source[src_name] = count

    return {"by_id": records_by_id, "counts": counts_by_source}


def _collect_single_day(
    day: str,
    data_dir: Path,
    binary_path: str | None = None,
) -> dict[str, Any]:
    stats = call_cli("stats", "--day", day, "--top", "20", data_dir=data_dir, binary_path=binary_path)
    timeline = call_cli("timeline", day, "--sources", data_dir=data_dir, binary_path=binary_path)
    event_details = collect_day_event_details(data_dir, day)
    source_details = collect_day_source_records(data_dir, day)

    # Deduplicate timeline source summaries against source_records to keep offline HTML lean.
    src_by_id = source_details["by_id"]
    compact_items = []
    for item in (timeline.get("items") or []):
        if item.get("kind") == "source" and item.get("id") in src_by_id and "summary" in item:
            trimmed = dict(item)
            trimmed.pop("summary", None)
            compact_items.append(trimmed)
        else:
            compact_items.append(item)
    timeline_compact = {
        "day": timeline.get("day", day),
        "items": compact_items,
    }
    stats_compact = {k: v for k, v in stats.items() if k not in ("v", "query")}

    return {
        "day": day,
        "stats": stats_compact,
        "timeline": timeline_compact,
        "input_totals": event_details["input_totals"],
        "hourly_inputs": event_details["hourly_inputs"],
        "raw_event_count": event_details["raw_event_count"],
        "segments": event_details["segments"],
        "snapshots": event_details["snapshots"],
        "source_records": src_by_id,
        "source_counts": source_details["counts"],
    }


def build_dataset(
    data_dir: Path | None = None,
    day: str | None = None,
    days_count: int = 7,
    include_all: bool = False,
    binary_path: str | None = None,
    live_mode: bool = False,
) -> dict[str, Any]:
    """Build the complete JSON payload embedded in the HTML report."""
    root = Path(data_dir) if data_dir is not None else DEFAULT_DATA
    status = call_cli("status", data_dir=root, binary_path=binary_path)
    today_str = status.get("today") or dt.datetime.now(LOCAL).strftime("%Y-%m-%d")

    available_days = discover_days(root)
    if today_str not in available_days:
        available_days.insert(0, today_str)

    if day:
        target_day = today_str if day == "today" else day
        if target_day == "yesterday":
            d = dt.date.fromisoformat(today_str) - dt.timedelta(days=1)
            target_day = d.isoformat()
        selected_days = [target_day]
    elif include_all:
        selected_days = available_days
    else:
        selected_days = available_days[: max(1, days_count)]

    days_payload: dict[str, dict[str, Any]] = {}
    day_summaries: list[dict[str, Any]] = []
    if len(selected_days) > 1:
        with ThreadPoolExecutor(max_workers=min(4, len(selected_days))) as pool:
            bundles = list(pool.map(lambda d: _collect_single_day(d, root, binary_path=binary_path), selected_days))
    else:
        bundles = [_collect_single_day(d, root, binary_path=binary_path) for d in selected_days]
    for d, bundle in zip(selected_days, bundles):
        days_payload[d] = bundle
        totals = (bundle.get("stats") or {}).get("totals") or {}
        src_total = sum(bundle["source_counts"].values())
        day_summaries.append(
            {
                "day": d,
                "active_s": float(totals.get("active_s") or 0),
                "tracked_s": float(totals.get("tracked_s") or 0),
                "segments": int(totals.get("segments") or 0),
                "raw_events": bundle["raw_event_count"],
                "sources": src_total,
                "source_counts": bundle["source_counts"],
            }
        )

    # Pick initial day: requested day, or today if it has activity/sources, else most recent active day.
    default_day = selected_days[0]
    if not day and len(selected_days) > 1:
        first = day_summaries[0]
        if first["active_s"] < 60 and first["sources"] == 0:
            for item in day_summaries:
                if item["active_s"] >= 60 or item["sources"] > 0:
                    default_day = item["day"]
                    break

    generated_at = dt.datetime.now(LOCAL).isoformat(timespec="seconds")

    return {
        "v": "act.v1",
        "generated_at": generated_at,
        "live_mode": live_mode,
        "default_day": default_day,
        "available_days": available_days,
        "storage_bytes": directory_size_bytes(root),
        "recorded_days": len(available_days),
        "first_day": available_days[-1] if available_days else None,
        "status": status,
        "day_summaries": day_summaries,
        "days": days_payload,
    }


def _safe_inline_json(payload: dict[str, Any]) -> str:
    """Serialize JSON safely for embedding inside a <script type='application/json'> tag."""
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    return (
        raw.replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("&", "\\u0026")
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
    )


def render_html(dataset: dict[str, Any], template_path: Path | None = None) -> str:
    tpl_path = template_path or TEMPLATE_PATH
    tpl = tpl_path.read_text(encoding="utf-8")
    token = "__LIFETRACE_DATA_JSON__"
    if token not in tpl:
        raise ValueError(f"Template missing placeholder {token}")
    assets = tpl_path.parent / "assets"
    inlines = {
        "__LIFETRACE_STYLE__": assets / "styles.css",
        "__LIFETRACE_CHARTS_JS__": assets / "charts.js",
        "__LIFETRACE_APP_JS__": assets / "app.js",
    }
    for placeholder, asset_path in inlines.items():
        if placeholder in tpl:
            tpl = tpl.replace(placeholder, asset_path.read_text(encoding="utf-8"), 1)
    return tpl.replace(token, _safe_inline_json(dataset), 1)


def write_report(
    output_path: Path,
    *,
    data_dir: Path | None = None,
    day: str | None = None,
    days_count: int = 7,
    include_all: bool = False,
    binary_path: str | None = None,
) -> tuple[Path, dict[str, Any]]:
    dataset = build_dataset(
        data_dir=data_dir,
        day=day,
        days_count=days_count,
        include_all=include_all,
        binary_path=binary_path,
        live_mode=False,
    )
    html = render_html(dataset)
    out = Path(output_path).expanduser().resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(out.suffix + ".tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write(html)
    os.chmod(tmp, 0o600)
    os.replace(tmp, out)
    return out, dataset
