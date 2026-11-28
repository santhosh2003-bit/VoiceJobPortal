def ask(client, auth, text, **ctx):
    r = client.post("/api/assistant", json={"text": text, **ctx}, headers=auth)
    assert r.status_code == 200, r.text
    return r.json()


def test_auth_flow(client):
    assert client.get("/api/jobs").status_code == 401
    bad = client.post("/api/auth/login", json={"email": "demo@voicehire.dev", "password": "wrong"})
    assert bad.status_code == 401
    r = client.post("/api/auth/register", json={"name": "Test User", "email": "test.user@example.com", "password": "secret123"})
    assert r.status_code == 201 and r.json()["token"]
    dup = client.post("/api/auth/register", json={"name": "Test User", "email": "TEST.user@example.com", "password": "secret123"})
    assert dup.status_code == 409
    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {r.json()['token']}"})
    assert me.json()["email"] == "test.user@example.com"


def test_job_list_filters(client, auth):
    r = client.get("/api/jobs", params={"role": "data analyst", "location": "Hyderabad"}, headers=auth).json()
    assert r["total"] >= 2
    assert all(j["location"] == "Hyderabad" and "Data Analyst" in j["title"] for j in r["jobs"])

    r = client.get("/api/jobs", params={"skills": "Python,SQL", "min_salary": 15}, headers=auth).json()
    assert r["total"] >= 1
    assert all({"Python", "SQL"} <= set(j["skills"]) and j["salary_max"] >= 15 for j in r["jobs"])

    r = client.get("/api/jobs", params={"sort": "salary_desc"}, headers=auth).json()
    maxes = [j["salary_max"] for j in r["jobs"]]
    assert maxes == sorted(maxes, reverse=True) and r["total"] == 65


def test_job_detail(client, auth):
    job = client.get("/api/jobs/1", headers=auth).json()
    for key in ("description", "responsibilities", "requirements", "skills", "benefits", "education", "company_info"):
        assert job[key], key
    assert client.get("/api/jobs/9999", headers=auth).status_code == 404


def test_voice_conversation(client, auth):
    # 1. spoken search
    s = ask(client, auth, "Show me data analyst jobs in Hyderabad")
    assert s["intent"] == "search"
    assert s["filters"]["role"] == "data analyst" and s["filters"]["location"] == ["Hyderabad"]
    ids = [j["id"] for j in s["jobs"]]
    assert len(ids) >= 2 and "I found" in s["reply"]

    # 2. open by position
    o = ask(client, auth, "open the first job", filters=s["filters"], result_ids=ids)
    assert o["intent"] == "open_job" and o["job"]["id"] == ids[0]

    # 3. ask about a section of the open job
    q = ask(client, auth, "what are the requirements", filters=s["filters"], result_ids=ids, current_job_id=ids[0])
    assert q["intent"] == "job_section" and q["section"] == "requirements"
    assert q["job"]["requirements"][1].rstrip(".") in q["reply"]

    r = ask(client, auth, "what are the roles and responsibilities", result_ids=ids, current_job_id=ids[0])
    assert r["section"] == "responsibilities"

    # 4. yes / no question
    y = ask(client, auth, "is it remote", result_ids=ids, current_job_id=ids[0])
    assert y["intent"] == "job_question" and y["reply"].startswith(("Yes", "No"))

    # 5. refine the current search
    ref = ask(client, auth, "only hybrid ones", filters=s["filters"], result_ids=ids)
    assert ref["filters"]["work_mode"] == "Hybrid" and ref["filters"]["role"] == "data analyst"
    assert all(j["work_mode"] == "Hybrid" for j in ref["jobs"])

    # 6. next job
    n = ask(client, auth, "next job", result_ids=ids, current_job_id=ids[0])
    assert n["job"]["id"] == ids[1]

    # 7. apply by voice
    a = ask(client, auth, "apply for this job", result_ids=ids, current_job_id=ids[1])
    assert a["intent"] == "apply" and a["job"]["applied"]
    apps = client.get("/api/applications", headers=auth).json()
    assert any(x["job"]["id"] == ids[1] for x in apps)
    again = ask(client, auth, "apply for this job", result_ids=ids, current_job_id=ids[1])
    assert "already applied" in again["reply"]


def test_relaxation_and_single_match(client, auth):
    relaxed = ask(client, auth, "senior accountant jobs in hyderabad")
    assert relaxed["total"] > 0 and relaxed["relaxed"] == ["level", "location"]

    single = ask(client, auth, "lead devops engineer jobs")
    assert single["total"] == 1 and single["job"]["title"] == "Lead DevOps Engineer"


def test_other_intents(client, auth):
    assert ask(client, auth, "astronaut jobs")["intent"] == "no_match"
    assert ask(client, auth, "clear all filters")["total"] == 65
    assert ask(client, auth, "hello")["intent"] == "greeting"
    assert ask(client, auth, "what can you do")["intent"] == "help"
    sec = ask(client, auth, "what are the requirements")
    assert sec["intent"] == "job_section" and sec["job"] is None
