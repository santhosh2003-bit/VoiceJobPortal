"""Text normalisation shared by the seeder, the search and the voice parser.

Speech-to-text and people type the same thing many ways ("Node.js", "node js",
"C#", "c sharp"). Everything goes through `normalize` so the stored search text
and the spoken query end up in the same shape.
"""
from __future__ import annotations

import re

_DOT_JS = re.compile(r"\b([a-z]+)\.js\b")


def normalize(text: str | None) -> str:
    t = (text or "").lower()
    t = t.replace("’", "'").replace("&", " and ")
    t = re.sub(r"c\s*\+\s*\+", " cplusplus ", t)
    t = re.sub(r"(?<![a-z0-9])c\s*#", " csharp ", t)
    t = re.sub(r"\.net\b", " dotnet ", t)
    t = _DOT_JS.sub(r"\1js", t)
    t = re.sub(r"[^a-z0-9.+ ]", " ", t)
    t = re.sub(r"(?<!\d)\.|\.(?!\d)", " ", t)  # keep decimal points only
    return re.sub(r"\s+", " ", t).strip()


def lower_words(text: str) -> str:
    """Lower-case for use mid-sentence, keeping acronyms and brand casing: 'Data and AI' -> 'data and AI'."""
    return " ".join(w if any(c.isupper() for c in w[1:]) else w.lower() for w in text.split())


def stem(token: str) -> str:
    """Very small plural stripper: developers -> developer, analysts -> analyst."""
    if len(token) > 3 and token.endswith("s") and not token.endswith("ss"):
        return token[:-1]
    return token


def search_tokens(text: str | None) -> list[str]:
    """Tokens for prefix (word-start) matching against stored search text."""
    out: list[str] = []
    for tok in normalize(text).replace("+", " ").split():
        if tok in {"and", "or", "the", "of", "a", "an", "in", "at", "for", "jobs", "job"}:
            continue
        tok = stem(tok)
        if tok not in out:
            out.append(tok)
    return out
