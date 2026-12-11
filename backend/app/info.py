"""Live information the assistant can read out: news headlines.

Weather and time are handled on the phone (its clock, and its location sent straight to Open-Meteo), so the
user's location never reaches this server.
"""
from __future__ import annotations

import html
import re
import time

import httpx

NEWS_URL = "https://news.google.com/rss/search"
_CACHE: dict[str, tuple[float, list[dict]]] = {}
_CACHE_SECONDS = 600


def _clean_topic(topic: str | None) -> str:
    topic = re.sub(r"[^\w\s&+.-]", " ", str(topic or "")).strip()
    topic = re.sub(r"\s+", " ", topic)[:60]
    if not topic or topic.lower() in {"ai", "a i", "artificial intelligence"}:
        return "artificial intelligence"
    return topic


def headlines(topic: str | None = None, limit: int = 5) -> list[dict]:
    """Latest headlines for a topic -> [{"title", "source"}]. Cached for 10 minutes; [] when offline."""
    query = _clean_topic(topic)
    cached = _CACHE.get(query)
    if cached and time.time() - cached[0] < _CACHE_SECONDS:
        return cached[1][:limit]
    try:
        response = httpx.get(NEWS_URL, params={"q": query, "hl": "en-IN", "gl": "IN", "ceid": "IN:en"},
                             timeout=10, follow_redirects=True)
        response.raise_for_status()
    except Exception as exc:  # noqa: BLE001 - no news is better than a crash
        print("News fetch failed:", type(exc).__name__, str(exc)[:160], flush=True)
        return []
    items = []
    for raw in re.findall(r"<item>(.*?)</item>", response.text, re.S):
        title = html.unescape(re.sub(r"<!\[CDATA\[|\]\]>", "", (re.search(r"<title>(.*?)</title>", raw, re.S) or [None, ""])[1])).strip()
        source = html.unescape((re.search(r"<source[^>]*>(.*?)</source>", raw, re.S) or [None, ""])[1]).strip()
        if source and title.endswith(f" - {source}"):
            title = title[: -len(source) - 3].strip()
        if title:
            items.append({"title": title, "source": source})
    _CACHE[query] = (time.time(), items)
    return items[:limit]


def news_speech(topic: str | None = None, limit: int = 3) -> dict:
    """-> {"topic", "headlines", "text"} ready to be spoken."""
    query = _clean_topic(topic)
    items = headlines(query, limit)
    label = "AI" if query == "artificial intelligence" else query
    if not items:
        return {"topic": label, "headlines": [], "text": f"Sorry, I couldn't fetch the latest {label} news right now. "
                                                           "Please try again in a moment."}
    ordinals = ["First", "Second", "Third", "Fourth", "Fifth"]
    parts = [f"{ordinals[i]}: {item['title']}" + (f", from {item['source']}." if item["source"] else ".")
             for i, item in enumerate(items)]
    return {"topic": label, "headlines": items,
            "text": f"Here are the latest {label} headlines. " + " ".join(parts)}
