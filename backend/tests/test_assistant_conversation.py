"""Voice assistant accuracy: conversation, safety, list questions, recommendations and filter edits.

Each test talks to /api/assistant the way the mobile app does (filters, result ids, the open job and the
recent conversation history). A separate user is registered so feedback here never changes the
ranking other test modules rely on.
"""
import pytest


@pytest.fixture(scope="module")
def me(client):
    r = client.post("/api/auth/register", json={"name": "Voice Tester", "email": "voice.tester@example.com",
                                                "password": "secret123"})
    assert r.status_code == 201, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


class Chat:
    """Keeps screen state between turns exactly like HomeScreen does."""

    def __init__(self, client, headers):
        self.client, self.headers = client, headers
        self.filters, self.ids, self.job, self.history = None, [], None, []

    def say(self, text: str) -> dict:
        body = {"text": text, "filters": self.filters, "result_ids": self.ids, "current_job_id": self.job,
                "history": self.history[-12:], "voice": True}
        r = self.client.post("/api/assistant", json=body, headers=self.headers)
        assert r.status_code == 200, r.text
        res = r.json()
        if res["filters"] is not None:
            self.filters = res["filters"]
        if res["jobs"] is not None:
            self.ids = [j["id"] for j in res["jobs"]]
        if res["job"] and res["intent"] in ("open_job", "search", "job_section", "job_question", "feedback"):
            self.job = res["job"]["id"]
        if res["intent"] == "close":
            self.job = None
        reply = res["reply"]  # compressed like App.js recordConversationTurn: keep the start and the prompt at the end
        reply = reply if len(reply) <= 500 else f"{reply[:200]} … {reply[-297:]}"
        self.history += [{"role": "user", "text": text}, {"role": "assistant", "text": reply}]
        return res


@pytest.fixture
def chat(client, me):
    return Chat(client, me)


# ------------------------------------------------------------------ safety: questions never apply
@pytest.mark.parametrize("text", ["can freshers apply", "is it open to freshers", "do I need experience"])
def test_fresher_questions_are_answered_not_applied(chat, text):
    chat.say("data analyst jobs in hyderabad")
    chat.say("open the first job")
    res = chat.say(text)
    assert res["intent"] == "job_question"
    assert res["reply"].startswith(("Yes", "No"))


@pytest.mark.parametrize("text", ["don't apply yet", "I don't want to apply", "do not apply"])
def test_negative_apply_never_starts_an_application(chat, text):
    chat.say("python jobs")
    chat.say("open the first one")
    res = chat.say(text)
    assert res["intent"] == "ack" and "won't apply" in res["reply"]


def test_fresher_question_without_open_job_searches_fresher_jobs(chat):
    res = chat.say("can freshers apply")
    assert res["intent"] == "search" and res["filters"]["experience"] == 0


def test_have_i_applied_and_submit(chat):
    chat.say("devops jobs")
    chat.say("open the first one")
    assert "haven't applied" in chat.say("have I applied")["reply"]
    assert chat.say("submit")["intent"] == "resume_offer"


# ------------------------------------------------------------------ small talk and context
@pytest.mark.parametrize("text,intent", [
    ("thank you", "thanks"), ("thanks a lot", "thanks"), ("bye", "goodbye"), ("who are you", "identity"),
    ("what's your name", "identity"), ("how are you", "small_talk"), ("never mind", "stop"),
    ("hold on", "wait"), ("cool", "ack"), ("hello", "greeting"),
])
def test_small_talk(chat, text, intent):
    assert chat.say(text)["intent"] == intent


def test_repeat_uses_the_last_reply(chat):
    first = chat.say("python jobs")
    assert chat.say("say that again")["reply"] == first["reply"]
    assert chat.say("sorry what")["reply"] == first["reply"]


def test_yes_after_search_opens_the_first_job(chat):
    chat.say("python jobs")
    res = chat.say("yes")
    assert res["intent"] == "open_job" and res["job"]["id"] == chat.ids[0]


def test_yes_after_job_overview_reads_everything_then_yes_applies(chat):
    chat.say("python jobs")
    chat.say("open the second one")
    full = chat.say("yes")
    assert full["intent"] == "job_section" and "Say apply" in full["reply"]
    assert chat.say("yes")["intent"] == "resume_offer"


def test_help_depends_on_what_is_on_screen(chat):
    assert "React developer" in chat.say("help")["reply"]
    chat.say("python jobs")
    assert "in your list" in chat.say("what can I say")["reply"]
    chat.say("open the first one")
    assert "You're looking at" in chat.say("what can I ask")["reply"]


