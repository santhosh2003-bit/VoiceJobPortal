"""Cohere understanding and natural replies, with Cohere replaced by a fake (no network, no cost)."""
import json

import pytest

from app import ai


def ask(client, auth, text, **ctx):
    r = client.post("/api/assistant", json={"text": text, **ctx}, headers=auth)
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture
def fake_cohere(monkeypatch):
    """Route Cohere calls to canned answers: `commands[text] = {...}` for understanding, `polish(reply)` for wording."""
    state = {"commands": {}, "polish": lambda reply: reply, "opener": "", "calls": []}

    def chat(system, user, **_):
        payload = json.loads(user)
        state["calls"].append(system[:20])
        if system is ai.NATURAL_SYSTEM:
            reworded = state["polish"](payload["reply"]) if payload["reply_needed"] else ""
            return json.dumps({"opener": state["opener"], "reply": reworded})
        answer = state["commands"].get(payload["user_said"])
        if answer is None:
            return json.dumps({"command": "", "target": "conversation", "confidence": 0.9,
                               "clarify": "Could you tell me which job or page you mean?"})
        return json.dumps(answer)

    monkeypatch.setattr(ai, "COHERE_API_KEY", "test-key")
    monkeypatch.setattr(ai, "_chat", chat)
    return state


def test_everything_works_without_cohere(client, auth):
    assert ai.enabled() is False  # conftest removes the key
    assert ask(client, auth, "oh nice")["intent"] in ("fallback", "ack")
    r = client.post("/api/assistant/interpret", json={"text": "open that thing"}, headers=auth).json()
    assert r == {"available": False, "command": "", "target": "", "clarify": ""}


def test_reaction_is_understood(client, auth, fake_cohere):
    fake_cohere["commands"]["oh wow that's lovely"] = {"command": "great", "target": "conversation", "confidence": 0.95}
    res = ask(client, auth, "oh wow that's lovely")
    assert res["intent"] == "ack" and res["interpreted"] == "great"


def test_casual_request_becomes_a_search_that_starts_fresh(client, auth, fake_cohere):
    fake_cohere["commands"]["mujhe paanch lakh se upar wali remote jobs dikhao"] = {
        "command": "remote jobs paying above 5 lakhs", "target": "search", "confidence": 0.9}
    res = ask(client, auth, "mujhe paanch lakh se upar wali remote jobs dikhao",
              filters={"role": "data analyst", "location": ["Hyderabad"]})
    assert res["intent"] == "search"
    assert res["filters"] == {"work_mode": "Remote", "min_salary": 5.0}
    assert all(j["work_mode"] == "Remote" and j["salary_max"] >= 5 for j in res["jobs"])


def test_other_page_requests_are_sent_to_the_phone(client, auth, fake_cohere):
    fake_cohere["commands"]["I want to change what my phone number says"] = {
        "command": "change my phone number to <value>", "target": "profile", "confidence": 0.9}
    res = ask(client, auth, "I want to change what my phone number says")
    assert res["intent"] == "app_command" and res["command"] == "change my phone number"  # slot removed


def test_rewritten_command_is_not_rewritten_again(client, auth, fake_cohere):
    res = ask(client, auth, "zzz qqq unknown words", interpreted=True)
    assert res["intent"] == "fallback" and not any(c.startswith("You convert") for c in fake_cohere["calls"])


def test_unclear_requests_get_a_friendly_question(client, auth, fake_cohere):
    res = ask(client, auth, "the weather is lovely today")
    assert res["intent"] == "clarify" and res["reply"].endswith("?")


def test_risky_commands_need_high_confidence(client, auth, fake_cohere):
    fake_cohere["commands"]["eh just do the thing"] = {"command": "apply for this job", "target": "job", "confidence": 0.6}
    res = ask(client, auth, "eh just do the thing")
    assert res["intent"] == "clarify"


def test_rewrites_are_remembered(client, auth, fake_cohere):
    fake_cohere["commands"]["gimme the top pick"] = {"command": "recommend jobs for me", "target": "search", "confidence": 0.9}
    ask(client, auth, "gimme the top pick")
    fake_cohere["commands"].clear()
    fake_cohere["calls"].clear()
    res = ask(client, auth, "Gimme the top pick!")
    assert res["interpreted"] == "recommend jobs for me"
    assert not any(c.startswith("You convert") for c in fake_cohere["calls"])  # served from ai_phrases


