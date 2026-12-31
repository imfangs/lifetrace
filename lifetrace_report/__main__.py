"""CLI for generating or serving a clean, self-contained local HTML Lifetrace viewer.

Examples:
  python3 -m lifetrace_report                          # export last 7 days -> ~/.local/share/lifetrace/report.html
  python3 -m lifetrace_report --open                   # export and open in default browser
  python3 -m lifetrace_report --day 2026-12-30 --open  # export one specific day
  python3 -m lifetrace_report --days 14 -o ~/Desktop/lt.html
  python3 -m lifetrace_report serve --port 8765        # optional live 127.0.0.1 viewer (no network calls)
"""
from __future__ import annotations

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import sys
import urllib.parse
import webbrowser

from lifetrace_sources.core import DEFAULT_DATA

from .collector import build_dataset, render_html, write_report


def _cmd_export(args: argparse.Namespace) -> int:
    data_dir = Path(args.data_dir).expanduser() if args.data_dir else DEFAULT_DATA
    output = Path(args.output).expanduser() if args.output else (data_dir / "report.html")
    out_path, dataset = write_report(
        output,
        data_dir=data_dir,
        day=args.day,
        days_count=args.days,
        include_all=args.all_days,
    )
    size_kb = out_path.stat().st_size / 1024.0
    summary = {
        "output": str(out_path),
        "size_kb": round(size_kb, 1),
        "days": [d["day"] for d in dataset["day_summaries"]],
        "default_day": dataset["default_day"],
    }
    if args.json:
        print(json.dumps(summary, ensure_ascii=False))
    else:
        print(
            f"Lifetrace HTML report written to {out_path} "
            f"({size_kb:.1f} KB, {len(summary['days'])} day(s), default {summary['default_day']})"
        )
    if args.open:
        webbrowser.open(out_path.as_uri())
    return 0


def _cmd_serve(args: argparse.Namespace) -> int:
    data_dir = Path(args.data_dir).expanduser() if args.data_dir else DEFAULT_DATA
    days_count = args.days
    include_all = args.all_days

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *msg_args) -> None:  # noqa: A002
            if args.verbose:
                super().log_message(format, *msg_args)

        def _send(self, code: int, body: bytes, ctype: str) -> None:
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:  # noqa: N802
            parsed = urllib.parse.urlparse(self.path)
            qs = urllib.parse.parse_qs(parsed.query)
            req_day = qs.get("day", [None])[0]
            if parsed.path in ("/", "/index.html"):
                dataset = build_dataset(
                    data_dir=data_dir,
                    day=req_day,
                    days_count=days_count,
                    include_all=include_all,
                    live_mode=True,
                )
                html = render_html(dataset).encode("utf-8")
                self._send(200, html, "text/html; charset=utf-8")
            elif parsed.path == "/api/dataset":
                dataset = build_dataset(
                    data_dir=data_dir,
                    day=req_day,
                    days_count=days_count,
                    include_all=include_all,
                    live_mode=True,
                )
                body = json.dumps(dataset, ensure_ascii=False).encode("utf-8")
                self._send(200, body, "application/json; charset=utf-8")
            else:
                self._send(404, b"Not Found", "text/plain; charset=utf-8")

    host = "127.0.0.1"
    server = ThreadingHTTPServer((host, args.port), Handler)
    actual_port = server.server_address[1]
    url = f"http://{host}:{actual_port}/"
    print(f"Lifetrace local viewer running at {url} (Ctrl-C to stop)", flush=True)
    if args.open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        server.server_close()
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="lifetrace-report",
        description="Generate or serve a clean, offline-first local HTML viewer for Lifetrace data.",
    )
    sub = parser.add_subparsers(dest="command")

    def add_common(p: argparse.ArgumentParser) -> None:
        p.add_argument("--data-dir", help="Lifetrace data directory (default: $LIFETRACE_HOME or ~/.local/share/lifetrace)")
        p.add_argument("--day", help="Export/view a single day (YYYY-MM-DD, 'today', or 'yesterday')")
        p.add_argument("--days", type=int, default=7, help="Number of recent active days to include (default: 7)")
        p.add_argument("--all", dest="all_days", action="store_true", help="Include all recorded days")
        p.add_argument("--open", action="store_true", help="Open the HTML report in the default browser")

    add_common(parser)
    parser.add_argument("-o", "--output", help="Output HTML path (default: <data-dir>/report.html)")
    parser.add_argument("--json", action="store_true", help="Print machine-readable summary JSON")

    p_exp = sub.add_parser("export", help="Export a self-contained offline HTML report (default)")
    add_common(p_exp)
    p_exp.add_argument("-o", "--output", help="Output HTML path (default: <data-dir>/report.html)")
    p_exp.add_argument("--json", action="store_true", help="Print machine-readable summary JSON")

    p_srv = sub.add_parser("serve", help="Run a localhost-only live viewer on 127.0.0.1")
    add_common(p_srv)
    p_srv.add_argument("--port", type=int, default=8765, help="Port on 127.0.0.1 (default: 8765; 0 = ephemeral)")
    p_srv.add_argument("--verbose", action="store_true", help="Print HTTP access logs")

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.command == "serve":
        return _cmd_serve(args)
    return _cmd_export(args)


if __name__ == "__main__":
    sys.exit(main())
