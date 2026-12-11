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
    "q", "role", "exclude_role", "category", "exclude_category", "location", "exclude_location",
    "work_mode", "exclude_work_mode", "job_type", "exclude_job_type", "level", "exclude_level",
    "experience", "experience_max", "min_salary", "max_salary", "exclude_salary_ranges",
    "skills", "exclude_skills", "company", "posted_within", "sort", "duty", "exclude_duty",
)

ROLE_EXCLUSION_ALIASES = {
    "development": ("development", "developer"),
    "developer": ("developer", "development"),
}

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
    for key in ("location", "skills", "exclude_location", "exclude_skills", "exclude_category", "duty", "exclude_duty"):
        vals = _as_list(raw.get(key))[:8]
        if vals:
            out[key] = [value[:80] for value in dict.fromkeys(vals)]
    excluded_roles = [value[:80] for value in _as_list(raw.get("exclude_role"))[:8]]
    if excluded_roles:
        out["exclude_role"] = excluded_roles
    for key, choices in (
        ("work_mode", WORK_MODES), ("exclude_work_mode", WORK_MODES),
        ("job_type", JOB_TYPES), ("exclude_job_type", JOB_TYPES),
        ("level", LEVELS), ("exclude_level", LEVELS),
    ):
        value = raw.get(key)
        if key.startswith("exclude_"):
            values = [value for value in _as_list(value) if value in choices]
            if values:
                out[key] = list(dict.fromkeys(values))[:8]
        elif value in choices:
            out[key] = value
    for key, hi in (("experience", 40), ("experience_max", 40), ("min_salary", 500), ("max_salary", 500)):
        val = _as_float(raw.get(key), 0, hi)
        if val is not None:
            out[key] = val
    if "experience_max" in out and "experience" not in out:
        out["experience"] = 0.0
    posted = _as_float(raw.get("posted_within"), 1, 365)
    if posted is not None:
        out["posted_within"] = int(posted)
    ranges = []
    for value in raw.get("exclude_salary_ranges", [])[:8] if isinstance(raw.get("exclude_salary_ranges"), list) else []:
        if not isinstance(value, dict):
            continue
        lo = _as_float(value.get("min"), 0, 500)
        hi = _as_float(value.get("max"), 0, 500)
        if lo is not None and hi is not None:
            ranges.append({"min": min(lo, hi), "max": max(lo, hi)})
    if ranges:
        out["exclude_salary_ranges"] = ranges
    if raw.get("sort") in SORTS and raw.get("sort") != "relevance":
        out["sort"] = raw["sort"]
    ids = raw.get("ids")
    if ids:
        out["ids"] = [int(i) for i in ids][:200]
    return out


# Every comparison below lower-cases BOTH sides in SQL itself, so it behaves the same on SQLite and
# PostgreSQL (Postgres has no COLLATE NOCASE and its LIKE is case-sensitive).
_LOCATION_SQL = "(' ' || LOWER(REPLACE(REPLACE(REPLACE(j.location, ',', ' '), '/', ' '), '-', ' ')) || ' ')"
_ENUM_VARIANTS = {  # how stored values may be spelled -> compared after removing spaces and hyphens
    "Remote": ["remote", "workfromhome", "wfh", "fullyremote"],
    "Hybrid": ["hybrid"],
    "On-site": ["onsite", "office", "inoffice", "workfromoffice", "onpremise", "onpremises"],
    "Full-time": ["fulltime", "permanent"],
    "Part-time": ["parttime"],
    "Contract": ["contract", "contractual", "freelance", "temporary"],
    "Internship": ["internship", "intern", "trainee"],
    "Entry": ["entry", "entrylevel", "junior", "fresher"],
    "Mid": ["mid", "midlevel", "intermediate"],
    "Senior": ["senior"],
    "Lead": ["lead", "principal", "staff"],
}


def _location_terms(value: str) -> list[str]:
    """'Bengaluru' -> ['bengaluru', 'bangalore', ...] so data stored either way matches."""
    from .nlp import CITY_ALIASES  # local import: nlp imports nothing from here, but keep load order simple

    terms = [normalize(value)]
    for canonical, aliases in CITY_ALIASES.items():
        if normalize(canonical) == terms[0]:
            terms.extend(normalize(a) for a in aliases)
    return [t for t in dict.fromkeys(terms) if t]


def _location_clause(values: list[str]) -> tuple[str, list[str]]:
    """Word match inside the stored location, so 'Hyderabad' also finds 'Gachibowli, Hyderabad, Telangana'."""
    terms = [term for value in values for term in _location_terms(value)]
    return "(" + " OR ".join(f"{_LOCATION_SQL} LIKE ?" for _ in terms) + ")", [f"% {t} %" for t in terms]


