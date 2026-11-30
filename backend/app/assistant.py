"""Voice assistant: understands one utterance and answers from the jobs database.

The browser does speech-to-text and text-to-speech. It sends the recognised
text plus the screen context (current filters, the order of the result list and
the job that is open) and gets back:

    intent    what was understood (search, open_job, job_section, apply ...)
    reply     text to show in the chat
    segments  [{section, text}] to speak; `section` tells the UI what to highlight
    filters   the filters now applied (the UI shows them as chips and controls)
    jobs      the new result list, when it changed
    job       the full job, when one should be opened
"""
from __future__ import annotations

import re
import sqlite3
from typing import Any

from . import jobs as repo
from . import nlp
from . import recommendations
from .textnorm import lower_words, search_tokens

# ------------------------------------------------------------ patterns
STOP_RE = re.compile(
    r"^(?:please\s+)?(?:ok(?:ay)?\s+)?(?:stop(?:\s+(?:talking|speaking|now))?|cancel(?:\s+(?:that|this|it))?"
    r"|quiet|silence|pause|enough|shut up|be quiet|that s enough|thats enough|that is enough)"
    r"(?:\s+please)?$"
)
DISLIKE_RE = re.compile(
    r"^(?:(?:i\s+)?(?:don\s+t|do\s+not)\s+(?:like|want)\s+(?:(?:this|that)\s+job|(?:these|those)\s+jobs|it|them)"
    r"|(?:i\s+)?(?:am\s+)?not interested(?:\s+in\s+(?:(?:this|that)\s+job|(?:these|those)\s+jobs))?"
    r"|(?:i\s+)?not for me|not a good fit|bad fit|poor fit|i dislike (?:this|that) job|this is not a good fit)"
    r"(?:\s+please)?$"
)
GREET_RE = re.compile(r"^(?:hi|hello|hey|hii|hai|namaste|good (?:morning|afternoon|evening))"
                      r"(?:\s+(?:there|assistant|bot|voicehire))?$")
HELP_RE = re.compile(r"\b(?:help|what can you do|how (?:does this|do i use|to use) (?:work|this|it)?|what (?:should|can) i say|commands)\b")
CLEAR_RE = re.compile(r"\b(?:clear|reset|remove|delete)\s+(?:all\s+)?(?:the\s+|my\s+)?(?:filters?|search|everything|all)\b"
                      r"|\bstart (?:over|again)\b"
                      r"|\b(?:show|list|display|give)\s+(?:me\s+)?all\s+(?:the\s+)?(?:jobs|openings|vacancies|positions)\b"
                      r"|^all jobs$")
CLOSE_RE = re.compile(
    r"^(?:please\s+)?(?:close|exit|dismiss|hide|go back|back to (?:the\s+)?(?:list|results|jobs))"
    r"(?:\s+please)?$"
)
HOW_APPLY_RE = re.compile(r"\bhow (?:do|can|to|should) (?:i\s+)?apply\b")
APPLY_RE = re.compile(r"\bapply\b|\bsubmit (?:my\s+)?application\b|\bsend (?:my\s+)?(?:resume|cv|application)\b")
NEXT_RE = re.compile(r"^(?:please\s+)?(?:next|next job|next one)(?:\s+please)?$")
PREV_RE = re.compile(r"^(?:please\s+)?(?:previous|previous job|prev|go back one|one before)(?:\s+please)?$")
READ_LIST_RE = re.compile(r"\b(?:read|list|tell|say|repeat)\b.*\b(?:results?|list|jobs|them|all|matches)\b"
                          r"|\bwhat (?:jobs )?(?:did|have) you (?:find|found)\b|\bwhich jobs\b"
                          r"|\bwhat are (?:the|my) (?:results|options|matches)\b")
SHOW_ALL_RE = re.compile(r"^(?:show|list|find|get|display|search)?\s*(?:me\s+)?(?:some\s+|any\s+|the\s+)?"
                         r"(?:jobs|openings|vacancies|positions|opportunities)(?:\s+(?:please|now))?$")
OPEN_VERB_RE = re.compile(r"\b(?:open|tell me (?:more )?about|more (?:details |info |information )?(?:about|on)"
                          r"|details? (?:of|for|about|on)|describe|explain|select|view|show (?:me )?(?:the )?details"
                          r"|read (?:out )?(?:the )?(?:details|job|description))\b")
MORE_RE = re.compile(r"\b(?:tell me more|more details|more info|go on|continue|read (?:it|this|everything)|read all)\b")
YESNO_RE = re.compile(r"^(?:is|are|does|do|will|can|would|has|have)\s+(?:it|this|that|they|i|the job|this job|that job"
                      r"|this role|the role|this one|the company)\b\s*(.*)$")
