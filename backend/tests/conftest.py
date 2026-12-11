import os
import shutil
import sys
import tempfile
from pathlib import Path

# Isolated database for the test run (set before the app is imported).
_TMP = tempfile.mkdtemp(prefix="voicehire-test-")
os.environ["VOICEHIRE_DATA_DIR"] = _TMP
os.environ.pop("VOICEHIRE_DB", None)
os.environ["VOICEHIRE_SECRET"] = "test-secret-key-for-pytest-only-0123456789"
os.environ["VOICEHIRE_ENV_FILE"] = os.path.join(_TMP, "no.env")  # ignore a developer's backend/.env
os.environ.pop("WISPR_API_KEY", None)
os.environ.pop("COHERE_API_KEY", None)  # tests never call Cohere; AI behaviour is tested with a fake
os.environ.pop("DATABASE_URL", None)
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402


@pytest.fixture(scope="session")
def client():
    from app.db import connect, init_db
    from app.main import app
    from tests.seed_support import seed

    init_db()
    conn = connect()
    try:
        seed(conn)
    finally:
        conn.close()

    with TestClient(app) as c:
        yield c
    shutil.rmtree(_TMP, ignore_errors=True)


@pytest.fixture(scope="session")
def auth(client):
    r = client.post("/api/auth/login", json={"email": "demo@voicehire.dev", "password": "Demo@123"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


@pytest.fixture(scope="session")
def vocab(client):
    from app import nlp

    return nlp.get_vocab()
