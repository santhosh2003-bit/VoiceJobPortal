"""Builds the demo database from `seed_data`.

Run `python -m app.seed --reset` from the backend folder to rebuild the jobs
(posted dates are relative to today, so "posted this week" keeps working).
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import sqlite3

from .config import DEMO_USER
from .db import connect, init_db
from .security import hash_password
from .seed_data import (
    COMPANIES, GENERAL_BENEFITS, INTERN_BENEFITS, LEVELS, MODE_BENEFITS, POSTINGS, ROLES,
)
from .textnorm import lower_words, normalize


def _half(x: float) -> float:
    return round(x * 2) / 2


def _pick(seq: list[str], key: str, count: int) -> list[str]:
    start = int(hashlib.md5(key.encode()).hexdigest(), 16) % len(seq)
    return [seq[(start + i) % len(seq)] for i in range(count)]


def _experience_line(level: str, area: str) -> str:
    return {
        "Internship": f"Final-year student or recent graduate with a strong interest in {area}",
        "Entry": f"0 to 2 years of experience in {area}; freshers with strong projects are welcome",
        "Mid": f"2 to 5 years of experience in {area}",
        "Senior": f"5 to 8 years of hands-on experience in {area}",
        "Lead": f"8 or more years of experience in {area}, including at least 2 years leading a team",
    }[level]


def build_posting(n: int, posting: tuple, today: dt.date) -> dict:
    role_key, level, company_key, city, mode, job_type, days_ago, openings = posting
    role = ROLES[role_key]
    company = COMPANIES[company_key]
    lv = LEVELS[level]

    title = lv["title"].format(title=role["title"])
    lo, hi = role["base"]
    salary_min, salary_max = _half(lo * lv["mult"]), _half(hi * lv["mult"])
    exp_min, exp_max = lv["exp"]
    fill = {"title": title, "company": company["name"], "industry": lower_words(company["industry"])}

    responsibilities = list(role["responsibilities"])
    if level == "Internship":
        responsibilities = responsibilities[:4] + ["Learn from mentors and present your work at the end of the internship"]
    elif level == "Senior":
        responsibilities.append("Mentor junior team members and review their work")
    elif level == "Lead":
        responsibilities.append(f"Lead a team of {openings + 4} people and own delivery, planning and hiring")

    requirements = [_experience_line(level, role["area"])] + list(role["requirements"])
    nice = [item.format(**fill) for item in role["nice_to_have"]]

    if level == "Internship":
        benefits = list(INTERN_BENEFITS) + [MODE_BENEFITS[mode]]
    else:
        benefits = _pick(GENERAL_BENEFITS, f"{role_key}{company_key}{level}", 3) + [MODE_BENEFITS[mode]]

    education = role["education"] + (" (final-year students can apply)" if level == "Internship" else "")
    skills = list(role["skills"])

    return {
        "id": n,
        "code": f"VH-{1000 + n}",
        "title": title,
        "company_key": company_key,
        "category": role["category"],
        "level": level,
        "location": city,
        "work_mode": mode,
        "job_type": job_type,
        "exp_min": exp_min,
        "exp_max": exp_max,
        "salary_min": salary_min,
        "salary_max": salary_max,
        "openings": openings,
        "education": education,
        "description": role["description"].format(**fill),
        "posted_at": (today - dt.timedelta(days=days_ago)).isoformat(),
        "role_text": " " + normalize(f"{title} {role['category']}") + " ",
        "search_text": " " + normalize(f"{title} {role['category']} {company['name']} {' '.join(skills)}") + " ",
        "skills": skills,
        "points": {
            "responsibility": responsibilities,
            "requirement": requirements,
            "nice_to_have": nice,
            "benefit": benefits,
        },
    }


def ensure_demo_user(conn: sqlite3.Connection) -> None:
    exists = conn.execute("SELECT 1 FROM users WHERE email = ?", (DEMO_USER["email"],)).fetchone()
    if not exists:
        conn.execute(
            "INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)",
            (DEMO_USER["name"], DEMO_USER["email"], hash_password(DEMO_USER["password"])),
        )


def seed(conn: sqlite3.Connection, reset: bool = False) -> bool:
    """Fill companies and jobs. Returns True when jobs were (re)written."""
    has_jobs = conn.execute("SELECT COUNT(*) FROM jobs").fetchone()[0] > 0
    if has_jobs and not reset:
        ensure_demo_user(conn)
        conn.commit()
        return False

    conn.executescript(
        "DELETE FROM applications; DELETE FROM job_points; DELETE FROM job_skills;"
        "DELETE FROM jobs; DELETE FROM companies;"
    )
    company_ids: dict[str, int] = {}
    for i, (key, c) in enumerate(COMPANIES.items(), start=1):
        conn.execute(
            "INSERT INTO companies (id, name, industry, size, headquarters, about, brand_color)"
            " VALUES (?, ?, ?, ?, ?, ?, ?)",
            (i, c["name"], c["industry"], c["size"], c["headquarters"], c["about"], c["brand_color"]),
        )
        company_ids[key] = i

    today = dt.date.today()
    for n, posting in enumerate(POSTINGS, start=1):
        job = build_posting(n, posting, today)
        conn.execute(
            """INSERT INTO jobs (id, code, title, company_id, category, level, location, work_mode,
                   job_type, exp_min, exp_max, salary_min, salary_max, openings, education,
                   description, posted_at, role_text, search_text)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                job["id"], job["code"], job["title"], company_ids[job["company_key"]], job["category"],
                job["level"], job["location"], job["work_mode"], job["job_type"], job["exp_min"],
                job["exp_max"], job["salary_min"], job["salary_max"], job["openings"], job["education"],
                job["description"], job["posted_at"], job["role_text"], job["search_text"],
            ),
        )
        conn.executemany(
            "INSERT INTO job_skills (job_id, skill, position) VALUES (?, ?, ?)",
            [(n, skill, pos) for pos, skill in enumerate(job["skills"])],
        )
        for kind, items in job["points"].items():
            conn.executemany(
                "INSERT INTO job_points (job_id, kind, position, text) VALUES (?, ?, ?, ?)",
                [(n, kind, pos, text) for pos, text in enumerate(items)],
            )
    ensure_demo_user(conn)
    conn.commit()
    return True


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed the VoiceHire demo database")
    parser.add_argument("--reset", action="store_true", help="delete and rebuild all jobs")
    args = parser.parse_args()
    init_db()
    conn = connect()
    try:
        wrote = seed(conn, reset=args.reset)
        count = conn.execute("SELECT COUNT(*) FROM jobs").fetchone()[0]
    finally:
        conn.close()
    print(("Seeded" if wrote else "Already seeded:"), count, "jobs")


if __name__ == "__main__":
    main()