FRESHER_Q_RE = re.compile(r"\bcan (?:a\s+)?freshers? apply\b|\bis it (?:for|open to|suitable for) freshers?\b"
                          r"|\bfreshers? (?:eligible|allowed)\b|\bdo i need experience\b")
REFINE_RE = re.compile(r"^(?:only|just|now|also|and|but|what about|how about|same|make it|change|filter|instead|narrow"
                       r"|with|without|in|at|for|show only|show me only|those|them|these|the ones|ones|any|from"
                       r"|near|around|okay|ok|then)\b")
REMOVE_RE = re.compile(r"\b(?:remove|clear|drop|forget|ignore|any)\s+(?:the\s+)?(location|city|salary|pay|package|experience"
                       r"|work mode|mode|job type|type|skills?|company|level|seniority|date|posted|role|keyword|sort)\b")
SEARCHY_RE = re.compile(r"\b(?:jobs|openings|vacancies|find|search|looking for|show me)\b")
JOB_SEARCH_REQUEST_RE = re.compile(
    r"\b(?:jobs?|roles?|positions?|openings?|vacancies|opportunities|internships?|careers?|employment|"
    r"development|developer|engineer|analyst|designer|accountant|recruiter|devops)\b"
)
PROFILE_CONTEXT_RE = re.compile(
    r"\b(?:my\s+(?:resume\s+)?(?:profile|experience|skills?|education|projects?|location|name|email|phone)|"
    r"resume profile|(?:what|how much|how many years of)\s+(?:work\s+)?experience\s+(?:do i have|have i))\b"
)

REMOVE_KEYS = {
    "location": ["location"], "city": ["location"], "salary": ["min_salary", "max_salary"],
    "pay": ["min_salary", "max_salary"], "package": ["min_salary", "max_salary"],
    "experience": ["experience", "experience_max"], "work mode": ["work_mode"], "mode": ["work_mode"],
    "job type": ["job_type"], "type": ["job_type"], "skill": ["skills"], "skills": ["skills"],
    "company": ["company"], "level": ["level"], "seniority": ["level"], "date": ["posted_within"],
    "posted": ["posted_within"], "role": ["role", "exclude_role"], "keyword": ["q"], "sort": ["sort"],
}

SECTIONS = [  # order matters: the first match wins
    ("all", r"\b(?:everything|full details|all (?:the )?details|complete details|full (?:job )?description|entire job"
            r"|whole (?:thing|job|description)|read it all|all about (?:it|this job))\b"),
    ("nice_to_have", r"\b(?:nice to have|good to have|preferred|bonus points|plus points)\b"),
    ("skills", r"\b(?:skills?|tech stack|technolog(?:y|ies)|tools)\b"),
    ("salary", r"\b(?:salary|package|ctc|pay|paying|pays|compensation|stipend|how much)\b"),
    ("education", r"\b(?:education|degree|qualifications?|graduation)\b"),
    ("experience", r"\b(?:experience|how many years|years of)\b"),
    ("openings", r"\b(?:openings|vacanc(?:y|ies)|how many (?:people|positions|seats)|positions available)\b"),
    ("posted", r"\b(?:when (?:was|is) (?:it|this) posted|posted|how old)\b"),
    ("benefits", r"\b(?:benefits?|perks?|insurance|leaves?)\b"),
    ("company", r"\b(?:company|employer|organi[sz]ation|who is hiring|about them)\b"),
    ("responsibilities", r"\b(?:responsibilit(?:y|ies)|roles?|duties|what (?:will|would|do) i (?:do|be doing)|day to day"
                         r"|daily work|work involve|kra)\b"),
    ("requirements", r"\b(?:requirements?|required|eligib(?:le|ility)|criteria|what do (?:i|you) need|prerequisites?"
                     r"|must have|need to have|looking for in)\b"),
    ("location", r"\b(?:where|location|located|city|work mode|remote|hybrid|on site|office)\b"),
    ("description", r"\b(?:description|about (?:the|this) (?:job|role)|summary|overview|jd|j d|what is (?:the|this) (?:job|role)"
                    r"|tell me about it)\b"),
]
SECTIONS = [(name, re.compile(p)) for name, p in SECTIONS]
SECTION_LABEL = {
    "all": "full details", "nice_to_have": "good-to-have skills", "skills": "skills", "salary": "salary",
    "education": "education", "experience": "experience", "openings": "openings", "posted": "posting date",
    "benefits": "benefits", "company": "company", "responsibilities": "roles and responsibilities",
    "requirements": "requirements", "location": "location", "description": "description",
}

