"""Unit tests for lifetrace_report using synthetic fixtures only."""
from __future__ import annotations

import json
from pathlib import Path
import tempfile
import unittest

from lifetrace_report.collector import (
    collect_day_event_details,
    collect_day_source_records,
    discover_days,
    render_html,
)


class TestLifetraceReport(unittest.TestCase):
    def test_collect_day_event_and_source_details(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            events_dir = root / "events"
            events_dir.mkdir(parents=True)
            (events_dir / "2026-01-15.jsonl").write_text(
                "\n".join(
                    [
                        json.dumps({
                            "v": "act.v1",
                            "type": "focus.start",
                            "ts": "2026-01-15T10:00:00+08:00",
                            "seg": "seg001",
                            "app": "Editor",
                            "title": "main.py",
                        }),
                        json.dumps({
                            "v": "act.v1",
                            "type": "activity.minute",
                            "ts": "2026-01-15T10:01:00+08:00",
                            "seg": "seg001",
                            "keys": 120,
                            "clicks": 8,
                            "scrolls": 14,
                            "scroll_px": 420,
                            "copies": 2,
                            "pastes": 1,
                        }),
                        json.dumps({
                            "v": "act.v1",
                            "type": "content.snapshot",
                            "ts": "2026-01-15T10:01:10+08:00",
                            "seg": "seg001",
                            "app": "Editor",
                            "text": "def hello(): return 42",
                            "chars": 22,
                            "why": "stable",
                        }),
                        json.dumps({
                            "v": "act.v1",
                            "type": "content.snapshot",
                            "ts": "2026-01-15T10:01:40+08:00",
                            "seg": "seg001",
                            "app": "Editor",
                            "repeat": True,
                        }),
                    ]
                )
                + "\n",
                encoding="utf-8",
            )

            git_dir = root / "sources" / "git"
            git_dir.mkdir(parents=True)
            (git_dir / "2026-01-15.jsonl").write_text(
                json.dumps({
                    "v": "act.v1",
                    "type": "source.git.commit",
                    "source": "git",
                    "id": "rec1",
                    "ts": "2026-01-15T10:05:00+08:00",
                    "subject": "feat: sample commit",
                    "files_changed": 2,
                    "insertions": 15,
                    "deletions": 3,
                })
                + "\n",
                encoding="utf-8",
            )

            self.assertEqual(discover_days(root), ["2026-01-15"])

            details = collect_day_event_details(root, "2026-01-15")
            self.assertEqual(details["raw_event_count"], 4)
            self.assertEqual(details["input_totals"]["keys"], 120)
            self.assertEqual(details["hourly_inputs"][10]["keys"], 120)
            self.assertEqual(len(details["snapshots"]), 1)
            self.assertEqual(details["segments"]["seg001"]["snap_ids"], [0])
            self.assertEqual(details["snapshots"][0]["repeats"], 1)

            sources = collect_day_source_records(root, "2026-01-15")
            self.assertEqual(sources["counts"], {"git": 1})
            self.assertEqual(sources["by_id"]["rec1"]["subject"], "feat: sample commit")

    def test_render_html_inlines_assets_and_escapes_json(self) -> None:
        dataset = {
            "v": "act.v1",
            "generated_at": "2026-01-15T10:10:00+08:00",
            "live_mode": False,
            "default_day": "2026-01-15",
            "available_days": ["2026-01-15"],
            "storage_bytes": 1024,
            "recorded_days": 1,
            "first_day": "2026-01-15",
            "status": {"running": True, "recording": True, "pid": 123, "write_errors": 0},
            "day_summaries": [{"day": "2026-01-15", "active_s": 600, "tracked_s": 700, "segments": 1, "raw_events": 4, "sources": 1, "source_counts": {"git": 1}}],
            "days": {
                "2026-01-15": {
                    "day": "2026-01-15",
                    "stats": {"totals": {"active_s": 600, "tracked_s": 700, "idle_s": 100, "segments": 1}, "by_app": [], "by_domain": [], "by_window": [], "active_by_hour": [0] * 24},
                    "timeline": {"items": []},
                    "input_totals": {"keys": 10, "clicks": 2, "scrolls": 0, "scroll_px": 0, "copies": 0, "pastes": 0},
                    "hourly_inputs": [{"keys": 0, "clicks": 0, "scrolls": 0} for _ in range(24)],
                    "raw_event_count": 4,
                    "segments": {},
                    "snapshots": [{"ts": "2026-01-15T10:01:00+08:00", "app": "Test", "text": "</script><img src=x onerror=1>", "chars": 30}],
                    "source_records": {},
                    "source_counts": {},
                }
            },
        }
        html = render_html(dataset)
        self.assertIn("<!DOCTYPE html>", html)
        self.assertNotIn("__LIFETRACE_STYLE__", html)
        self.assertNotIn("__LIFETRACE_CHARTS_JS__", html)
        self.assertNotIn("__LIFETRACE_APP_JS__", html)
        self.assertNotIn("__LIFETRACE_DATA_JSON__", html)
        self.assertNotIn("</script><img", html)
        self.assertIn("\\u003c/script\\u003e", html)


if __name__ == "__main__":
    unittest.main()
