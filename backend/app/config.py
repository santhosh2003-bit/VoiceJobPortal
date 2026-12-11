"""Runtime settings. Everything can be overridden with environment variables."""
from __future__ import annotations

import os
import secrets
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent  # backend/


def _load_env_file(path: Path) -> None:
    """Minimal .env support (KEY=VALUE lines); real environment variables win."""
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_env_file(Path(os.environ.get("VOICEHIRE_ENV_FILE", BASE_DIR / ".env")))

DATA_DIR = Path(os.environ.get("VOICEHIRE_DATA_DIR", BASE_DIR / "data"))
DATA_DIR.mkdir(parents=True, exist_ok=True)

DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()
DB_PATH = Path(os.environ.get("VOICEHIRE_DB", DATA_DIR / "voicehire.db"))
FRONTEND_DIST = BASE_DIR.parent / "frontend" / "dist"

TOKEN_TTL_HOURS = int(os.environ.get("VOICEHIRE_TOKEN_TTL_HOURS", "168"))
CORS_ORIGINS = [
    origin.strip()
    for origin in os.environ.get(
        "VOICEHIRE_CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
    ).split(",")
    if origin.strip()
]

# Wispr Flow speech-to-text (https://api-docs.wisprflow.ai). Without a key the
# frontend falls back to the browser's built-in speech recognition.
WISPR_API_KEY = os.environ.get("WISPR_API_KEY", "").strip()
WISPR_API_URL = os.environ.get("WISPR_API_URL", "https://platform-api.wisprflow.ai/api/v1/dash/api").strip()
WISPR_TIMEOUT_SECS = float(os.environ.get("WISPR_TIMEOUT_SECS", "30"))

# Resume generation (Cohere + local MiKTeX/pdflatex compiler).
COHERE_API_KEY = os.environ.get("COHERE_API_KEY", "").strip()
COHERE_MODEL = os.environ.get("COHERE_MODEL", "command-a-03-2025").strip()
PDFLATEX_PATH = os.environ.get("PDFLATEX_PATH", "").strip()
RESUME_DIR = Path(os.environ.get("VOICEHIRE_RESUME_DIR", DATA_DIR / "resumes"))
CLOUDINARY_CLOUD_NAME = os.environ.get("CLOUDINARY_CLOUD_NAME", "").strip()
CLOUDINARY_API_KEY = os.environ.get("CLOUDINARY_API_KEY", "").strip()
CLOUDINARY_API_SECRET = os.environ.get("CLOUDINARY_API_SECRET", "").strip()
CLOUDINARY_ENABLED = all((CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET))

# Seeded so the app can be tried straight away.
DEMO_USER = {"name": "Demo User", "email": "demo@voicehire.dev", "password": "Demo@123"}


def _load_secret() -> str:
    """JWT signing key: env var first, else a random key kept in the data folder."""
    from_env = os.environ.get("VOICEHIRE_SECRET")
    if from_env:
        return from_env
    key_file = DATA_DIR / ".jwt_secret"
    if key_file.exists():
        return key_file.read_text(encoding="utf-8").strip()
    key = secrets.token_urlsafe(48)
    key_file.write_text(key, encoding="utf-8")
    return key


JWT_SECRET = _load_secret()