PRIMARY_KEYS = ("role", "q", "skills", "company", "category")
EXCLUSION_KEYS = (
    "exclude_role", "exclude_category", "exclude_location", "exclude_work_mode",
    "exclude_job_type", "exclude_level", "exclude_skills", "exclude_salary_ranges",
)
ORDINAL_WORDS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"]

MODE_WORD = {"Remote": "remote", "Hybrid": "hybrid", "On-site": "on-site"}
LEVEL_WORD = {"Internship": "intern", "Entry": "entry-level", "Mid": "mid-level", "Senior": "senior", "Lead": "lead"}

SUGGESTIONS = {
    "search": ["Open the first job", "Only remote ones", "Sort by highest salary", "Read the list"],
    "job": ["What are the responsibilities?", "What are the requirements?", "Which skills are needed?", "Apply for this job"],
    "start": ["Data analyst jobs in Hyderabad", "Remote React developer jobs", "Python jobs above 10 lakhs", "Internships for freshers"],
}


# ------------------------------------------------------------ speech helpers
def _n(x: float) -> str:
    return f"{x:g}"


def _join(items: list[str], word: str = "and") -> str:
    items = [i for i in items if i]
    if len(items) <= 1:
        return items[0] if items else ""
    return ", ".join(items[:-1]) + f" {word} " + items[-1]


def _article(word: str) -> str:
    return "an" if word[:1].lower() in "aeiou" else "a"


def exp_speech(lo: float, hi: float) -> str:
    if lo == 0 and hi <= 1:
        return "freshers with up to 1 year of experience"
    if lo == 0:
        return f"freshers or people with up to {_n(hi)} years of experience"
    return f"{_n(lo)} to {_n(hi)} years of experience"


def salary_speech(job: dict) -> str:
    lo, hi = job["salary_min"], job["salary_max"]
    if job["job_type"] == "Internship":
        return f"a stipend of about {repo.monthly_k(lo)} to {repo.monthly_k(hi)} thousand rupees a month"
    return f"{_n(lo)} to {_n(hi)} lakhs per annum"


def posted_speech(days: int) -> str:
    return "today" if days == 0 else "yesterday" if days == 1 else f"{days} days ago"


def describe(f: dict, count: int) -> str:
    """'remote data analyst jobs in Hyderabad, for 2 years of experience, paying at least 6 lakhs'."""
    adj: list[str] = []
    if f.get("work_mode"):
        adj.append(MODE_WORD[f["work_mode"]])
    jt = f.get("job_type")
    if jt and jt != "Internship":
        adj.append(jt.lower())
    if f.get("level") and f["level"] != "Internship":
        adj.append(LEVEL_WORD[f["level"]])
    core = f.get("role") or f.get("q") or f.get("category") or ""
    skills = f.get("skills") or []
    skills_in_head = bool(skills) and len(skills) <= 2
    if skills_in_head:
        core = f"{_join(skills)} {core}".strip()
    noun = ("internship" if jt == "Internship" else "job") + ("" if count == 1 else "s")
    head = " ".join(x for x in [*adj, core, noun] if x)

    near: list[str] = []
    if skills and not skills_in_head:
        near.append("requiring " + _join(skills))
    if f.get("company"):
        near.append("at " + f["company"])
    if f.get("location"):
        near.append("in " + _join(f["location"], "or"))
    if f.get("exclude_role"):
        near.append("excluding " + _join(f["exclude_role"]) + " roles")
    for key, label in (
        ("exclude_category", "categories"), ("exclude_location", "locations"),
        ("exclude_work_mode", "work modes"), ("exclude_job_type", "job types"),
        ("exclude_level", "levels"), ("exclude_skills", "skills"),
    ):
        if f.get(key):
            near.append("excluding " + _join(f[key]) + " " + label)
    extra: list[str] = []
    if "experience" in f:
        lo, hi = f["experience"], f.get("experience_max")
        if hi is not None and hi != lo:
            extra.append(f"for {_n(lo)} to {_n(hi)} years of experience")
        elif lo == 0:
            extra.append("for freshers")
        else:
            extra.append(f"for {_n(lo)} year{'' if lo == 1 else 's'} of experience")
    a, b = f.get("min_salary"), f.get("max_salary")
    if a is not None and b is not None:
        extra.append(f"paying {_n(a)} to {_n(b)} lakhs")
    elif a is not None:
        extra.append(f"paying at least {_n(a)} lakhs")
    elif b is not None:
        extra.append(f"paying up to {_n(b)} lakhs")
    for salary_range in f.get("exclude_salary_ranges", []):
        extra.append(
            f"excluding salaries from {_n(salary_range['min'])} to {_n(salary_range['max'])} lakhs"
        )
    pw = f.get("posted_within")
    if pw:
        extra.append({1: "posted today", 7: "posted this week", 30: "posted this month"}.get(pw, f"posted in the last {pw} days"))
    if f.get("sort") == "salary_desc":
        extra.append("sorted by highest salary")
    elif f.get("sort") == "latest":
        extra.append("newest first")
    elif f.get("sort") == "salary_asc":
        extra.append("sorted by lowest salary")
    return head + ("" if not near else " " + " ".join(near)) + "".join(", " + e for e in extra)


