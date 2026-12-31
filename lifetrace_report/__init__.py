"""Local, self-contained HTML report generator and optional viewer for lifetrace."""

from .collector import build_dataset, render_html, write_report

__all__ = ["build_dataset", "render_html", "write_report"]
