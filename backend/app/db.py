"""SQLite/PostgreSQL storage: schema and connection helpers."""
from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from typing import Any

from .config import DATABASE_URL, DB_PATH

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS companies (
    id           INTEGER PRIMARY KEY,
    name         TEXT NOT NULL UNIQUE,
    industry     TEXT NOT NULL,
    size         TEXT NOT NULL,
    headquarters TEXT NOT NULL,
    about        TEXT NOT NULL,
    brand_color  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
    id          INTEGER PRIMARY KEY,
    code        TEXT NOT NULL UNIQUE,
    title       TEXT NOT NULL,
    company_id  INTEGER NOT NULL REFERENCES companies(id),
    category    TEXT NOT NULL,
    level       TEXT NOT NULL,
    location    TEXT NOT NULL,
    work_mode   TEXT NOT NULL,
    job_type    TEXT NOT NULL,
    exp_min     REAL NOT NULL,
    exp_max     REAL NOT NULL,
    salary_min  REAL NOT NULL,   -- lakhs per annum
    salary_max  REAL NOT NULL,
    openings    INTEGER NOT NULL DEFAULT 1,
    education   TEXT NOT NULL,
    description TEXT NOT NULL,
    posted_at   TEXT NOT NULL,   -- ISO date
    role_text   TEXT NOT NULL,   -- normalised title + category, for role matching
    search_text TEXT NOT NULL,   -- normalised title + category + company + skills
    is_active   INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS job_skills (
    job_id   INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    skill    TEXT NOT NULL,
    position INTEGER NOT NULL,
    PRIMARY KEY (job_id, skill)
);

CREATE TABLE IF NOT EXISTS job_points (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id   INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    kind     TEXT NOT NULL CHECK (kind IN ('responsibility', 'requirement', 'nice_to_have', 'benefit')),
    position INTEGER NOT NULL,
    text     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS applications (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    job_id     INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    resume_id  INTEGER,
    status     TEXT NOT NULL DEFAULT 'Submitted',
    applied_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (user_id, job_id)
);

CREATE TABLE IF NOT EXISTS resume_profiles (
    user_id      INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    profile_json TEXT NOT NULL,
    updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS job_feedback (
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    job_id     INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    rating     INTEGER NOT NULL CHECK (rating IN (-1, 1)),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, job_id)
);

-- Phrasings the AI rewrote into app commands: reused without another AI call, and a review list of
-- phrasings worth adding as permanent rules.
CREATE TABLE IF NOT EXISTS ai_phrases (
    phrase     TEXT NOT NULL,
    context    TEXT NOT NULL DEFAULT '',
    command    TEXT NOT NULL,
    target     TEXT NOT NULL DEFAULT '',
    hits       INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (phrase, context)
);

CREATE TABLE IF NOT EXISTS recommendation_models (
    user_id        INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    model_version  INTEGER NOT NULL DEFAULT 1,
    weights_json   TEXT NOT NULL,
    positive_count INTEGER NOT NULL DEFAULT 0,
    negative_count INTEGER NOT NULL DEFAULT 0,
    updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS generated_resumes (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    job_id       INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    filename     TEXT NOT NULL,
    cloudinary_public_id TEXT,
    cloudinary_resource_type TEXT,
    cloudinary_url TEXT,
    generated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (user_id, job_id)
);

CREATE INDEX IF NOT EXISTS ix_jobs_location  ON jobs(location);
CREATE INDEX IF NOT EXISTS ix_jobs_work_mode ON jobs(work_mode);
CREATE INDEX IF NOT EXISTS ix_jobs_posted    ON jobs(posted_at);
CREATE INDEX IF NOT EXISTS ix_skills_skill   ON job_skills(skill);
CREATE INDEX IF NOT EXISTS ix_points_job     ON job_points(job_id, kind, position);
"""


class PostgresConnection:
    """Small DB-API compatibility layer so repository SQL stays unchanged."""
    def __init__(self, raw: Any):
        self.raw = raw

    @staticmethod
    def _sql(sql: str) -> str:
        sql = sql.replace("j.location COLLATE NOCASE IN", "LOWER(j.location) IN")
        sql = sql.replace("s.skill = ? COLLATE NOCASE", "LOWER(s.skill) = LOWER(?)")
        sql = sql.replace("c.name = ? COLLATE NOCASE", "LOWER(c.name) = LOWER(?)")
        if sql.lstrip().upper().startswith("INSERT OR IGNORE INTO"):
            sql = sql.replace("INSERT OR IGNORE INTO", "INSERT INTO", 1)
            sql = sql.rstrip().rstrip(";") + " ON CONFLICT DO NOTHING"
        return sql.replace("?", "%s").replace(" COLLATE NOCASE", "")

    def execute(self, sql: str, params: Any = ()):
        cur = self.raw.cursor()
        cur.execute(self._sql(sql), params)
        return cur

    def executemany(self, sql: str, params: Any):
        cur = self.raw.cursor()
        from psycopg2.extras import execute_batch

        execute_batch(cur, self._sql(sql), params, page_size=100)
        return cur

    def executescript(self, sql: str) -> None:
        for statement in sql.split(";"):
            if statement.strip():
                self.execute(statement)

    def commit(self) -> None:
        self.raw.commit()

    def rollback(self) -> None:
        self.raw.rollback()

    def close(self) -> None:
        self.raw.close()


def connect() -> Any:
    if DATABASE_URL:
        import psycopg2
        from psycopg2.extras import DictCursor

        raw = psycopg2.connect(DATABASE_URL, cursor_factory=DictCursor)
        return PostgresConnection(raw)
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def get_db() -> Iterator[Any]:
    """FastAPI dependency: one connection per request."""
    conn = connect()
    try:
        yield conn
    finally:
        conn.close()


def init_db() -> None:
    conn = connect()
    try:
        if DATABASE_URL:
            schema = (SCHEMA.replace("INTEGER PRIMARY KEY AUTOINCREMENT", "SERIAL PRIMARY KEY")
                      .replace("DEFAULT (datetime('now'))", "DEFAULT CURRENT_TIMESTAMP"))
            conn.executescript(schema)
        else:
            conn.executescript(SCHEMA)
            columns = conn.execute("PRAGMA table_info(applications)").fetchall()
            if not any(row["name"] == "resume_id" for row in columns):
                conn.execute("ALTER TABLE applications ADD COLUMN resume_id INTEGER")
        if DATABASE_URL:
            conn.execute("ALTER TABLE applications ADD COLUMN IF NOT EXISTS resume_id INTEGER")
            conn.execute("ALTER TABLE generated_resumes ADD COLUMN IF NOT EXISTS cloudinary_public_id TEXT")
            conn.execute("ALTER TABLE generated_resumes ADD COLUMN IF NOT EXISTS cloudinary_resource_type TEXT")
            conn.execute("ALTER TABLE generated_resumes ADD COLUMN IF NOT EXISTS cloudinary_url TEXT")
        else:
            columns = conn.execute("PRAGMA table_info(generated_resumes)").fetchall()
            existing = {row["name"] for row in columns}
            for name in ("cloudinary_public_id", "cloudinary_resource_type", "cloudinary_url"):
                if name not in existing:
                    conn.execute(f"ALTER TABLE generated_resumes ADD COLUMN {name} TEXT")
        conn.commit()
    finally:
        conn.close()