def overview_speech(job: dict) -> str:
    mode = MODE_WORD[job["work_mode"]]
    kind = "internship" if job["job_type"] == "Internship" else f"{job['job_type'].lower()} role"
    openings = "There is 1 opening" if job["openings"] == 1 else f"There are {job['openings']} openings"
    return (
        f"{job['title']} at {job['company']}. It's {_article(mode)} {mode} {kind} in {job['location']}, "
        f"for {exp_speech(job['exp_min'], job['exp_max'])}, offering {salary_speech(job)}. "
        f"{openings}, posted {posted_speech(job['days_ago'])}. {job['description']}"
    )


def _numbered(items: list[str]) -> str:
    return " ".join(f"{i}. {item.rstrip('.')}." for i, item in enumerate(items, start=1))


def section_speech(job: dict, section: str) -> str:
    t, c = job["title"], job["company"]
    if section == "responsibilities":
        return f"Here are the roles and responsibilities for {t} at {c}. {_numbered(job['responsibilities'])}"
    if section == "requirements":
        return f"The requirements are: {_numbered(job['requirements'])}"
    if section == "skills":
        return f"The key skills for this role are {_join(job['skills'])}."
    if section == "nice_to_have":
        return f"Good to have: {_join([s.rstrip('.') for s in job['nice_to_have']])}."
    if section == "salary":
        return f"This role offers {salary_speech(job)}."
    if section == "education":
        return f"Education: {job['education']}."
    if section == "experience":
        return f"It is open to {exp_speech(job['exp_min'], job['exp_max'])}."
    if section == "benefits":
        return f"Benefits include: {_join([b.rstrip('.') for b in job['benefits']])}."
    if section == "openings":
        n = job["openings"]
        return f"There {'is 1 opening' if n == 1 else f'are {n} openings'}, posted {posted_speech(job['days_ago'])}."
    if section == "posted":
        return f"This job was posted {posted_speech(job['days_ago'])}."
    if section == "location":
        return (f"It's {_article(MODE_WORD[job['work_mode']])} {MODE_WORD[job['work_mode']]} "
                f"{job['job_type'].lower()} role based in {job['location']}.")
    if section == "company":
        ci = job["company_info"]
        return (f"{ci['name']} is in {lower_words(ci['industry'])}, with {ci['size']} employees, headquartered in "
                f"{ci['headquarters']}. {ci['about']}")
    return job["description"]


# ------------------------------------------------------------ responses
def _resp(intent: str, reply: str | None = None, *, segments: list[dict] | None = None, **extra: Any) -> dict:
    if segments is None:
        segments = [{"section": extra.get("section"), "text": reply or ""}]
    if reply is None:
        reply = " ".join(s["text"] for s in segments)
    out = {
        "intent": intent, "reply": reply, "segments": segments, "filters": None, "jobs": None, "total": None,
        "job": None, "section": None, "detected": [], "relaxed": [], "expect_reply": False, "suggestions": [],
    }
    out.update(extra)
    return out


def _help(name: str) -> dict:
    text = (f"I can search jobs by voice, {name}. Try saying: show me remote React developer jobs, "
            "or data analyst jobs in Hyderabad with 2 years of experience, or Python jobs paying above 10 lakhs. "
            "Then say open the first job, ask what the requirements are, or say apply.")
    return _resp("help", text, expect_reply=True, suggestions=SUGGESTIONS["start"])


def _app_request_fallback() -> dict:
    return _resp(
        "fallback",
        "That sounds like an app request, not a job search, so I won't treat it as a job title. "
        "I can help find and filter jobs, explain job details, and apply. For applications, your resume "
        "profile, or saved resumes, ask for that page or use its voice actions.",
        expect_reply=True,
        suggestions=SUGGESTIONS["start"],
    )


