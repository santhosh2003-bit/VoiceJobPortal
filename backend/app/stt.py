"""Speech-to-text through the Wispr Flow API.

Docs: https://api-docs.wisprflow.ai  (REST "transcribe" endpoint)

The browser records the user, encodes 16 kHz mono 16-bit WAV and sends it to
our backend; the backend adds the Wispr Flow API key (it never reaches the
browser) plus a dictionary of job-portal words so names such as "Kubernetes",
"Gurugram" or "Nimbus Analytics" come back spelled correctly.
"""
from __future__ import annotations

import base64
import binascii
import sqlite3

import httpx

from . import config

MAX_AUDIO_BYTES = 8 * 1024 * 1024  # ~4 min of 16 kHz mono PCM16 (Wispr allows 25 MB / 6 min)

# Tests replace this with httpx.MockTransport; None means a real network call.
_transport: httpx.BaseTransport | None = None
_dictionary: list[str] = []


class STTError(Exception):
    def __init__(self, message: str, status: int = 502):
        super().__init__(message)
        self.status = status


def is_configured() -> bool:
    return bool(config.WISPR_API_KEY)


def refresh_dictionary(conn: sqlite3.Connection) -> list[str]:
    """Words Wispr Flow should recognise: companies, skills, cities, job categories."""
    global _dictionary
    terms: list[str] = []
    for sql in (
        "SELECT name FROM companies ORDER BY name",
        "SELECT skill FROM job_skills GROUP BY skill ORDER BY COUNT(*) DESC",
        "SELECT DISTINCT location FROM jobs ORDER BY location",
        "SELECT DISTINCT category FROM jobs ORDER BY category",
    ):
        for (term,) in conn.execute(sql):
            if term not in terms:
                terms.append(term)
    _dictionary = terms[:150]
    return _dictionary


def dictionary() -> list[str]:
    return list(_dictionary)


def validate_wav(audio_b64: str) -> bytes:
    try:
        raw = base64.b64decode(audio_b64, validate=True)
    except (binascii.Error, ValueError):
        raise STTError("Audio must be base64-encoded WAV.", 400) from None
    if len(raw) < 44 or raw[:4] != b"RIFF" or raw[8:12] != b"WAVE":
        raise STTError("Audio must be a WAV file.", 400)
    if len(raw) > MAX_AUDIO_BYTES:
        raise STTError("That recording is too long. Keep voice commands under a few minutes.", 413)
    channels = int.from_bytes(raw[22:24], "little")
    sample_rate = int.from_bytes(raw[24:28], "little")
    bits = int.from_bytes(raw[34:36], "little")
    if (sample_rate, channels, bits) != (16000, 1, 16):
        raise STTError("Audio must be 16 kHz, mono, 16-bit PCM WAV.", 400)
    return raw


def _detail(response: httpx.Response) -> str:
    try:
        detail = response.json().get("detail")
    except ValueError:
        detail = None
    return str(detail or response.text or response.status_code)[:200]


def transcribe(audio_b64: str, *, language: str | None = "en", terms: list[str] | None = None) -> dict:
    if not is_configured():
        raise STTError("Wispr Flow is not configured on the server (set WISPR_API_KEY).", 503)
    validate_wav(audio_b64)

    body: dict = {
        "audio": audio_b64,
        "context": {
            "app": {"name": "VoiceHire job search", "type": "other"},
            "dictionary_context": (terms if terms is not None else _dictionary)[:150],
        },
    }
    if language:
        body["language"] = [language]
    headers = {"Authorization": f"Bearer {config.WISPR_API_KEY}"}

    try:
        with httpx.Client(timeout=config.WISPR_TIMEOUT_SECS, transport=_transport) as client:
            response = client.post(config.WISPR_API_URL, json=body, headers=headers)
            if response.status_code in (400, 422) and "properties" in response.text:
                # Some API versions still list the legacy `properties` object as required.
                body["properties"] = {}
                response = client.post(config.WISPR_API_URL, json=body, headers=headers)
    except httpx.TimeoutException:
        raise STTError("Wispr Flow took too long to respond. Please try again.", 504) from None
    except httpx.HTTPError:
        raise STTError("Could not reach Wispr Flow. Check the server's internet connection.", 502) from None

    if response.status_code == 401:
        raise STTError("Wispr Flow rejected the API key. Check WISPR_API_KEY on the server.", 502)
    if response.status_code == 413:
        raise STTError("That recording is too large for Wispr Flow.", 413)
    if response.status_code >= 400:
        raise STTError(f"Wispr Flow error: {_detail(response)}", 502)

    data = response.json()
    return {
        "text": (data.get("text") or "").strip(),
        "detected_language": data.get("detected_language"),
        "duration_ms": data.get("total_time"),
        "provider": "wispr",
    }