def test_interpret_endpoint_for_app_pages(client, auth, fake_cohere):
    fake_cohere["commands"]["bin whatever I typed"] = {"command": "discard changes", "target": "profile", "confidence": 0.95}
    r = client.post("/api/assistant/interpret", json={"text": "bin whatever I typed", "page": "Profile"}, headers=auth).json()
    assert r["available"] and r["command"] == "discard changes" and r["target"] == "profile"


def test_natural_wording_keeps_facts(client, auth, fake_cohere):
    fake_cohere["polish"] = lambda reply: "Nice! " + reply
    res = ask(client, auth, "python jobs in hyderabad")
    assert res["reply"].startswith("Nice! I found")


def test_natural_wording_that_drops_a_fact_is_rejected(client, auth, fake_cohere):
    fake_cohere["polish"] = lambda reply: "Great news, I found several jobs for you!"
    res = ask(client, auth, "python jobs in hyderabad")
    assert res["reply"].startswith("I found") and "Python" in res["reply"]


def test_long_job_details_are_never_reworded(client, auth, fake_cohere):
    fake_cohere["polish"] = lambda reply: "CHANGED"
    search = ask(client, auth, "data analyst jobs in hyderabad")
    opened = ask(client, auth, "open the first job", result_ids=[j["id"] for j in search["jobs"]])
    assert opened["intent"] == "open_job" and "CHANGED" not in opened["reply"]


def test_must_keep_finds_numbers_names_and_say_phrases():
    keep = ai._must_keep("I found 6 Python jobs in Hyderabad. Say open the first one to hear the full details.")
    assert {"6", "Python", "Hyderabad", "open the first one"} <= set(keep)


def test_general_question_gets_an_honest_answer_not_a_job_filter(client, auth, fake_cohere):
    fake_cohere["commands"]["What is the weather today?"] = {
        "command": "", "target": "conversation", "confidence": 0.9,
        "answer": "I can't check live weather, but I can help you find jobs. What role are you after?"}
    res = ask(client, auth, "What is the weather today?", filters={"role": "data analyst"})
    assert res["intent"] == "conversation" and "weather" in res["reply"]
    assert res["filters"] is None  # the search was not changed into "posted today"


def test_long_replies_keep_their_text_and_get_a_reaction(client, auth, fake_cohere):
    fake_cohere["opener"] = "Ooh, good pick!"
    fake_cohere["polish"] = lambda reply: "CHANGED"
    search = ask(client, auth, "data analyst jobs in hyderabad")
    opened = ask(client, auth, "open the first job", result_ids=[j["id"] for j in search["jobs"]])
    assert opened["reply"].startswith("Ooh, good pick! Job 1.") and "CHANGED" not in opened["reply"]
    assert opened["segments"][0] == {"section": None, "text": "Ooh, good pick!"}


def test_openers_with_facts_are_dropped(client, auth, fake_cohere):
    fake_cohere["opener"] = "Wow, 99 jobs at Google!"
    res = ask(client, auth, "python jobs in hyderabad")
    assert not res["reply"].startswith("Wow")


def test_clear_commands_skip_the_ai(client, auth, fake_cohere):
    search = ask(client, auth, "python jobs in hyderabad")
    fake_cohere["calls"].clear()
    ask(client, auth, "open the second job", result_ids=[j["id"] for j in search["jobs"]])
    assert not any(c.startswith("You convert") for c in fake_cohere["calls"])


def test_unknown_words_go_to_the_ai_first(client, auth, fake_cohere):
    fake_cohere["commands"]["any gigs for a python person around hyderabad"] = {
        "command": "python jobs in hyderabad", "target": "search", "confidence": 0.9}
    res = ask(client, auth, "any gigs for a python person around hyderabad")
    assert res["interpreted"] == "python jobs in hyderabad"
    assert res["filters"] == {"skills": ["Python"], "location": ["Hyderabad"]}