def _search(conn: sqlite3.Connection, user: dict, f: dict, *, detected: list[str] | None = None,
            refined: bool = False, cleared: bool = False, open_index: int | None = None,
            exclude_ids: list[int] | None = None) -> dict:
    f = repo.clean_filters(f)
    total, found = repo.search_jobs(conn, f, user["id"], exclude_ids=exclude_ids)
    base = dict(filters=f, jobs=found, total=total, detected=detected or [], relaxed=[], expect_reply=True)
    if cleared:
        text = f"Cleared all filters. There are {total} open jobs right now. Tell me a role, skill or city to narrow it down."
        return _resp("search", text, suggestions=SUGGESTIONS["start"], **base)
    if total == 0:
        text = (f"Sorry, I couldn't find any {describe(f, 2)}. Try a different role, skill or city, "
                "or say clear filters.")
        return _resp("search", text, suggestions=SUGGESTIONS["start"], **base)

    lead = "Updated. " if refined else ""

    target = None
    if open_index is not None and found:
        idx = len(found) - 1 if open_index == -1 else open_index - 1
        if 0 <= idx < len(found):
            target = found[idx]["id"]
    if total == 1:
        target = found[0]["id"]

    if target:
        job = repo.get_job(conn, target, user["id"])
        if total == 1:
            intro = f"{lead}I found exactly one {describe(f, 1)}."
        else:
            position = next(i for i, j in enumerate(found, start=1) if j["id"] == target)
            intro = f"{lead}I found {total} {describe(f, total)}. Opening job {position}."
        segments = [
            {"section": None, "text": intro},
            {"section": "overview", "text": overview_speech(job)},
            {"section": None, "text": "Would you like to hear the responsibilities, the requirements, or the skills?"},
        ]
        return _resp("search", segments=segments, job=job, section="overview",
                     suggestions=SUGGESTIONS["job"], **base)

    names = _join([f"{j['title']} at {j['company']}" for j in found[:3]])
    more = "The top matches are" if total > 3 else ("They are" if total > 1 else "It is")
    text = (f"{lead}I found {total} {describe(f, total)}. {more} {names}. "
            "Say open the first one to hear the full details.")
    return _resp("search", text, suggestions=SUGGESTIONS["search"], **base)


def _open(conn: sqlite3.Connection, user: dict, job_id: int, result_ids: list[int], prefix: str = "") -> dict:
    job = repo.get_job(conn, job_id, user["id"])
    if not job:
        return _resp("error", "Sorry, that job is no longer available.", expect_reply=True)
    pos = f"Job {result_ids.index(job_id) + 1}. " if job_id in result_ids else ""
    segments = [
        {"section": "overview", "text": f"{prefix}{pos}{overview_speech(job)}"},
        {"section": None, "text": "Would you like to hear the responsibilities, the requirements, or the skills?"},
    ]
    return _resp("open_job", segments=segments, job=job, section="overview", expect_reply=True,
                 suggestions=SUGGESTIONS["job"])


def _section(conn: sqlite3.Connection, user: dict, job_id: int, section: str) -> dict:
    job = repo.get_job(conn, job_id, user["id"])
    if not job:
        return _resp("error", "Sorry, that job is no longer available.", expect_reply=True)
    if section == "all":
        segments = [
            {"section": "overview", "text": overview_speech(job)},
            {"section": "responsibilities", "text": section_speech(job, "responsibilities")},
            {"section": "requirements", "text": section_speech(job, "requirements")},
            {"section": "skills", "text": section_speech(job, "skills")},
            {"section": "benefits", "text": section_speech(job, "benefits")},
            {"section": None, "text": "That's everything. Say apply if you'd like to apply for this job."},
        ]
        return _resp("job_section", segments=segments, job=job, section="overview", expect_reply=True,
                     suggestions=["Apply for this job", "Next job", "Tell me about the company"])
    ui_section = {"salary": "overview", "experience": "overview", "openings": "overview", "posted": "overview",
                  "location": "overview"}.get(section, section)
    segments = [
        {"section": ui_section, "text": section_speech(job, section)},
        {"section": None, "text": "Anything else about this job?"},
    ]
    return _resp("job_section", segments=segments, job=job, section=ui_section, expect_reply=True,
                 suggestions=SUGGESTIONS["job"])


