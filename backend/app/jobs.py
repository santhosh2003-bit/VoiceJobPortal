"""Job queries: filtering, detail view, applications and filter metadata."""
from __future__ import annotations

import datetime as dt
import re
import sqlite3
from typing import Any

from .textnorm import normalize, search_tokens

WORK_MODES = ["On-site", "Hybrid", "Remote"]
JOB_TYPES = ["Full-time", "Part-time", "Contract", "Internship"]
LEVELS = ["Internship", "Entry", "Mid", "Senior", "Lead"]
SORTS = ["relevance", "latest", "salary_desc", "salary_asc"]

FILTER_KEYS = (
    "q", "role", "category", "location", "work_mode", "job_type", "level", "experience",
    "experience_max", "min_salary", "max_salary", "skills", "company", "posted_within", "sort",
)

_BASE_SELECT = """
SELECT j.*, c.name AS company, c.brand_color, c.industry, c.size AS company_size,
       c.headquarters, c.about AS company_about,
       EXISTS (SELECT 1 FROM applications a WHERE a.job_id = j.id AND a.user_id = ?) AS applied
FROM jobs j
JOIN companies c ON c.id = j.company_id
"""


# ------------------------------------------------------------------ filters
def _as_list(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        value = value.split(",")
    return [str(v).strip() for v in value if str(v).strip()]


def _as_float(value: Any, lo: float, hi: float) -> float | None:
    try:
        f = float(value)
    except (TypeError, ValueError):
        return None
    return f if lo <= f <= hi else None


def clean_filters(raw: dict | None) -> dict:
    """Validate a filter dict coming from the UI or the voice parser."""
    raw = raw or {}
    out: dict[str, Any] = {}
    for key in ("q", "role", "category", "company"):
        val = raw.get(key)
        if isinstance(val, str) and val.strip():
            out[key] = val.strip()[:80]
    for key in ("location", "skills"):
        vals = _as_list(raw.get(key))[:8]
        if vals:
            out[key] = vals
    if raw.get("work_mode") in WORK_MODES:
        out["work_mode"] = raw["work_mode"]
    if raw.get("job_type") in JOB_TYPES:
        out["job_type"] = raw["job_type"]
    if raw.get("level") in LEVELS:
        out["level"] = raw["level"]
    for key, hi in (("experience", 40), ("experience_max", 40), ("min_salary", 500), ("max_salary", 500)):
        val = _as_float(raw.get(key), 0, hi)
        if val is not None:
            out[key] = val
    if "experience_max" in out and "experience" not in out:
        out["experience"] = 0.0
    posted = _as_float(raw.get("posted_within"), 1, 365)
    if posted is not None:
        out["posted_within"] = int(posted)
    if raw.get("sort") in SORTS and raw.get("sort") != "relevance":
        out["sort"] = raw["sort"]
    ids = raw.get("ids")
    if ids:
        out["ids"] = [int(i) for i in ids][:200]
    return out


def _where(f: dict) -> tuple[list[str], list[Any]]:
    where, params = ["j.is_active = 1"], []
    for tok in search_tokens(f.get("role")):
        where.append("j.role_text LIKE ?")
        params.append(f"% {tok}%")
    for tok in search_tokens(f.get("q")):
        where.append("j.search_text LIKE ?")
        params.append(f"% {tok}%")
    if f.get("category"):
        where.append("j.category = ?")
        params.append(f["category"])
    if f.get("location"):
        where.append(f"j.location COLLATE NOCASE IN ({','.join('?' * len(f['location']))})")
        params.extend(f["location"])
    for key in ("work_mode", "job_type", "level"):
        if f.get(key):
            where.append(f"j.{key} = ?")
            params.append(f[key])
    if f.get("experience") is not None:
        lo = f["experience"]
        hi = f.get("experience_max", lo)
        where.append("j.exp_min <= ? AND j.exp_max >= ?")
        params.extend([hi, lo])
    if f.get("min_salary") is not None:
        where.append("j.salary_max >= ?")
        params.append(f["min_salary"])
    if f.get("max_salary") is not None:
        where.append("j.salary_min <= ?")
        params.append(f["max_salary"])
    for skill in f.get("skills", []):
        where.append(
            "EXISTS (SELECT 1 FROM job_skills s WHERE s.job_id = j.id AND s.skill = ? COLLATE NOCASE)"
        )
        params.append(skill)
    if f.get("company"):
        where.append("c.name = ? COLLATE NOCASE")
        params.append(f["company"])
    if f.get("posted_within"):
        where.append("j.posted_at >= ?")
        params.append((dt.date.today() - dt.timedelta(days=f["posted_within"] - 1)).isoformat())
    if f.get("ids"):
        where.append(f"j.id IN ({','.join('?' * len(f['ids']))})")
        params.extend(f["ids"])
    return where, params


# ------------------------------------------------------------------ labels
def days_ago(posted_at: str) -> int:
    return max(0, (dt.date.today() - dt.date.fromisoformat(posted_at)).days)


def posted_label(days: int) -> str:
    if days == 0:
        return "Today"
    if days == 1:
        return "Yesterday"
    if days < 7:
        return f"{days} days ago"
    if days < 14:
        return "1 week ago"
    if days < 30:
        return f"{days // 7} weeks ago"
    return "30+ days ago"


def experience_label(lo: float, hi: float) -> str:
    if lo == 0 and hi <= 1:
        return "Fresher (0-1 yr)"
    return f"{lo:g}-{hi:g} yrs"


def monthly_k(lpa: float) -> int:
    return round(lpa * 100000 / 12 / 1000)


def salary_label(lo: float, hi: float, job_type: str) -> str:
    if job_type == "Internship":
        return f"₹{monthly_k(lo)}k-{monthly_k(hi)}k/month"
    return f"₹{lo:g}-{hi:g} LPA"


def _initials(name: str) -> str:
    parts = [p for p in re.split(r"\s+", name) if p]
    return (parts[0][0] + (parts[1][0] if len(parts) > 1 else "")).upper()


def _first_sentence(text: str) -> str:
    m = re.match(r"(.+?[.!?])(\s|$)", text)
    return m.group(1) if m else text


def _skills_for(conn: sqlite3.Connection, ids: list[int]) -> dict[int, list[str]]:
    if not ids:
        return {}
    rows = conn.execute(
        f"SELECT job_id, skill FROM job_skills WHERE job_id IN ({','.join('?' * len(ids))})"
        " ORDER BY job_id, position",
        ids,
    ).fetchall()
    out: dict[int, list[str]] = {i: [] for i in ids}
    for r in rows:
        out[r["job_id"]].append(r["skill"])
    return out


def _summary(row: sqlite3.Row, skills: list[str]) -> dict:
    d = days_ago(row["posted_at"])
    return {
        "id": row["id"],
        "code": row["code"],
        "title": row["title"],
        "company": row["company"],
        "company_initials": _initials(row["company"]),
        "brand_color": row["brand_color"],
        "industry": row["industry"],
        "category": row["category"],
        "level": row["level"],
        "location": row["location"],
        "work_mode": row["work_mode"],
        "job_type": row["job_type"],
        "exp_min": row["exp_min"],
        "exp_max": row["exp_max"],
        "experience_label": experience_label(row["exp_min"], row["exp_max"]),
        "salary_min": row["salary_min"],
        "salary_max": row["salary_max"],
        "salary_label": salary_label(row["salary_min"], row["salary_max"], row["job_type"]),
        "openings": row["openings"],
        "posted_at": row["posted_at"],
        "days_ago": d,
        "posted_label": posted_label(d),
        "skills": skills,
        "snippet": _first_sentence(row["description"]),
        "applied": bool(row["applied"]),
    }


def _relevance(job: dict, f: dict) -> float:
    title = " " + normalize(job["title"])
    score = 0.0
    for tok in search_tokens(f.get("role")) + search_tokens(f.get("q")):
        score += 3 if f" {tok}" in title else 1
    for skill in f.get("skills", []):
        if normalize(skill) in title:
            score += 2
    return score + max(0, 30 - job["days_ago"]) / 60


# ------------------------------------------------------------------ queries
def search_jobs(conn: sqlite3.Connection, f: dict, user_id: int, limit: int = 100) -> tuple[int, list[dict]]:
    where, params = _where(f)
    rows = conn.execute(_BASE_SELECT + " WHERE " + " AND ".join(where), [user_id, *params]).fetchall()
    skills = _skills_for(conn, [r["id"] for r in rows])
    jobs = [_summary(r, skills.get(r["id"], [])) for r in rows]

    # Hard filters are resolved above. Personalization only changes ordering and
    # adds a factual explanation; it never relaxes filters or alters job fields.
    from . import recommendations
    query_scores = {int(job["id"]): _relevance(job, f) for job in jobs}
    jobs = recommendations.rank_jobs(conn, user_id, jobs, query_scores)

    sort = f.get("sort", "relevance")
    if sort == "latest":
        jobs.sort(key=lambda j: (j["days_ago"], -j["salary_max"]))
    elif sort == "salary_desc":
        jobs.sort(key=lambda j: (-j["salary_max"], -j["salary_min"]))
    elif sort == "salary_asc":
        jobs.sort(key=lambda j: (j["salary_min"], j["salary_max"]))
    else:
        jobs.sort(key=lambda j: (-(j["_query_rank"] + j["_personal_rank"]), j["days_ago"]))
    for job in jobs:
        job.pop("_query_rank", None)
        job.pop("_personal_rank", None)
    return len(jobs), jobs[:limit]


def jobs_by_ids(conn: sqlite3.Connection, ids: list[int], user_id: int) -> list[dict]:
    if not ids:
        return []
    _, jobs = search_jobs(conn, {"ids": ids}, user_id, limit=len(ids))
    order = {jid: i for i, jid in enumerate(ids)}
    return sorted(jobs, key=lambda j: order.get(j["id"], 1_000))


def job_exists(conn: sqlite3.Connection, job_id: int | None) -> bool:
    if not job_id:
        return False
    return conn.execute("SELECT 1 FROM jobs WHERE id = ? AND is_active = 1", (job_id,)).fetchone() is not None


def get_job(conn: sqlite3.Connection, job_id: int, user_id: int) -> dict | None:
    row = conn.execute(_BASE_SELECT + " WHERE j.id = ? AND j.is_active = 1", (user_id, job_id)).fetchone()
    if not row:
        return None
    job = _summary(row, _skills_for(conn, [job_id])[job_id])
    points: dict[str, list[str]] = {"responsibility": [], "requirement": [], "nice_to_have": [], "benefit": []}
    for p in conn.execute(
        "SELECT kind, text FROM job_points WHERE job_id = ? ORDER BY kind, position", (job_id,)
    ):
        points[p["kind"]].append(p["text"])
    job.update(
        description=row["description"],
        responsibilities=points["responsibility"],
        requirements=points["requirement"],
        nice_to_have=points["nice_to_have"],
        benefits=points["benefit"],
        education=row["education"],
        company_info={
            "name": row["company"],
            "industry": row["industry"],
            "size": row["company_size"],
            "headquarters": row["headquarters"],
            "about": row["company_about"],
        },
    )
    feedback = conn.execute(
        "SELECT rating FROM job_feedback WHERE user_id = ? AND job_id = ?", (user_id, job_id)
    ).fetchone()
    job["user_feedback"] = int(feedback["rating"]) if feedback else 0
    return job


def apply(conn: sqlite3.Connection, user_id: int, job_id: int, resume_id: int | None = None) -> bool:
    """Create/update an application and optionally associate its saved resume."""
    cur = conn.execute(
        "INSERT INTO applications (user_id, job_id, resume_id) VALUES (?, ?, ?) "
        "ON CONFLICT(user_id, job_id) DO NOTHING",
        (user_id, job_id, resume_id),
    )
    created = cur.rowcount == 1
    if resume_id is not None:
        conn.execute(
            "UPDATE applications SET resume_id = ? WHERE user_id = ? AND job_id = ?",
            (resume_id, user_id, job_id),
        )
    conn.commit()
    return created


def applications(conn: sqlite3.Connection, user_id: int) -> list[dict]:
    rows = conn.execute(
        "SELECT job_id, status, applied_at, resume_id FROM applications WHERE user_id = ? ORDER BY applied_at DESC, id DESC",
        (user_id,),
    ).fetchall()
    by_id = {j["id"]: j for j in jobs_by_ids(conn, [r["job_id"] for r in rows], user_id)}
    items = []
    for row in rows:
        job = by_id.get(row["job_id"])
        if not job:
            continue
        saved = None
        if row["resume_id"] is not None:
            resume_row = conn.execute(
                "SELECT id, filename, generated_at FROM generated_resumes WHERE id = ? AND user_id = ?",
                (row["resume_id"], user_id),
            ).fetchone()
            if resume_row:
                saved = dict(resume_row)
        items.append({"status": row["status"], "applied_at": row["applied_at"], "job": job, "resume": saved})
    return items


def meta(conn: sqlite3.Connection) -> dict:
    def col(sql: str) -> list[str]:
        return [r[0] for r in conn.execute(sql)]

    return {
        "locations": col("SELECT location FROM jobs WHERE is_active = 1 GROUP BY location ORDER BY COUNT(*) DESC, location"),
        "categories": col("SELECT category FROM jobs WHERE is_active = 1 GROUP BY category ORDER BY category"),
        "companies": col("SELECT name FROM companies ORDER BY name"),
        "skills": col("SELECT skill FROM job_skills GROUP BY skill ORDER BY COUNT(*) DESC, skill LIMIT 60"),
        "work_modes": WORK_MODES,
        "job_types": JOB_TYPES,
        "levels": LEVELS,
        "sorts": SORTS,
        "total_jobs": conn.execute("SELECT COUNT(*) FROM jobs WHERE is_active = 1").fetchone()[0],
    }
