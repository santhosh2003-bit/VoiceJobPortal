"""Wispr Flow integration, tested against a mocked Wispr Flow server."""
import base64
import io
import json
import wave

import httpx
import pytest

from app import config, stt


def wav_b64(rate=16000, channels=1, seconds=0.3):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(channels)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b"\x00\x00" * int(rate * seconds) * channels)
    return base64.b64encode(buf.getvalue()).decode()


@pytest.fixture
def wispr(monkeypatch):
    """Configure a fake key and capture what we send to Wispr Flow."""
    calls = []
    replies = []

    def handler(request: httpx.Request):
        calls.append(request)
        status, payload = replies.pop(0) if replies else (200, {
            "id": "550e8400-e29b-41d4-a716-446655440000", "text": " Show me remote Python jobs ",
            "detected_language": "en", "total_time": 432, "generated_tokens": 9,
        })
        return httpx.Response(status, json=payload)

    monkeypatch.setattr(config, "WISPR_API_KEY", "fl-test-key")
    monkeypatch.setattr(stt, "_transport", httpx.MockTransport(handler))
    return calls, replies


def test_config_without_key(client, auth):
    assert client.get("/api/voice/config", headers=auth).json() == {
        "wispr_available": False, "default_provider": "browser"}
    r = client.post("/api/voice/transcribe", json={"audio": wav_b64()}, headers=auth)
    assert r.status_code == 503


def test_transcribe_sends_documented_request(client, auth, wispr):
    calls, _ = wispr
    assert client.get("/api/voice/config", headers=auth).json()["default_provider"] == "wispr"
    audio = wav_b64()
    r = client.post("/api/voice/transcribe", json={"audio": audio, "language": "en-IN"}, headers=auth)
    assert r.status_code == 200, r.text
    assert r.json()["text"] == "Show me remote Python jobs" and r.json()["provider"] == "wispr"

    sent = calls[0]
    assert str(sent.url) == config.WISPR_API_URL
    assert sent.headers["authorization"] == "Bearer fl-test-key"
    body = json.loads(sent.content)
    assert body["audio"] == audio and body["language"] == ["en"]
    assert body["context"]["app"]["type"] == "other"
    words = body["context"]["dictionary_context"]
    assert "Nimbus Analytics" in words and "Kubernetes" in words and "Gurugram" in words


def test_retries_with_legacy_properties(client, auth, wispr):
    calls, replies = wispr
    replies.append((422, {"detail": "field required: properties"}))
    r = client.post("/api/voice/transcribe", json={"audio": wav_b64()}, headers=auth)
    assert r.status_code == 200
    assert len(calls) == 2 and "properties" in json.loads(calls[1].content)


@pytest.mark.parametrize("audio,status", [
    ("not-base64!!", 400),
    (base64.b64encode(b"hello world, not a wav file at all......").decode(), 400),
    (wav_b64(rate=44100, seconds=0.05), 400),
    (wav_b64(channels=2, seconds=0.05), 400),
], ids=["not-base64", "not-wav", "44khz", "stereo"])
def test_rejects_bad_audio(client, auth, wispr, audio, status):
    calls, _ = wispr
    assert client.post("/api/voice/transcribe", json={"audio": audio}, headers=auth).status_code == status
    assert not calls  # nothing sent to Wispr Flow


def test_wispr_errors_are_explained(client, auth, wispr):
    _, replies = wispr
    replies.append((401, {"detail": "Invalid token format"}))
    r = client.post("/api/voice/transcribe", json={"audio": wav_b64()}, headers=auth)
    assert r.status_code == 502 and "API key" in r.json()["detail"]