def _yes_no(conn: sqlite3.Connection, user: dict, job_id: int, remainder: str) -> dict | None:
    job = repo.get_job(conn, job_id, user["id"])
    if not job:
        return None
    f = nlp.parse(remainder, prepared=True).filters
    answers: list[str] = []
    if "work_mode" in f:
        mode = MODE_WORD[job["work_mode"]]
        answers.append(f"Yes, it's {_article(mode)} {mode} role." if job["work_mode"] == f["work_mode"]
                       else f"No, it's {_article(mode)} {mode} role based in {job['location']}.")
    if "job_type" in f:
        answers.append(f"Yes, it's {job['job_type'].lower()}." if job["job_type"] == f["job_type"]
                       else f"No, it's a {job['job_type'].lower()} position.")
    if "location" in f:
        answers.append(f"Yes, it's based in {job['location']}." if job["location"] in f["location"]
                       else f"No, it's based in {job['location']}.")
    if "skills" in f:
        have = [s for s in f["skills"] if s.lower() in {k.lower() for k in job["skills"]}]
        missing = [s for s in f["skills"] if s not in have]
        if have and not missing:
            answers.append(f"Yes, {_join(have)} {'is' if len(have) == 1 else 'are'} part of the required skills.")
        elif have:
            answers.append(f"{_join(have)} {'is' if len(have) == 1 else 'are'} listed, but {_join(missing)} isn't.")
        else:
            answers.append(f"No, {_join(missing)} isn't listed. The key skills are {_join(job['skills'])}.")
    if "experience" in f:
        x = f["experience"]
        fits = job["exp_min"] <= x <= job["exp_max"] or (x > job["exp_max"] and job["level"] in ("Senior", "Lead"))
        answers.append(f"{'Yes' if fits else 'Not quite'}, it asks for {exp_speech(job['exp_min'], job['exp_max'])}.")
    if "min_salary" in f:
        ok = job["salary_max"] >= f["min_salary"]
        answers.append(f"{'Yes' if ok else 'No'}, it offers {salary_speech(job)}.")
    if "level" in f:
        answers.append(f"{'Yes' if job['level'] == f['level'] else 'No'}, it's a {job['level'].lower()} level role.")
    if not answers:
        return None
    return _resp("job_question", " ".join(answers) + " Anything else?", job=job, section="overview",
                 expect_reply=True, suggestions=SUGGESTIONS["job"])


def _apply(conn: sqlite3.Connection, user: dict, job_id: int) -> dict:
    job = repo.get_job(conn, job_id, user["id"])
    if not job:
        return _resp("error", "Sorry, that job is no longer available.", expect_reply=True)
    created = repo.apply(conn, user["id"], job_id)
    job["applied"] = True
    text = (f"Done! I've submitted your application for {job['title']} at {job['company']}. Good luck!"
            if created else f"You've already applied for {job['title']} at {job['company']}.")
    return _resp("apply", text, job=job, section="overview", expect_reply=False,
                 suggestions=["Next job", "Read the list", "Show my applications"])


def _read_list(conn: sqlite3.Connection, user: dict, result_ids: list[int]) -> dict:
    top = repo.jobs_by_ids(conn, result_ids[:5], user["id"])
    lines = [f"Number {i}: {j['title']} at {j['company']}, {j['location']}, {salary_speech(j)}."
             for i, j in enumerate(top, start=1)]
    if len(result_ids) > len(top):
        intro = f"Here are the top {len(top)} of {len(result_ids)} jobs."
    else:
        intro = {1: "Here is the job.", 2: "Here are both jobs."}.get(len(top), f"Here are all {len(top)} jobs.")
    text = f"{intro} {' '.join(lines)} Say open and the number to hear more."
    return _resp("read_list", text, expect_reply=True, suggestions=SUGGESTIONS["search"])


def _merge(current: dict, parsed: dict, norm: str) -> tuple[dict, bool]:
    """Refine the current search ("only remote ones") or start a new one ("python jobs")."""
    if current and (
        not any(k in parsed for k in PRIMARY_KEYS) or REFINE_RE.search(norm)
        or any(k in parsed for k in EXCLUSION_KEYS)
    ):
        out = dict(current)
        if parsed.get("exclude_role"):
            aliases = repo.ROLE_EXCLUSION_ALIASES
            excluded_words = {
                alias
                for role in parsed["exclude_role"]
                for token in search_tokens(role)
                for alias in aliases.get(token, (token,))
            }
            if set(search_tokens(out.get("role"))) & excluded_words:
                out.pop("role", None)
        for positive, negative in (
            ("category", "exclude_category"), ("location", "exclude_location"),
            ("work_mode", "exclude_work_mode"), ("job_type", "exclude_job_type"),
            ("level", "exclude_level"), ("skills", "exclude_skills"),
        ):
            excluded = parsed.get(negative, [])
            if positive == "skills":
                if set(out.get(positive, [])) & set(excluded):
                    out[positive] = [value for value in out[positive] if value not in excluded]
                    if not out[positive]:
                        out.pop(positive, None)
            elif out.get(positive) in excluded:
                out.pop(positive, None)
        if "experience" in parsed:
            out.pop("experience_max", None)
        if "min_salary" in parsed or "max_salary" in parsed:
            out.pop("min_salary", None)
            out.pop("max_salary", None)
        out.update(parsed)
        for key in EXCLUSION_KEYS:
            if parsed.get(key):
                out[key] = list(dict.fromkeys([*current.get(key, []), *parsed[key]]))
        return out, True
    return dict(parsed), False