def test_unknown_text_gets_a_friendly_fallback(chat):
    res = chat.say("blah blah something")
    assert res["intent"] == "fallback" and "didn't understand" in res["reply"]


# ------------------------------------------------------------------ job details
@pytest.mark.parametrize("text,section", [
    ("what does this job require", "requirements"), ("what's the job about", "description"),
    ("how many openings", "overview"), ("read the full description", "overview"),
    ("what's the job title", "overview"), ("what does it involve", "responsibilities"),
])
def test_job_detail_phrasings(chat, text, section):
    chat.say("data analyst jobs in hyderabad")
    chat.say("open the first job")
    res = chat.say(text)
    assert res["intent"] == "job_section" and res["section"] == section, res["reply"]


def test_required_skill_question(chat):
    chat.say("data analyst jobs in hyderabad")
    chat.say("open the first job")
    res = chat.say("is python required")
    assert res["intent"] == "job_question" and res["reply"].startswith(("Yes", "No"))


def test_previous_and_next_navigation(chat):
    chat.say("python jobs")
    chat.say("open the second one")
    assert chat.say("previous one")["job"]["id"] == chat.ids[0]
    assert chat.say("next job please")["job"]["id"] == chat.ids[1]
    assert chat.say("go back to the previous job")["job"]["id"] == chat.ids[0]
    assert chat.say("close this")["intent"] == "close"


# ------------------------------------------------------------------ result list
def test_count_more_and_paging(chat):
    chat.say("python jobs")
    total = len(chat.ids)
    assert f"I found {total}" in chat.say("how many jobs did you find")["reply"]
    page1 = chat.say("show me more")
    assert "Number 1:" in page1["reply"]
    page2 = chat.say("show me more")
    assert "Number 6:" in page2["reply"] and "Number 1:" not in page2["reply"]


def test_compare_and_best_in_list(chat):
    chat.say("python jobs")
    res = chat.say("compare the first and second job")
    assert res["intent"] == "compare" and "Job 1" in res["reply"] and "Job 2" in res["reply"]
    best = chat.say("which one pays the most")
    assert best["intent"] == "open_job"
    assert best["job"]["salary_max"] == max(
        chat.client.get(f"/api/jobs/{jid}", headers=chat.headers).json()["salary_max"] for jid in chat.ids)


def test_what_jobs_are_available_and_bare_clear(chat):
    assert chat.say("what jobs are available")["total"] == 65
    chat.say("python jobs in hyderabad")
    assert chat.say("clear")["filters"] == {}


# ------------------------------------------------------------------ filter edits
def test_remove_by_value_and_by_name(chat):
    chat.say("remote python jobs")
    removed = chat.say("remove python")
    assert removed["filters"] == {"work_mode": "Remote"} and removed["reply"].startswith("Removed Python")
    assert "isn't one of your current filters" in chat.say("remove java")["reply"]
    chat.say("not in bangalore")
    chat.say("without remote")
    assert "exclude_work_mode" in chat.filters
    cleared = chat.say("remove the work mode")
    assert "work_mode" not in cleared["filters"] and "exclude_work_mode" not in cleared["filters"]
    assert "There's no salary filter" in chat.say("clear salary filter")["reply"]


def test_zero_results_explains_which_filter_blocks(chat):
    chat.say("data analyst jobs in hyderabad")
    res = chat.say("only remote")
    assert res["total"] == 0 and "Tip: without" in res["reply"]
    assert res["filters"]["work_mode"] == "Remote"  # never relaxed silently


# ------------------------------------------------------------------ profile-aware answers
def test_recommend_and_eligibility_use_profile_skills(chat):
    empty = chat.say("recommend jobs for me")
    assert empty["intent"] == "search" and "no skills yet" in empty["reply"]

    profile = chat.client.get("/api/resume/profile", headers=chat.headers).json()
    profile["skills"] = "Python, SQL, Power BI, Excel"
    assert chat.client.put("/api/resume/profile", json=profile, headers=chat.headers).status_code == 200

    rec = chat.say("which jobs match my profile")
    assert "Based on your profile skills" in rec["reply"]
    top = chat.client.get(f"/api/jobs/{chat.ids[0]}", headers=chat.headers).json()
    assert {"Python", "SQL"} & set(top["skills"])

    chat.say("open the first one")
    elig = chat.say("am I eligible")
    assert elig["intent"] == "job_question" and ("You match" in elig["reply"] or "covers all" in elig["reply"])


def test_like_marks_good_fit(chat):
    chat.say("devops jobs")
    chat.say("open the first one")
    res = chat.say("I like this job")
    assert res["intent"] == "feedback" and res["job"]["user_feedback"] == 1
    assert "bookmark" in chat.say("save this job")["reply"]