def _enum_clause(column: str, values: list[str]) -> tuple[str, list[str]]:
    variants = [v for value in values for v in _ENUM_VARIANTS.get(value, [re.sub(r"[\s-]", "", value.lower())])]
    expr = f"REPLACE(REPLACE(LOWER(j.{column}), '-', ''), ' ', '')"
    return f"{expr} IN ({','.join('?' * len(variants))})", variants


def _where(f: dict) -> tuple[list[str], list[Any]]:
    where, params = ["j.is_active = 1"], []
    for tok in search_tokens(f.get("role")):
        where.append("(' ' || LOWER(j.role_text)) LIKE ?")
        params.append(f"% {tok}%")
    for role in f.get("exclude_role", []):
        groups = []
        for tok in search_tokens(role):
            aliases = ROLE_EXCLUSION_ALIASES.get(tok, (tok,))
            groups.append("(" + " OR ".join("(' ' || LOWER(j.role_text)) LIKE ?" for _ in aliases) + ")")
            params.extend(f"% {alias}%" for alias in aliases)
        if groups:
            where.append("NOT (" + " AND ".join(groups) + ")")
    for tok in search_tokens(f.get("q")):
        where.append("(' ' || LOWER(j.search_text)) LIKE ?")
        params.append(f"% {tok}%")
    # duties: words that must appear in the job's responsibilities, requirements or description
    for key, negate in (("duty", False), ("exclude_duty", True)):
        for phrase in f.get(key, []):
            toks = [t for t in search_tokens(phrase) if len(t) >= 3]
            if not toks:
                continue
            exists = " AND ".join(
                "(EXISTS (SELECT 1 FROM job_points p WHERE p.job_id = j.id"
                " AND p.kind IN ('responsibility', 'requirement') AND LOWER(p.text) LIKE ?)"
                " OR LOWER(j.description) LIKE ?)" for _ in toks)
            where.append(("NOT " if negate else "") + f"({exists})")
            for tok in toks:
                params.extend([f"%{tok}%", f"%{tok}%"])
    if f.get("category"):
        where.append("LOWER(j.category) = ?")
        params.append(f["category"].lower())
    if f.get("exclude_category"):
        where.append(f"LOWER(j.category) NOT IN ({','.join('?' * len(f['exclude_category']))})")
        params.extend(c.lower() for c in f["exclude_category"])
    if f.get("location"):
        clause, values = _location_clause(f["location"])
        where.append(clause)
        params.extend(values)
    if f.get("exclude_location"):
        clause, values = _location_clause(f["exclude_location"])
        where.append("NOT " + clause)
        params.extend(values)
    for key in ("work_mode", "job_type", "level"):
        if f.get(key):
            clause, values = _enum_clause(key, [f[key]])
            where.append(clause)
            params.extend(values)
    for key, column in (
        ("exclude_work_mode", "work_mode"), ("exclude_job_type", "job_type"), ("exclude_level", "level"),
    ):
        values = f.get(key, [])
        if values:
            clause, variants = _enum_clause(column, values)
            where.append("NOT " + clause)
            params.extend(variants)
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
    for salary_range in f.get("exclude_salary_ranges", []):
        where.append("NOT (j.salary_max >= ? AND j.salary_min <= ?)")
        params.extend([salary_range["min"], salary_range["max"]])
    for skill in f.get("skills", []):
        where.append(
            "EXISTS (SELECT 1 FROM job_skills s WHERE s.job_id = j.id AND s.skill = ? COLLATE NOCASE)"
        )
        params.append(skill)
    for skill in f.get("exclude_skills", []):
        where.append(
            "NOT EXISTS (SELECT 1 FROM job_skills s WHERE s.job_id = j.id AND s.skill = ? COLLATE NOCASE)"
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
def search_jobs(
    conn: sqlite3.Connection,
    f: dict,
    user_id: int,
    limit: int = 100,
    *,
    exclude_ids: list[int] | None = None,
    exclude_disliked: bool = True,
) -> tuple[int, list[dict]]:
    where, params = _where(f)
    if exclude_ids:
        ids = list(dict.fromkeys(int(job_id) for job_id in exclude_ids))[:200]
        where.append(f"j.id NOT IN ({','.join('?' for _ in ids)})")
        params.extend(ids)
    if exclude_disliked:
        disliked_ids = [
            int(row["job_id"])
            for row in conn.execute(
                "SELECT job_id FROM job_feedback WHERE user_id = ? AND rating = -1", (user_id,)
            )
        ]
        if disliked_ids:
            where.append(f"j.id NOT IN ({','.join('?' for _ in disliked_ids)})")
            params.extend(disliked_ids)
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
    _, jobs = search_jobs(conn, {"ids": ids}, user_id, limit=len(ids), exclude_disliked=False)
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