def _detect_section(norm: str) -> str | None:
    for name, pattern in SECTIONS:
        if pattern.search(norm):
            return name
    return None


# ------------------------------------------------------------ entry point
def handle(conn: sqlite3.Connection, user: dict, text: str, filters: dict | None,
           result_ids: list[int] | None, current_job_id: int | None, voice: bool = False,
           history: list[dict[str, str]] | None = None) -> dict:
    norm = nlp.prepare(text)
    heard = text.strip()
    current_filters = repo.clean_filters(filters)
    result_ids = [int(i) for i in (result_ids or [])][:200]
    current = current_job_id if repo.job_exists(conn, current_job_id) else None
    name = (user.get("name") or "there").split()[0]

    out = _route(conn, user, norm, current_filters, result_ids, current, name, voice, history or [])
    out["heard"] = heard
    return out


def _route(conn, user, norm, current_filters, result_ids, current, name, voice=False, history=None) -> dict:
    if not norm:
        return _help(name)
    if STOP_RE.search(norm):
        return _resp("stop", "Okay.")
    if GREET_RE.match(norm):
        return _resp("greeting", f"Hi {name}! Tell me what kind of job you're looking for. "
                                 "For example, say remote data analyst jobs in Hyderabad.",
                     expect_reply=True, suggestions=SUGGESTIONS["start"])
    affirmative = re.fullmatch(r"(?:yes|yeah|yep|sure|okay|ok)(?: please)?", norm)
    if affirmative and current:
        previous = next(
            (turn.get("text", "").lower() for turn in reversed(history or [])
             if turn.get("role") == "assistant"),
            "",
        )
        if "would you like to hear" in previous and all(
            section in previous for section in ("responsibilities", "requirements", "skills")
        ):
            return _section(conn, user, current, "all")

    parsed = nlp.parse(norm, prepared=True)
    pf = parsed.filters
    ordinal = nlp.find_ordinal(norm)

    if CLEAR_RE.search(norm) and not pf:
        return _search(conn, user, {}, cleared=True)
    if HELP_RE.search(norm) and not pf:
        return _help(name)
    if DISLIKE_RE.fullmatch(norm):
        if not current:
            return _resp(
                "feedback",
                "I can use that feedback. Open a job and say you don't like it, or tell me the role or category you want to avoid.",
                expect_reply=True,
                suggestions=["Open the first job", "Avoid software development jobs"],
            )
        recommendations.save_feedback(conn, user["id"], current, -1)
        result = _search(
            conn, user, current_filters, detected=["feedback"], refined=True, exclude_ids=[current]
        )
        prefix = "Understood. I'll avoid this job and rank similar jobs lower. "
        result["reply"] = prefix + result["reply"]
        result["segments"] = [{"section": None, "text": prefix}, *result["segments"]]
        return result

    m = REMOVE_RE.search(norm)
    if m and current_filters:
        drop = [k for k in REMOVE_KEYS[m.group(1)] if k not in pf]
        if drop and any(k in current_filters for k in drop):
            new = {k: v for k, v in current_filters.items() if k not in drop}
            new.update(pf)
            return _search(conn, user, new, detected=list(pf), refined=True)

    if CLOSE_RE.search(norm) and not pf:
        return _resp("close", "Closed the job details. Tell me if you'd like to open another job.",
                     expect_reply=False, suggestions=SUGGESTIONS["search"])

    # which job does the user mean?
    target, target_problem = None, None
    if ordinal is not None:
        if not result_ids:
            target_problem = "There's no result list yet. Tell me what kind of job you're looking for first."
        else:
            idx = len(result_ids) - 1 if ordinal == -1 else ordinal - 1
            if 0 <= idx < len(result_ids):
                target = result_ids[idx]
            else:
                target_problem = f"There {'is only 1 job' if len(result_ids) == 1 else f'are only {len(result_ids)} jobs'} in the list."
    job_ctx = target or current

    if HOW_APPLY_RE.search(norm):
        return _resp("help", "Open a job and just say apply for this job. I'll submit your application right away.",
                     expect_reply=True, suggestions=["Apply for this job"])
    if APPLY_RE.search(norm):
        jid = job_ctx or (result_ids[0] if len(result_ids) == 1 else None)
        if target_problem:
            return _resp("apply", target_problem, expect_reply=True)
        if not jid:
            return _resp("apply", "Which job should I apply to? Open a job first, or say apply to the first job.",
                         expect_reply=True, suggestions=["Apply to the first job"])
        if voice:
            job = repo.get_job(conn, jid, user["id"])
            if not job:
                return _resp("resume_offer", "Sorry, that job is no longer available.", expect_reply=False)
            return _resp(
                "resume_offer",
                f"Would you like me to create a resume tailored to {job['title']} at {job['company']} before submitting your application? Say yes or no.",
                job=job, section="overview", expect_reply=True,
                suggestions=["Yes, create my resume", "No, apply without a new resume"],
            )
        return _apply(conn, user, jid)

    if job_ctx and FRESHER_Q_RE.search(norm):
        job = repo.get_job(conn, job_ctx, user["id"])
        ok = job["exp_min"] == 0
        return _resp("job_question", f"{'Yes' if ok else 'No'}, it is open to {exp_speech(job['exp_min'], job['exp_max'])}. "
                                     "Anything else?", job=job, section="overview", expect_reply=True,
                     suggestions=SUGGESTIONS["job"])

    yes = YESNO_RE.match(norm)
    if yes and job_ctx and not SEARCHY_RE.search(norm):
        answer = _yes_no(conn, user, job_ctx, yes.group(1))
        if answer:
            return answer

    section = _detect_section(norm)
    if PROFILE_CONTEXT_RE.search(norm) and not JOB_SEARCH_REQUEST_RE.search(norm):
        return _app_request_fallback()
    if section and not pf and not SEARCHY_RE.search(norm):
        if target_problem:
            return _resp("job_section", target_problem, expect_reply=True)
        if job_ctx:
            return _section(conn, user, job_ctx, section)
        hint = ("Which job? Say open the first job, then ask about its " + SECTION_LABEL[section] + ".") if result_ids \
            else "Let's find a job first. Tell me a role, skill or city."
        return _resp("job_section", hint, expect_reply=True,
                     suggestions=SUGGESTIONS["search" if result_ids else "start"])

    if not pf and result_ids:
        if NEXT_RE.search(norm) or PREV_RE.search(norm):
            step = 1 if NEXT_RE.search(norm) else -1
            idx = result_ids.index(current) + step if current in result_ids else 0
            if idx >= len(result_ids):
                return _resp("navigate", "That was the last job in the list.", expect_reply=True)
            if idx < 0:
                return _resp("navigate", "That's the first job in the list.", expect_reply=True)
            return _open(conn, user, result_ids[idx], result_ids)

    if ordinal is not None and not pf:
        if target_problem:
            return _resp("open_job", target_problem, expect_reply=True)
        return _open(conn, user, target, result_ids)

    if pf:
        if OPEN_VERB_RE.search(norm) and result_ids and ordinal is None:
            _, inside = repo.search_jobs(conn, {**pf, "ids": result_ids}, user["id"])
            if inside:
                order = {jid: i for i, jid in enumerate(result_ids)}
                best = min(inside, key=lambda j: order.get(j["id"], 999))
                return _open(conn, user, best["id"], result_ids)
        merged, refined = _merge(current_filters, pf, norm)
        return _search(conn, user, merged, detected=list(pf), refined=refined, open_index=ordinal)

    if job_ctx and (MORE_RE.search(norm) or OPEN_VERB_RE.search(norm)):
        return _section(conn, user, job_ctx, "all") if MORE_RE.search(norm) else _open(conn, user, job_ctx, result_ids)
    if READ_LIST_RE.search(norm) and result_ids:
        return _read_list(conn, user, result_ids)
    if SHOW_ALL_RE.match(norm):
        return _search(conn, user, {}, cleared=True)
    if parsed.ignored:
        words = " ".join(parsed.ignored[:3])
        if JOB_SEARCH_REQUEST_RE.search(norm):
            return _resp("no_match", f"Sorry, I don't have any jobs matching {words} right now. "
                                     "Try roles like data analyst, React developer or DevOps engineer.",
                         expect_reply=True, suggestions=SUGGESTIONS["start"])
        return _app_request_fallback()
    return _resp("fallback", "Sorry, I didn't catch a job filter there. You can say something like "
                             "show me remote React developer jobs, or data analyst jobs in Hyderabad.",
                 expect_reply=True, suggestions=SUGGESTIONS["start"])
