"""Search filters: locations, categories, work modes, job types, salaries, responsibilities and exclusions.

These guard the bugs behind "Sorry, I couldn't find any jobs in Hyderabad": on PostgreSQL the location
filter compared LOWER(location) with an un-lowered city, and a new "find jobs in Hyderabad" kept the
previous search's filters.
"""
import sqlite3

import pytest

from app import jobs as repo


def ask(client, auth, text, **ctx):
    r = client.post("/api/assistant", json={"text": text, **ctx}, headers=auth)
    assert r.status_code == 200, r.text
    return r.json()


# ------------------------------------------------------------------ SQL is case-insensitive without COLLATE NOCASE
def test_filter_sql_lowercases_both_sides_for_postgres():
    where, params = repo._where({"location": ["Hyderabad"], "category": "Data & Analytics", "work_mode": "Remote",
                                 "exclude_category": ["Design"], "exclude_location": ["Pune"]})
    sql = " AND ".join(where)
    assert "COLLATE NOCASE" not in sql  # the Postgres rewrite of this was the zero-results bug
    assert "% hyderabad %" in params and "data & analytics" in params and "design" in params
    assert all(p == p.lower() for p in params if isinstance(p, str))


@pytest.mark.parametrize("stored,matches", [
    ("Hyderabad", True), ("hyderabad", True), ("HYDERABAD", True), ("Hyderabad, Telangana", True),
    ("Gachibowli, Hyderabad", True), ("Hyderabad/Remote", True), ("Secunderabad", True),
    ("Pune", False), ("Hyderabadi Biryani Co", False),
])
def test_location_matches_however_the_city_is_stored(stored, matches):
    db = sqlite3.connect(":memory:")
    db.execute("CREATE TABLE jobs (location TEXT)")
    db.execute("INSERT INTO jobs VALUES (?)", (stored,))
    clause, params = repo._location_clause(["Hyderabad"])
    found = db.execute(f"SELECT COUNT(*) FROM jobs j WHERE {clause}", params).fetchone()[0]
    assert bool(found) is matches


def test_bengaluru_also_matches_bangalore():
    db = sqlite3.connect(":memory:")
    db.execute("CREATE TABLE jobs (location TEXT)")
    db.executemany("INSERT INTO jobs VALUES (?)", [("Bangalore",), ("Bengaluru, Karnataka",), ("Chennai",)])
    clause, params = repo._location_clause(["Bengaluru"])
    assert db.execute(f"SELECT COUNT(*) FROM jobs j WHERE {clause}", params).fetchone()[0] == 2


@pytest.mark.parametrize("stored,matches", [
    ("Remote", True), ("remote", True), ("Work from home", True), ("WFH", True), ("Hybrid", False), ("On-site", False),
])
def test_work_mode_matches_spelling_variants(stored, matches):
    db = sqlite3.connect(":memory:")
    db.execute("CREATE TABLE jobs (work_mode TEXT)")
    db.execute("INSERT INTO jobs VALUES (?)", (stored,))
    clause, params = repo._enum_clause("work_mode", ["Remote"])
    assert bool(db.execute(f"SELECT COUNT(*) FROM jobs j WHERE {clause}", params).fetchone()[0]) is matches


# ------------------------------------------------------------------ the parser understands every kind of filter
@pytest.mark.parametrize("text,expected", [
    ("find jobs in hyderabad", {"location": ["Hyderabad"]}),
    ("jobs that are not internships", {"exclude_job_type": ["Internship"]}),
    ("jobs other than internships", {"exclude_job_type": ["Internship"]}),
    ("no internships", {"exclude_job_type": ["Internship"]}),
    ("not an internship", {"exclude_job_type": ["Internship"]}),
    ("non remote jobs", {"exclude_work_mode": ["Remote"]}),
    ("jobs that are not remote", {"exclude_work_mode": ["Remote"]}),
    ("remote and hybrid jobs", {"exclude_work_mode": ["On-site"]}),
    ("jobs not requiring java and python", {"exclude_skills": ["Java", "Python"]}),
    ("jobs which are not included in developer role and which are not included in java skills",
     {"exclude_skills": ["Java"], "exclude_role": ["developer"]}),
    ("jobs not in data analyst role and without sql skills", {"exclude_skills": ["SQL"], "exclude_role": ["data analyst"]}),
    ("jobs excluding sales and marketing category", {"exclude_category": ["Marketing"]}),
    ("jobs in data and ai category", {"category": "Data & AI"}),
    ("jobs with salary between 6 and 12 lakhs", {"min_salary": 6.0, "max_salary": 12.0}),
    ("jobs not paying between 3 and 5 lakhs", {"exclude_salary_ranges": [{"min": 3.0, "max": 5.0}]}),
    ("jobs with responsibilities like data visualization", {"duty": ["data visualization"]}),
    ("jobs that don't involve coding", {"exclude_duty": ["coding"]}),
    ("jobs that are not internships and not remote in hyderabad",
     {"exclude_job_type": ["Internship"], "exclude_work_mode": ["Remote"], "location": ["Hyderabad"]}),
])
def test_parse_filters(vocab, text, expected):
    from app import nlp

    assert nlp.parse(text, vocab).filters == expected


# ------------------------------------------------------------------ end to end through the assistant
def test_new_search_does_not_keep_old_filters(client, auth):
    old = ask(client, auth, "remote react developer jobs")
    new = ask(client, auth, "find jobs in Hyderabad", filters=old["filters"], result_ids=[j["id"] for j in old["jobs"]])
    direct = client.get("/api/jobs", params={"location": "Hyderabad"}, headers=auth).json()
    assert new["filters"] == {"location": ["Hyderabad"]} and new["total"] == direct["total"] >= 15
    assert all(j["location"] == "Hyderabad" for j in new["jobs"])
    refined = ask(client, auth, "only remote", filters=new["filters"])
    assert refined["filters"] == {"location": ["Hyderabad"], "work_mode": "Remote"}


def test_include_and_exclude_filters_return_the_right_jobs(client, auth):
    not_intern = ask(client, auth, "jobs that are not internships")
    assert not_intern["total"] > 0 and all(j["job_type"] != "Internship" for j in not_intern["jobs"])
    not_remote = ask(client, auth, "jobs that are not remote in hyderabad")
    assert not_remote["total"] > 0
    assert all(j["work_mode"] != "Remote" and j["location"] == "Hyderabad" for j in not_remote["jobs"])
    no_java_dev = ask(client, auth, "find the jobs which are not in developer role and not in java skill")
    assert no_java_dev["total"] > 0
    for job in no_java_dev["jobs"]:
        assert "Java" not in job["skills"] and "developer" not in job["title"].lower()


def test_responsibility_filter(client, auth):
    res = ask(client, auth, "jobs where I will build dashboards")
    assert res["filters"]["duty"] == ["dashboards"] and res["total"] > 0
    assert "involving dashboards" in res["reply"]
    for job in res["jobs"][:5]:
        detail = client.get(f"/api/jobs/{job['id']}", headers=auth).json()
        text = " ".join([detail["description"], *detail["responsibilities"], *detail["requirements"]]).lower()
        assert "dashboard" in text
    removed = ask(client, auth, "remove the responsibilities filter", filters=res["filters"])
    assert "duty" not in removed["filters"]


def test_jobs_api_accepts_duty(client, auth):
    r = client.get("/api/jobs", params={"duty": "dashboards", "exclude_job_type": "Internship"}, headers=auth).json()
    assert r["filters"]["duty"] == ["dashboards"] and r["total"] > 0
