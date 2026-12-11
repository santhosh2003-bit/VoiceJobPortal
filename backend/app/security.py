"""Password hashing (PBKDF2, standard library) and JWT tokens."""
from __future__ import annotations

import hashlib
import hmac
import secrets
import time

import jwt

from .config import JWT_SECRET, TOKEN_TTL_HOURS

_ITERATIONS = 260_000
_ALGO = "HS256"


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), _ITERATIONS).hex()
    return f"pbkdf2_sha256${_ITERATIONS}${salt}${digest}"


def verify_password(password: str, stored: str) -> bool:
    try:
        _, iterations, salt, digest = stored.split("$")
        check = hashlib.pbkdf2_hmac(
            "sha256", password.encode(), bytes.fromhex(salt), int(iterations)
        ).hex()
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(check, digest)


def create_token(user_id: int, name: str) -> str:
    now = int(time.time())
    payload = {"sub": str(user_id), "name": name, "iat": now, "exp": now + TOKEN_TTL_HOURS * 3600}
    return jwt.encode(payload, JWT_SECRET, algorithm=_ALGO)


def decode_token(token: str) -> dict | None:
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=[_ALGO])
    except jwt.PyJWTError:
        return None
