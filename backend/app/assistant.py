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

from . import ai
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
HELP_RE = re.compile(r"\b(?:help|what (?:else )?can you do|how (?:does this|do i use|to use) (?:work|this|it)?"
                     r"|what (?:should|can) i (?:say|ask)|what are my options here|commands|what do i do now)\b")
CLEAR_RE = re.compile(r"\b(?:clear|reset|remove|delete)\s+(?:all\s+)?(?:the\s+|my\s+)?(?:filters?|search|everything|all)\b"
                      r"|\bstart (?:over|again)\b"
                      r"|\b(?:show|list|display|give)\s+(?:me\s+)?all\s+(?:the\s+)?(?:jobs|openings|vacancies|positions)\b"
                      r"|^all jobs$")
CLOSE_RE = re.compile(
    r"^(?:please\s+)?(?:(?:close|exit|dismiss|hide)(?:\s+(?:this|it|that|the job|this job|job|details|the details"
    r"|job details|the job details))?|go back|back to (?:the\s+)?(?:list|results|jobs))"
    r"(?:\s+please)?$"
)
HOW_APPLY_RE = re.compile(r"\b(?:how|where) (?:do|can|to|should) (?:i\s+)?apply\b|\bhow (?:does|do) (?:applying|application) work\b")
APPLY_RE = re.compile(r"\bapply\b|\bsubmit (?:my\s+)?application\b|\bsend (?:my\s+)?(?:resume|cv|application)\b"
                      r"|^(?:please\s+)?submit(?:\s+(?:it|this|now))?(?:\s+please)?$")
NOT_APPLY_RE = re.compile(r"\b(?:don t|dont|do not|never|not|won t|wont)\s+(?:want\s+to\s+|wanna\s+)?apply\b"
                          r"|\bwithout applying\b|\bnot (?:yet|now)\b.*\bapply\b")
APPLIED_Q_RE = re.compile(r"\b(?:have|did) i (?:already\s+)?(?:apply|applied)\b|\bam i already applied\b"
                          r"|\bis (?:it|this|this job) already applied\b|\balready applied (?:to|for) (?:it|this)\b")
NEXT_RE = re.compile(r"^(?:please\s+)?(?:go\s+to\s+|show\s+(?:me\s+)?|open\s+|read\s+)?(?:the\s+)?next"
                     r"(?:\s+(?:job|one|result|position|opening))?(?:\s+please)?$"
                     r"|^(?:please\s+)?(?:skip|skip (?:this|it|this one|this job)|move on|show me another(?: one| job)?"
                     r"|another one|another job)(?:\s+please)?$")
PREV_RE = re.compile(r"^(?:please\s+)?(?:go\s+)?(?:back\s+)?(?:to\s+)?(?:the\s+)?(?:previous|prev)"
                     r"(?:\s+(?:job|one|result|position|opening))?(?:\s+please)?$"
                     r"|^(?:go back one|one before|the one before)(?:\s+please)?$")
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
REMOVE_RE = re.compile(r"\b(?:remove|clear|drop|forget|ignore|any|delete|reset)\s+(?:the\s+|my\s+)?(location|city|salary|pay"
                       r"|package|experience|work mode|mode|job type|type|skills?|company|level|seniority|date|posted|role"
                       r"|category|keyword|sort|exclusions?|responsibilit(?:y|ies)|duties|duty)\b")
REMOVE_VALUE_RE = re.compile(r"^(?:please\s+)?(?:remove|drop|delete|take off|take out|get rid of|forget|clear|undo)\s+(?:the\s+)?")
SEARCHY_RE = re.compile(r"\b(?:jobs|openings|vacancies|find|search|looking for|show me)\b")
JOB_SEARCH_REQUEST_RE = re.compile(
    r"\b(?:jobs?|roles?|positions?|openings?|vacancies|opportunities|internships?|careers?|employment|"
    r"development|developer|engineer|analyst|designer|accountant|recruiter|devops)\b"
)
PROFILE_CONTEXT_RE = re.compile(
    r"\b(?:my\s+(?:resume\s+)?(?:profile|experience|skills?|education|projects?|location|name|email|phone)|"
    r"resume profile|(?:what|how much|how many years of)\s+(?:work\s+)?experience\s+(?:do i have|have i))\b"
)
APP_WORDS_RE = re.compile(r"\b(?:profile|resume|resumes|cv|applications?|applied|account|password|settings?|sign (?:in|out)"
                          r"|log (?:in|out)|login|logout|notifications?|page|tab|screen)\b")

# ---- conversation (small talk, confirmations, repeat) -- matched on the whole utterance
_POLITE = r"(?:\s+(?:please|thanks|thank you|assistant|voicehire))?"
THANKS_RE = re.compile(r"^(?:ok(?:ay)?\s+|great\s+|cool\s+)?(?:thanks?|thank you|thank u|thanku|thx|many thanks)"
                       r"(?:\s+(?:so much|a lot|very much|a ton))?" + _POLITE + "$")
BYE_RE = re.compile(r"^(?:ok(?:ay)?\s+)?(?:bye|bye bye|goodbye|good bye|see you|see you later|see ya|good night"
                    r"|talk to you later|catch you later)(?:\s+(?:for now|then|thanks|thank you))?$")
IDENTITY_RE = re.compile(r"^(?:who are you|what are you|what s your name|what is your name|whats your name"
                         r"|who am i (?:talking|speaking) (?:to|with)|are you (?:a )?(?:bot|robot|human|real person|real|ai)"
                         r"|introduce yourself)$")
HOW_ARE_YOU_RE = re.compile(r"^(?:hi |hello |hey )?(?:how are you(?: doing)?(?: today)?|how s it going|how is it going"
                            r"|what s up|whats up|how do you do)$")
AFFIRM_RE = re.compile(r"^(?:yes|yeah|yea|yep|yup|ya|yah|sure|of course|absolutely|definitely|please do|go ahead"
                       r"|do it|why not|yes please|sure thing|okay|ok|alright|all right)"
                       r"(?:\s+(?:please|sure|go ahead|do it|thanks|thank you))*$")
NEGATE_RE = re.compile(r"^(?:no|nope|nah|no thanks|no thank you|not now|not really|not yet|maybe later|later"
                       r"|nothing|nothing else|that s it|thats it|that s all|thats all|that is all|i m done|i am done"
                       r"|i m good|i am good|all good)(?:\s+(?:please|thanks|thank you|for now))*$")
ACK_RE = re.compile(r"^(?:got it|i see|cool|great|nice|good|fine|perfect|awesome|understood|noted|sounds good"
                    r"|that s great|thats great|hmm+|mm+|uh huh|right|interesting|wow)(?:\s+(?:thanks|thank you))?$")
NEVERMIND_RE = re.compile(r"^(?:never ?mind|nevermind|forget (?:it|that|about it)|ignore (?:it|that)|no worries|leave it"
                          r"|skip it|scratch that)(?:\s+please)?$")
WAIT_RE = re.compile(r"^(?:wait|hold on|hang on|one (?:sec|second|minute|moment)|just a (?:sec|second|minute|moment)"
                     r"|give me a (?:sec|second|minute|moment)|let me think)(?:\s+(?:please|a (?:sec|second|minute|moment)))?$")
REPEAT_RE = re.compile(r"^(?:(?:can|could|would) you\s+)?(?:please\s+)?(?:repeat(?: that| it| again| what you said)?"
                       r"|say (?:that|it) again|come again|pardon(?: me)?|sorry what|what did you (?:just )?say"
                       r"|what was that|i didn t (?:get|understand|catch|hear)(?: that| it| you)?"
                       r"|i did not (?:get|understand|catch|hear)(?: that| it| you)?|one more time|again)(?:\s+please)?$")

# ---- result-list questions
COUNT_RE = re.compile(r"\bhow many (?:jobs|results|matches|options|positions)\b|\bhow many (?:did you find|are there)\b"
                      r"|\b(?:number|count) of (?:jobs|results|matches)\b")
MORE_LIST_RE = re.compile(r"^(?:please\s+)?(?:show|read|tell|give|list)?\s*(?:me\s+)?(?:some\s+)?(?:more|next page"
                          r"|next (?:few|five|5|set|batch)|the rest|remaining|other (?:jobs|ones|options)|any more"
                          r"|anything else|what else)(?:\s+(?:jobs|results|ones|options|matches|please|of them))*$")
SHOW_AVAILABLE_RE = re.compile(r"^(?:what|which) (?:jobs|openings|vacancies|positions|opportunities|roles) (?:are|do you have"
                               r"|are there|have you got|do we have)(?:\s+(?:available|open|right now|now|today|currently))*$"
                               r"|^what (?:do you have|is available|s available|have you got)$")
BARE_CLEAR_RE = re.compile(r"^(?:please\s+)?(?:clear|reset|clear it|reset it|clear all|reset all)(?:\s+please)?$")
COMPARE_RE = re.compile(r"\bcompare\b|\bdifference between\b|\bversus\b|\bvs\b"
                        r"|\b(?:which|what) (?:one|job|of (?:them|these|those)) is better\b")
HIGHEST_PAY_RE = re.compile(r"\bwhich (?:one|job|of (?:them|these|those))?\s*(?:pays|offers|gives|has) (?:the )?"
                            r"(?:most|more|highest|best|max(?:imum)?|top)\b"
                            r"|\bwhich (?:one|job) (?:has|is) (?:the )?(?:highest|best|top) (?:salary|pay|package|paying)\b"
                            r"|\bhighest paying (?:one|job) (?:in|on|from) (?:the|this|my) (?:list|results)\b")
LEAST_EXP_RE = re.compile(r"\bwhich (?:one|job|of (?:them|these|those))?\s*(?:needs|requires|asks for|wants) "
                          r"(?:the )?(?:least|less|lowest|minimum|fewest) (?:experience|years)\b")
RECOMMEND_RE = re.compile(
    r"\b(?:recommend|suggest)\b|\b(?:recommendations?|suggestions?)\b(?!.*\bprofile\b.*\b(?:update|change|edit)\b)"
    r"|\b(?:jobs?|roles?|openings?|positions?)\s+(?:that\s+)?(?:match(?:es|ing)?|suit(?:s|ing|able for)?|fit(?:s|ting)?"
    r"|for)\s+(?:my|me)\b|\bbest (?:jobs?|matches|options?|one|fit|job) for me\b"
    r"|\bwhich (?:job|one) (?:should i|suits me|is best|is right)\b|\bwhat (?:job|jobs|roles?) (?:should i|suit me)\b"
    r"|\bjobs? for me\b|\bmatch(?:es|ing)? my (?:profile|skills?|resume)\b"
)
ELIGIBLE_RE = re.compile(
    r"\bam i (?:eligible|qualified|a (?:good |right )?(?:fit|match))\b|\bdo i (?:qualify|fit|match)\b|\bshould i apply\b"
    r"|\bis (?:it|this|this job|this role) (?:a )?(?:good |right )?(?:fit|match|suitable|right) for me\b"
    r"|\bdoes (?:it|this|this job) (?:suit|match|fit) me\b|\bhow (?:well )?do i match\b|\bmy chances\b"
    r"|\bdo i have (?:the )?(?:required |needed |right )?skills\b"
)
LIKE_RE = re.compile(
    r"^(?:i\s+)?(?:really\s+)?(?:(?:like|love)\s+(?:this|that|it)(?:\s+(?:job|one|role))?"
    r"|(?:this|that|it)\s+(?:is|looks|seems|sounds)\s+(?:like\s+)?(?:a\s+)?(?:really\s+)?(?:good|great|perfect|nice)"
    r"(?:\s+(?:fit|match|job|one|role))?"
    r"|(?:a\s+)?(?:good|great|perfect) (?:fit|match)|(?:i\s+am\s+|i\s+m\s+|am\s+)?(?:very\s+)?interested(?:\s+in\s+(?:this|it|this job|that job))?"
    r"|(?:save|bookmark|shortlist|favou?rite|keep)\s+(?:this|it|this job|that job|this one)"
    r"|mark (?:it|this)(?: job)? as (?:a )?good fit)(?:\s+please)?$"
)
REQUIRED_Q_RE = re.compile(r"^(?:is|are)\s+(.+?)\s+(?:required|needed|necessary|mandatory|a must|must)\b"
                           r"|^do (?:i|you|they|we) (?:need|require) (?:to know\s+)?(.+?)(?:\s+for (?:this|it|the job))?$")

_SALARY_KEYS = ["min_salary", "max_salary", "exclude_salary_ranges"]
REMOVE_KEYS = {
    "location": ["location", "exclude_location"], "city": ["location", "exclude_location"], "salary": _SALARY_KEYS,
    "pay": _SALARY_KEYS, "package": _SALARY_KEYS,
    "experience": ["experience", "experience_max"], "work mode": ["work_mode", "exclude_work_mode"],
    "mode": ["work_mode", "exclude_work_mode"], "job type": ["job_type", "exclude_job_type"],
    "type": ["job_type", "exclude_job_type"], "skill": ["skills", "exclude_skills"], "skills": ["skills", "exclude_skills"],
    "company": ["company"], "level": ["level", "exclude_level"], "seniority": ["level", "exclude_level"],
    "date": ["posted_within"], "posted": ["posted_within"], "role": ["role", "exclude_role"],
    "category": ["category", "exclude_category"], "keyword": ["q"], "sort": ["sort"],
    "responsibility": ["duty", "exclude_duty"], "responsibilities": ["duty", "exclude_duty"],
    "duty": ["duty", "exclude_duty"], "duties": ["duty", "exclude_duty"],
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
    ("title", r"\b(?:job title|title of (?:the|this) (?:job|role)|what s the title|what is the title|name of (?:the|this) "
              r"(?:job|role|position)|(?:what|which) (?:job|role|position) is (?:this|it))\b"),
    ("company", r"\b(?:company|employer|organi[sz]ation|who is hiring|about them)\b"),
    ("responsibilities", r"\b(?:responsibilit(?:y|ies)|roles?|duties|what (?:will|would|do) i (?:do|be doing)|day to day"
                         r"|daily work|work involve|what does (?:it|this|the) (?:job|role)? ?involve|kra)\b"),
    ("requirements", r"\b(?:requirements?|required|requires?|eligib(?:le|ility)|criteria|what do (?:i|you) need|prerequisites?"
                     r"|must have|need to have|looking for in|qualify)\b"),
    ("location", r"\b(?:where|location|located|city|work mode|remote|hybrid|on site|office)\b"),
    ("description", r"\b(?:description|about (?:the|this) (?:job|role)|summary|overview|jd|j d|what is (?:the|this) (?:job|role)"
                    r"|what s (?:the|this) (?:job|role)|tell me about it|what is it about|what s it about)\b"),
]
SECTIONS = [(name, re.compile(p)) for name, p in SECTIONS]
SECTION_LABEL = {
    "all": "full details", "nice_to_have": "good-to-have skills", "skills": "skills", "salary": "salary",
    "education": "education", "experience": "experience", "openings": "openings", "posted": "posting date",
    "benefits": "benefits", "company": "company", "responsibilities": "roles and responsibilities",
    "requirements": "requirements", "location": "location", "description": "description", "title": "job title",
}

PRIMARY_KEYS = ("role", "q", "skills", "company", "category")
EXCLUSION_KEYS = (
    "exclude_role", "exclude_category", "exclude_location", "exclude_work_mode",
    "exclude_job_type", "exclude_level", "exclude_skills", "exclude_salary_ranges", "exclude_duty",
)
REMOVE_KEYS["exclusion"] = REMOVE_KEYS["exclusions"] = list(EXCLUSION_KEYS)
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
    excluded: list[str] = []
    if f.get("exclude_role"):
        excluded.append(_join(f["exclude_role"]) + " roles")
    if f.get("exclude_category"):
        excluded.append(_join(f["exclude_category"]) + " jobs")
    excluded.extend(f.get("exclude_location", []))
    excluded.extend(MODE_WORD.get(m, m.lower()) + " work" for m in f.get("exclude_work_mode", []))
    excluded.extend(t.lower() + " jobs" for t in f.get("exclude_job_type", []))
    excluded.extend(LEVEL_WORD.get(lv, lv.lower()) + " roles" for lv in f.get("exclude_level", []))
    excluded.extend(f.get("exclude_skills", []))
    excluded.extend(d + " work" for d in f.get("exclude_duty", []))
    if f.get("duty"):
        near.append("involving " + _join(f["duty"]))
    if excluded:
        near.append("excluding " + _join(excluded))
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
    if section == "title":
        return f"This job is {job['title']} at {job['company']}."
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


def _help(name: str, job: dict | None = None, result_count: int = 0) -> dict:
    if job:
        text = (f"You're looking at {job['title']} at {job['company']}. You can ask about the salary, skills, "
                "requirements, responsibilities, benefits or the company; ask is it remote, can freshers apply, "
                "or am I eligible; or say apply, I like this job, next job, previous job, or close.")
        return _resp("help", text, expect_reply=True, suggestions=SUGGESTIONS["job"])
    if result_count:
        text = (f"There {'is 1 job' if result_count == 1 else f'are {result_count} jobs'} in your list, {name}. "
                "Say open the first job, read the list, show more, only remote ones, sort by highest salary, "
                "compare the first and second job, recommend a job for me, or clear filters.")
        return _resp("help", text, expect_reply=True, suggestions=SUGGESTIONS["search"])
    text = (f"I can search jobs by voice, {name}. Try saying: show me remote React developer jobs, "
            "or data analyst jobs in Hyderabad with 2 years of experience, or Python jobs paying above 10 lakhs, "
            "or recommend jobs for me. Then say open the first job, ask what the requirements are, or say apply. "
            "You can also say open my profile, read my applications, or show my saved resumes.")
    return _resp("help", text, expect_reply=True, suggestions=SUGGESTIONS["start"])


def _last_assistant_text(history: list[dict] | None) -> str:
    return next((str(turn.get("text") or "") for turn in reversed(history or [])
                 if turn.get("role") == "assistant" and str(turn.get("text") or "").strip()), "")


def _plain(text: str) -> str:
    """Lower-case without quote marks, so checks survive the natural-wording pass."""
    return re.sub(r"[\"“”‘’]", "", text or "").lower()


def _repeat(history: list[dict] | None) -> dict:
    last = _last_assistant_text(history)
    if not last:
        return _resp("repeat", "I haven't said anything yet. Tell me what kind of job you're looking for.",
                     expect_reply=True, suggestions=SUGGESTIONS["start"])
    return _resp("repeat", last, expect_reply=True)


def _unknown(norm: str, job: dict | None, result_count: int) -> dict:
    """Friendly fallback that says what was not understood and offers what fits the current screen."""
    heard = " ".join(norm.split()[:8])
    if job:
        tip = (f"For {job['title']}, you can ask about the salary, skills or requirements, or say apply, "
               "next job, or close.")
        suggestions = SUGGESTIONS["job"]
    elif result_count:
        tip = "You can say open the first job, read the list, only remote ones, or sort by highest salary."
        suggestions = SUGGESTIONS["search"]
    else:
        tip = "You can say something like show me remote React developer jobs, or data analyst jobs in Hyderabad."
        suggestions = SUGGESTIONS["start"]
    return _resp("fallback", f"Sorry, I didn't understand \"{heard}\". {tip}", expect_reply=True, suggestions=suggestions)


_FILTER_GROUPS = [  # (keys removed together, how to say it)
    (("location",), lambda f: "the location " + _join(f["location"], "or")),
    (("work_mode",), lambda f: "the " + MODE_WORD[f["work_mode"]] + " filter"),
    (("min_salary", "max_salary"), lambda f: "the salary filter"),
    (("experience", "experience_max"), lambda f: "the experience filter"),
    (("job_type",), lambda f: "the " + f["job_type"].lower() + " filter"),
    (("level",), lambda f: "the " + LEVEL_WORD.get(f["level"], f["level"].lower()) + " filter"),
    (("posted_within",), lambda f: "the posting date filter"),
    (("company",), lambda f: "the company " + f["company"]),
    (("skills",), lambda f: "the skill " + _join(f["skills"])),
    (("role",), lambda f: "the role " + f["role"]),
    (("category",), lambda f: "the category " + f["category"]),
    (("duty",), lambda f: "the responsibilities filter"),
]


def _zero_result_hint(conn: sqlite3.Connection, user: dict, f: dict) -> str:
    """When nothing matches, say which single filter is blocking results (filters are never relaxed silently)."""
    options: list[tuple[int, str]] = []
    for keys, label in _FILTER_GROUPS:
        if not any(k in f for k in keys):
            continue
        relaxed = {k: v for k, v in f.items() if k not in keys}
        if not relaxed or relaxed == f:
            continue
        count, _ = repo.search_jobs(conn, repo.clean_filters(relaxed), user["id"], limit=1)
        if count:
            options.append((count, label(f)))
    if not options:
        return ""
    options.sort(key=lambda item: -item[0])
    parts = [f"without {label} there {'is 1 job' if n == 1 else f'are {n} jobs'}" for n, label in options[:2]]
    return " Tip: " + _join(parts, "and") + ". Say remove and the filter name to widen the search."


def _app_request_fallback() -> dict:
    return _resp(
        "fallback",
        "That's about another part of the app. Say open Profile to see or change your profile details, open Applied "
        "for your applications, or open My resumes for saved resumes. You can also say, for example, "
        "open Profile and change my name to Ravi.",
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
        hint = _zero_result_hint(conn, user, f) if len(f) > 1 else ""
        text = (f"Sorry, I couldn't find any {describe(f, 2)}."
                + (hint or " Try a different role, skill or city, or say clear filters."))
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
                  "location": "overview", "title": "overview"}.get(section, section)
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


def _read_list(conn: sqlite3.Connection, user: dict, result_ids: list[int], start: int = 0) -> dict:
    total = len(result_ids)
    if start >= total:
        text = (f"That's all {total} {'job' if total == 1 else 'jobs'} in the list. Say open and a number, "
                "or tell me a new search.")
        return _resp("read_list", text, expect_reply=True, suggestions=SUGGESTIONS["search"])
    page_ids = result_ids[start:start + 5]
    by_id = {j["id"]: j for j in repo.jobs_by_ids(conn, page_ids, user["id"])}
    page = [(i, by_id[jid]) for i, jid in enumerate(page_ids, start=start + 1) if jid in by_id]
    lines = [f"Number {i}: {j['title']} at {j['company']}, {j['location']}, {salary_speech(j)}." for i, j in page]
    last = page[-1][0] if page else start
    if start:
        intro = f"Here are jobs {start + 1} to {last} of {total}."
    elif total > len(page):
        intro = f"Here are the top {len(page)} of {total} jobs."
    else:
        intro = {1: "Here is the job.", 2: "Here are both jobs."}.get(len(page), f"Here are all {len(page)} jobs.")
    tail = " Say show more for the next ones, or open and the number." if last < total else " Say open and the number to hear more."
    return _resp("read_list", f"{intro} {' '.join(lines)}{tail}", expect_reply=True, suggestions=SUGGESTIONS["search"])


def _listed_so_far(history: list[dict] | None) -> int:
    """How many list items the assistant already spoke, so 'show more' continues from there."""
    last = _last_assistant_text(history)
    numbers = [int(n) for n in re.findall(r"\bNumber (\d+):", last)]
    if numbers:
        return max(numbers)
    if "The top matches are" in last or "open the first one" in _plain(last):
        return 3
    return 0


def _profile_skill_matches(conn: sqlite3.Connection, user: dict, skills: list[str]) -> tuple[list[str], list[str], bool]:
    """Which of `skills` the user's resume profile mentions -> (have, missing, profile_has_skills)."""
    from . import resume  # local import keeps assistant importable without PDF tooling

    profile = resume.get_profile(conn, user)
    text = " " + nlp.prepare(" ".join([profile.get("skills", ""), profile.get("experience", ""),
                                       profile.get("projects", "")])) + " "
    has_profile = bool(str(profile.get("skills", "")).strip())
    have = [s for s in skills if f" {nlp.prepare(s)} " in text]
    return have, [s for s in skills if s not in have], has_profile


def _eligibility(conn: sqlite3.Connection, user: dict, job_id: int) -> dict:
    job = repo.get_job(conn, job_id, user["id"])
    if not job:
        return _resp("error", "Sorry, that job is no longer available.", expect_reply=True)
    have, missing, has_profile = _profile_skill_matches(conn, user, job["skills"])
    exp = f"It asks for {exp_speech(job['exp_min'], job['exp_max'])}."
    if not has_profile:
        text = (f"I can't compare yet because your resume profile has no skills. {exp} The key skills are "
                f"{_join(job['skills'])}. Say open my profile to add your skills.")
    elif not missing:
        text = f"Good news: your profile covers all the key skills, {_join(have)}. {exp} Say apply if you'd like to apply."
    elif have:
        text = (f"You match {len(have)} of {len(job['skills'])} key skills: {_join(have)}. "
                f"Missing from your profile: {_join(missing)}. {exp}")
    else:
        text = f"Your profile doesn't mention any of the key skills, which are {_join(job['skills'])}. {exp}"
    return _resp("job_question", text, job=job, section="skills", expect_reply=True, suggestions=SUGGESTIONS["job"])


def _recommend(conn: sqlite3.Connection, user: dict, f: dict) -> dict:
    """Rank jobs (within the current filters) by how many of the user's profile skills they need."""
    from . import resume

    f = repo.clean_filters(f)
    total, found = repo.search_jobs(conn, f, user["id"])
    profile_text = " " + nlp.prepare(resume.get_profile(conn, user).get("skills", "")) + " "
    base = dict(filters=f, total=total, detected=["recommend"], expect_reply=True, suggestions=SUGGESTIONS["search"])
    if not found:
        return _resp("search", "I couldn't find any open jobs to recommend with the current filters. Say clear filters "
                               "and ask again.", jobs=found, **base)
    if not profile_text.strip():
        names = _join([f"{j['title']} at {j['company']}" for j in found[:3]])
        text = (f"Your resume profile has no skills yet, so I ranked jobs from your activity. Top picks: {names}. "
                "Add skills on your profile for sharper recommendations.")
        return _resp("search", text, jobs=found, **base)

    def score(job: dict) -> int:
        return sum(1 for s in job["skills"] if f" {nlp.prepare(s)} " in profile_text)

    ranked = sorted(found, key=lambda j: -score(j))  # stable: keeps personal ranking within ties
    best = [j for j in ranked if score(j)][:3]
    if not best:
        names = _join([f"{j['title']} at {j['company']}" for j in ranked[:3]])
        text = f"None of the open jobs list your profile skills, so here are the top picks from your activity: {names}."
        return _resp("search", text, jobs=ranked, **base)
    if len({score(j) for j in best}) == 1:
        n = score(best[0])
        names = _join([f"{j['title']} at {j['company']}" for j in best])
        lead = "the best match is" if len(best) == 1 else "the best matches are"
        text = (f"Based on your profile skills, {lead} {names}, "
                f"{'matching' if len(best) == 1 else 'each matching'} {n} of your skills. Say open the first one to hear more.")
        return _resp("search", text, jobs=ranked, **base)
    parts = [f"{j['title']} at {j['company']}, matching {score(j)} of your skills" for j in best]
    text = f"Based on your profile skills, the best matches are {_join(parts, 'and')}. Say open the first one to hear more."
    return _resp("search", text, jobs=ranked, **base)


def _pick_targets(norm: str, result_ids: list[int], current: int | None) -> list[int]:
    """Job ids named in 'compare the first and third job' (falls back to the open job / top of the list)."""
    positions: list[int] = []
    for m in re.finditer(r"\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last"
                         r"|(\d{1,2})(?:st|nd|rd|th)?)\b", norm):
        word = m.group(1)
        pos = -1 if word == "last" else (ORDINAL_WORDS.index(word) + 1 if word in ORDINAL_WORDS else int(m.group(2)))
        idx = len(result_ids) - 1 if pos == -1 else pos - 1
        if 0 <= idx < len(result_ids) and result_ids[idx] not in positions:
            positions.append(result_ids[idx])
    if current and current not in positions and len(positions) < 2:
        positions.insert(0, current)
    for jid in result_ids:
        if len(positions) >= 2:
            break
        if jid not in positions:
            positions.append(jid)
    return positions[:2]


def _compare(conn: sqlite3.Connection, user: dict, norm: str, result_ids: list[int], current: int | None) -> dict:
    ids = _pick_targets(norm, result_ids, current)
    if len(ids) < 2:
        return _resp("compare", "I need at least two jobs in the list to compare. Search for jobs first.",
                     expect_reply=True, suggestions=SUGGESTIONS["start"])
    a, b = (repo.get_job(conn, jid, user["id"]) for jid in ids)
    label = {jid: (f"job {result_ids.index(jid) + 1}" if jid in result_ids else "the open job") for jid in ids}

    def line(job: dict) -> str:
        return (f"{label[job['id']].capitalize()}, {job['title']} at {job['company']}: {salary_speech(job)}, "
                f"{exp_speech(job['exp_min'], job['exp_max'])}, {MODE_WORD[job['work_mode']]} in {job['location']}.")

    verdicts = []
    if a["salary_max"] != b["salary_max"]:
        rich = a if a["salary_max"] > b["salary_max"] else b
        verdicts.append(f"{label[rich['id']].capitalize()} pays more")
    if a["exp_min"] != b["exp_min"]:
        easy = a if a["exp_min"] < b["exp_min"] else b
        verdicts.append(f"{label[easy['id']]} needs less experience")
    have_a, _, has_profile = _profile_skill_matches(conn, user, a["skills"])
    have_b, _, _ = _profile_skill_matches(conn, user, b["skills"])
    if has_profile and len(have_a) != len(have_b):
        closer = a if len(have_a) > len(have_b) else b
        verdicts.append(f"{label[closer['id']]} matches more of your skills")
    summary = (_join(verdicts) + ".") if verdicts else "They are very similar on salary and experience."
    text = f"{line(a)} {line(b)} {summary} Say open and the number to hear more about one."
    return _resp("compare", text, expect_reply=True, suggestions=SUGGESTIONS["search"])


def _best_in_list(conn: sqlite3.Connection, user: dict, result_ids: list[int], by: str) -> dict:
    found = repo.jobs_by_ids(conn, result_ids[:200], user["id"])
    if not found:
        return _resp("search", "There's no result list yet. Tell me what kind of job you're looking for first.",
                     expect_reply=True, suggestions=SUGGESTIONS["start"])
    if by == "salary":
        best = max(found, key=lambda j: (j["salary_max"], j["salary_min"]))
        why = f"pays the most, {salary_speech(best)}"
    else:
        best = min(found, key=lambda j: (j["exp_min"], j["exp_max"]))
        why = f"needs the least experience, {exp_speech(best['exp_min'], best['exp_max'])}"
    pos = result_ids.index(best["id"]) + 1 if best["id"] in result_ids else 1
    # pass an empty id list so _open doesn't prefix "Job N." a second time
    return _open(conn, user, best["id"], [], prefix=f"Job {pos} {why}. ")


def _feedback_like(conn: sqlite3.Connection, user: dict, job_id: int, norm: str) -> dict:
    job = repo.get_job(conn, job_id, user["id"])
    if not job:
        return _resp("error", "Sorry, that job is no longer available.", expect_reply=True)
    recommendations.save_feedback(conn, user["id"], job_id, 1)
    job["user_feedback"] = 1
    lead = ("I can't bookmark jobs yet, but " if re.search(r"\b(?:save|bookmark|shortlist|favou?rite|keep)\b", norm)
            else "Great, ")
    text = (f"{lead}I've marked {job['title']} at {job['company']} as a good fit, so similar jobs will rank higher. "
            "Say apply if you'd like to apply.")
    return _resp("feedback", text, job=job, section="overview", expect_reply=True,
                 suggestions=["Apply for this job", "Next job", "Recommend jobs for me"])


NEW_SEARCH_RE = re.compile(
    r"^(?:(?:ok|okay|so|now|hey|please|can you|could you|will you|i want to|i d like to|let s)\s+)*"
    r"(?:(?:find|search|search for|show|show me|look for|looking for|get me|get|list|give me|fetch|bring|i want|i need"
    r"|i m looking for|i am looking for|are there|is there|do you have|any)\s+)?(?:me\s+)?(?:some\s+|all\s+|the\s+|any\s+)?"
    r"(?:jobs?|openings?|vacancies|positions?|roles?|opportunities|internships?|work)\b"
)
STARTS_WITH_SEARCH_VERB_RE = re.compile(
    r"^(?:(?:ok|okay|so|now|hey|please|can you|could you|will you|i want to|i d like to|let s)\s+)*"
    r"(?:find|search|show me|look for|looking for|get me|list|give me|fetch|i want|i need|i m looking for"
    r"|i am looking for|are there|is there|do you have)\b"
)
REFINE_WORDS_RE = re.compile(r"\b(?:only|also|instead|too|as well|narrow|filter|those|these|them|same|ones|still|now only)\b")


def _is_new_search(norm: str) -> bool:
    """'find jobs in Hyderabad' / 'jobs in Pune' start over; 'only remote', 'what about Pune' refine."""
    if REFINE_WORDS_RE.search(norm) or REFINE_RE.match(norm) and not NEW_SEARCH_RE.match(norm):
        return False
    return bool(NEW_SEARCH_RE.match(norm) or STARTS_WITH_SEARCH_VERB_RE.match(norm))


def _merge(current: dict, parsed: dict, norm: str) -> tuple[dict, bool]:
    """Refine the current search ("only remote ones") or start a new one ("python jobs", "find jobs in Hyderabad")."""
    if current and not _is_new_search(norm) and (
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
FALLBACK_INTENTS = {"fallback", "no_match"}
# AI targets handled by other app pages: the phone runs the command there
APP_TARGETS = {"profile", "applications", "saved", "navigation", "settings", "interview", "info"}


def handle(conn: sqlite3.Connection, user: dict, text: str, filters: dict | None,
           result_ids: list[int] | None, current_job_id: int | None, voice: bool = False,
           history: list[dict[str, str]] | None = None, interpreted: bool = False) -> dict:
    norm = nlp.prepare(text)
    heard = text.strip()
    current_filters = repo.clean_filters(filters)
    result_ids = [int(i) for i in (result_ids or [])][:200]
    current = current_job_id if repo.job_exists(conn, current_job_id) else None
    name = (user.get("name") or "there").split()[0]
    history = history or []

    out = _route(conn, user, norm, current_filters, result_ids, current, name, voice, history)
    if out["intent"] == "privacy":  # never send a request for secrets to the AI
        out["heard"] = heard
        return out
    if not interpreted and not _rules_are_sure(norm, out):
        # AI first: Cohere reads what the person meant; the rules' answer stays as the fallback
        out = _with_ai_understanding(conn, user, heard, out, current_filters, result_ids, current, name, voice, history)
    out = _natural(out, heard)
    out["heard"] = heard
    return out


SURE_INTENTS = {"stop", "repeat", "greeting", "thanks", "goodbye", "identity", "small_talk", "wait", "navigate",
                "close", "resume_offer", "apply", "open_job", "read_list", "compare", "count", "feedback",
                "job_section", "job_question"}


def _rules_are_sure(norm: str, out: dict) -> bool:
    """True when the rules certainly understood every word, so asking the AI would only add delay."""
    if out["intent"] in FALLBACK_INTENTS or _mostly_unrecognised(norm, out):
        return False
    parsed = nlp.parse(norm, prepared=True)
    unknown = [w for w in parsed.ignored if len(w) > 2]
    if out["intent"] in SURE_INTENTS:
        return len(norm.split()) <= 6 and not unknown
    if out["intent"] == "search":
        return not unknown
    return len(norm.split()) <= 3 and not unknown


def _natural(out: dict, heard: str) -> dict:
    """Human-sounding delivery: short replies are reworded, long ones get a spoken reaction in front."""
    segments = out.get("segments") or []
    if not out.get("reply"):
        return out
    long_reply = len(segments) > 1 or len(out["reply"]) > 520
    result = ai.naturalize(out["reply"], out["intent"], heard, long_reply=long_reply)
    if result["reply"] != out["reply"] and not long_reply:
        out["reply"] = result["reply"]
        out["segments"] = [{"section": (segments or [{}])[0].get("section"), "text": result["reply"]}]
    already_reacting = re.match(r"^(?:great|sure|okay|ok|nice|got it|take your time|you're welcome|hi|goodbye|done|"
                                r"good news|oh|wow|sorry|understood|cleared|updated)\b", out["reply"], re.I)
    if result["opener"] and not already_reacting:
        out["reply"] = f"{result['opener']} {out['reply']}"
        out["segments"] = [{"section": None, "text": result["opener"]}, *(out["segments"] or [])]
    return out


def _mostly_unrecognised(norm: str, out: dict) -> bool:
    """A search where most words were ignored ('mujhe paanch lakh se upar wali remote jobs dikhao'):
    the rules caught a word or two but probably missed the point, so ask the AI as well."""
    if out["intent"] != "search":
        return False
    words = norm.split()
    parsed = nlp.parse(norm, prepared=True)
    if len(parsed.ignored) >= 3 and len(parsed.ignored) / max(1, len(words)) >= 0.4:
        return True
    # "the weather is nice today": only a weak hint (date / sort / experience) and no job words at all
    weak = set(parsed.filters) <= {"posted_within", "sort", "experience", "experience_max"}
    return bool(parsed.filters) and weak and not (SEARCHY_RE.search(norm) or JOB_SEARCH_REQUEST_RE.search(norm))


def _with_ai_understanding(conn, user, heard, out, current_filters, result_ids, current, name, voice, history) -> dict:
    """The rules didn't understand: let Cohere rewrite the sentence into an app command, then run that."""
    job = repo.get_job(conn, current, user["id"]) if current else None
    result = ai.interpret(conn, heard, {
        "page": "Find jobs",
        "open_job": f"{job['title']} at {job['company']}" if job else None,
        "result_count": len(result_ids),
        "filters": current_filters,
        "last_reply": _last_assistant_text(history),
    })
    if not result:
        return out
    command = result["command"]
    if not command:
        if out["intent"] not in FALLBACK_INTENTS and out["intent"] != "search":
            return out  # the rules found a real action; an AI "didn't get it" shouldn't override that
        if result.get("answer"):
            # small talk / general question ("what is the weather today"): the AI's own honest answer
            return _resp("conversation", result["answer"], expect_reply=True, suggestions=SUGGESTIONS["start"])
        if result["clarify"] and (out["intent"] in FALLBACK_INTENTS or _mostly_unrecognised(nlp.prepare(heard), out)):
            return _resp("clarify", result["clarify"], expect_reply=True, suggestions=out.get("suggestions") or [])
        return out
    prepared = nlp.prepare(command)
    if (result["target"] == "search" and re.search(r"\b(?:jobs|internships|openings)\b", prepared)
            and not REFINE_RE.match(prepared) and not _is_new_search(prepared)
            and not re.match(r"^(?:open|remove|sort|read|show more|compare|which|how many|recommend|clear|next|previous)\b",
                             prepared)):
        prepared = "find " + prepared  # the AI writes "<filters> jobs" for a fresh search: don't merge old filters
    again = _route(conn, user, prepared, current_filters, result_ids, current, name, voice, history)
    if again["intent"] not in FALLBACK_INTENTS:
        again["interpreted"] = command
        return again
    if result["target"] in APP_TARGETS or APP_WORDS_RE.search(nlp.prepare(command)):
        # profile / applications / navigation / settings live in the app: the phone runs the command there
        return _resp("app_command", "", segments=[], command=command, interpreted=command, expect_reply=False)
    return out


QUESTIONISH_RE = re.compile(r"^(?:what|which|who|where|when|how|tell|read|describe|explain|give|show|list|is|are|does"
                            r"|do|can|could|please)\b")
LIST_MORE_WORDS_RE = re.compile(r"\b(?:page|jobs|results|options|matches|ones|rest|remaining|other|batch|set|few)\b")


def _ack(job: dict | None, result_count: int, lead: str = "Great.") -> dict:
    if job:
        tip = f"Anything else about {job['title']}? You can say apply, next job, or close."
    elif result_count:
        tip = "Say open the first job, read the list, or tell me how to narrow it down."
    else:
        tip = "What kind of job are you looking for?"
    return _resp("ack", f"{lead} {tip}", expect_reply=True,
                 suggestions=SUGGESTIONS["job" if job else "search" if result_count else "start"])


def _conversation(conn, user, norm, result_ids, current, name, voice, history) -> dict | None:
    """Small talk and context-dependent yes / no. Returns None when the utterance is not conversational."""
    job = repo.get_job(conn, current, user["id"]) if current else None
    count = len(result_ids)
    if NEVERMIND_RE.match(norm):
        return _resp("stop", "Okay, never mind.")
    if WAIT_RE.match(norm):
        return _resp("wait", "Sure, take your time. I'm listening.", expect_reply=True)
    if GREET_RE.match(norm):
        return _resp("greeting", f"Hi {name}! Tell me what kind of job you're looking for. "
                                 "For example, say remote data analyst jobs in Hyderabad.",
                     expect_reply=True, suggestions=SUGGESTIONS["start"])
    if THANKS_RE.match(norm):
        return _resp("thanks", f"You're welcome, {name}! Anything else I can help you with?", expect_reply=True)
    if BYE_RE.match(norm):
        return _resp("goodbye", f"Goodbye, {name}. Good luck with your job search!")
    if IDENTITY_RE.match(norm):
        return _resp("identity", "I'm VoiceHire, your voice job search assistant. I can find and filter jobs, read job "
                                 "details, compare jobs, recommend jobs from your profile, and apply for you.",
                     expect_reply=True, suggestions=SUGGESTIONS["start"])
    if HOW_ARE_YOU_RE.match(norm):
        return _resp("small_talk", f"I'm doing great, thanks for asking, {name}! What kind of job can I help you find today?",
                     expect_reply=True, suggestions=SUGGESTIONS["start"])
    if REPEAT_RE.match(norm):
        return _repeat(history)

    previous = _plain(_last_assistant_text(history))
    if AFFIRM_RE.match(norm):
        if job and "would you like to hear" in previous and all(
            s in previous for s in ("responsibilities", "requirements", "skills")
        ):
            return _section(conn, user, current, "all")
        if job and ("say apply" in previous or "would you like to apply" in previous):
            return None  # let the apply flow handle it ("yes" == "apply")
        if count and "open the first one" in previous:
            return _open(conn, user, result_ids[0], result_ids)
        if job and "anything else" in previous:
            return _resp("ack", "Sure. What would you like to know? You can ask about the salary, skills, requirements, "
                                "responsibilities or the company, or say apply.",
                         job=job, section="overview", expect_reply=True, suggestions=SUGGESTIONS["job"])
        if norm in ("ok", "okay", "alright", "all right"):
            return _ack(job, count, "Okay.")
        return _ack(job, count, "Sure.")
    if NEGATE_RE.match(norm):
        if job:
            return _resp("ack", "Okay. Say next job, apply, or close whenever you're ready.", expect_reply=False,
                         suggestions=SUGGESTIONS["job"])
        return _resp("ack", "Okay. I'm here whenever you want to search for jobs.", expect_reply=False,
                     suggestions=SUGGESTIONS["search" if count else "start"])
    if ACK_RE.match(norm):
        thinking = re.match(r"^(?:hmm+|mm+|uh huh|interesting|wow)$", norm)
        return _ack(job, count, "Take your time." if thinking else "Great.")
    return None


SENSITIVE_RE = re.compile(
    r"\b(?:pass ?words?|passcodes?|pass codes?|otp|one time password|cvv|atm pin|bank pin|pin number|upi pin"
    r"|card numbers?|credit card|debit card|aadh?aa?r|pan (?:card|number)|bank account|account numbers?"
    r"|api keys?|secret keys?|access tokens?|login token|security (?:code|question))\b")


def _refuse_sensitive(name: str) -> dict:
    return _resp("privacy",
                 f"Sorry {name}, I can't read out passwords or other private details like OTPs, card numbers, "
                 "bank details or ID numbers. Your password is stored scrambled, so no one can read it, not even me. "
                 "I'm happy to help with your profile, jobs or a mock interview.",
                 expect_reply=True, suggestions=SUGGESTIONS["start"])


def _route(conn, user, norm, current_filters, result_ids, current, name, voice=False, history=None) -> dict:
    history = history or []
    if not norm:
        return _help(name)
    if STOP_RE.search(norm):
        return _resp("stop", "Okay.")
    if SENSITIVE_RE.search(norm):
        return _refuse_sensitive(name)
    chat =_conversation(conn, user, norm, result_ids, current, name, voice, history)
    if chat is not None:
        return chat
    affirm_apply = bool(AFFIRM_RE.match(norm))  # "yes" right after "say apply ..."

    parsed = nlp.parse(norm, prepared=True)
    pf = parsed.filters
    ordinal = nlp.find_ordinal(norm)
    job_obj = lambda: repo.get_job(conn, current, user["id"]) if current else None  # noqa: E731

    if (BARE_CLEAR_RE.match(norm) or CLEAR_RE.search(norm)) and not pf:
        return _search(conn, user, {}, cleared=True)
    if HELP_RE.search(norm) and not pf:
        return _help(name, job_obj(), len(result_ids))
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

    if LIKE_RE.match(norm):
        if target_problem:
            return _resp("feedback", target_problem, expect_reply=True)
        if not job_ctx:
            return _resp("feedback", "Which job do you like? Open a job first, then say I like this job.",
                         expect_reply=True, suggestions=["Open the first job"])
        return _feedback_like(conn, user, job_ctx, norm)

    # "remove python", "drop hyderabad", "take off remote": remove that value from the current filters
    positive = {k: v for k, v in pf.items() if k not in EXCLUSION_KEYS and k != "sort"}
    if REMOVE_VALUE_RE.match(norm) and positive and not REMOVE_RE.search(norm):
        new, removed = dict(current_filters), []
        for key, value in positive.items():
            if isinstance(value, list):
                hit = [v for v in value if v in new.get(key, [])]
                if hit:
                    removed.extend(hit)
                    new[key] = [v for v in new[key] if v not in hit]
                    if not new[key]:
                        new.pop(key)
            elif new.get(key) == value:
                removed.append(MODE_WORD.get(value, str(value)) if key == "work_mode" else str(value))
                new.pop(key)
                if key == "experience":
                    new.pop("experience_max", None)
        if removed:
            result = _search(conn, user, new, detected=[], refined=True)
            lead = f"Removed {_join(removed)}. "
            result["reply"] = lead + result["reply"].removeprefix("Updated. ")
            result["segments"] = [{"section": None, "text": lead}, *result["segments"]]
            if result["segments"][1]["text"].startswith("Updated. "):
                result["segments"][1]["text"] = result["segments"][1]["text"].removeprefix("Updated. ")
            return result
        values = _join([MODE_WORD.get(v, str(v)) if not isinstance(v, list) else _join(v) for v in positive.values()])
        now = f" Your current search is {describe(current_filters, 2)}." if current_filters else " There are no filters on right now."
        return _resp("search", f"{values} isn't one of your current filters.{now}", expect_reply=True,
                     suggestions=SUGGESTIONS["search" if result_ids else "start"])

    m = REMOVE_RE.search(norm)
    if m:
        keys = REMOVE_KEYS[m.group(1)]
        drop = [k for k in keys if k not in pf]
        if current_filters and drop and any(k in current_filters for k in drop):
            new = {k: v for k, v in current_filters.items() if k not in drop}
            new.update(pf)
            return _search(conn, user, new, detected=list(pf), refined=True)
        if not pf:
            what = m.group(1)
            now = f" Your current search is {describe(current_filters, 2)}." if current_filters else ""
            return _resp("search", f"There's no {what} filter to remove right now.{now}", expect_reply=True,
                         suggestions=SUGGESTIONS["search" if result_ids else "start"])

    if CLOSE_RE.search(norm) and not pf:
        return _resp("close", "Closed the job details. Tell me if you'd like to open another job.",
                     expect_reply=False, suggestions=SUGGESTIONS["search"])

    # ---- applying: safety checks first, so questions never submit an application
    if NOT_APPLY_RE.search(norm):
        return _resp("ack", "Okay, I won't apply. Tell me when you're ready, or say next job.", expect_reply=True,
                     suggestions=SUGGESTIONS["job" if job_ctx else "search"])
    if APPLIED_Q_RE.search(norm):
        if not job_ctx:
            return _resp("fallback", "Open a job and ask have I applied, or say open Applied to hear all your applications.",
                         expect_reply=True)
        job = repo.get_job(conn, job_ctx, user["id"])
        text = (f"Yes, you've already applied for {job['title']} at {job['company']}." if job.get("applied")
                else f"No, you haven't applied for {job['title']} at {job['company']} yet. Say apply to apply now.")
        return _resp("job_question", text, job=job, section="overview", expect_reply=True, suggestions=SUGGESTIONS["job"])
    if HOW_APPLY_RE.search(norm):
        return _resp("help", "Open a job and just say apply for this job. I'll ask whether to create a tailored resume, "
                             "then submit your application.",
                     expect_reply=True, suggestions=["Apply for this job"])
    if FRESHER_Q_RE.search(norm):
        if job_ctx:
            job = repo.get_job(conn, job_ctx, user["id"])
            ok = job["exp_min"] == 0
            return _resp("job_question", f"{'Yes' if ok else 'No'}, it is open to {exp_speech(job['exp_min'], job['exp_max'])}. "
                                         "Anything else?", job=job, section="overview", expect_reply=True,
                         suggestions=SUGGESTIONS["job"])
        merged, refined = _merge(current_filters, {"experience": 0.0}, "only")
        return _search(conn, user, merged, detected=["experience"], refined=refined and bool(current_filters))
    if ELIGIBLE_RE.search(norm):
        if target_problem:
            return _resp("job_question", target_problem, expect_reply=True)
        if job_ctx:
            return _eligibility(conn, user, job_ctx)
        return _recommend(conn, user, current_filters)

    previous = _plain(_last_assistant_text(history))
    if APPLY_RE.search(norm) or (affirm_apply and current and ("say apply" in previous or "would you like to apply" in previous)):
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
            if job.get("applied"):
                return _resp("apply", f"You've already applied for {job['title']} at {job['company']}.", job=job,
                             section="overview", expect_reply=True, suggestions=["Next job", "Read the list"])
            return _resp(
                "resume_offer",
                f"Would you like me to create a resume tailored to {job['title']} at {job['company']} before submitting your application? Say yes or no.",
                job=job, section="overview", expect_reply=True,
                suggestions=["Yes, create my resume", "No, apply without a new resume"],
            )
        return _apply(conn, user, jid)

    # ---- questions about the result list
    non_sort = {k: v for k, v in pf.items() if k != "sort"}
    if result_ids and COMPARE_RE.search(norm) and not non_sort:
        return _compare(conn, user, norm, result_ids, current)
    if result_ids and not non_sort and (HIGHEST_PAY_RE.search(norm) or LEAST_EXP_RE.search(norm)):
        return _best_in_list(conn, user, result_ids, "salary" if HIGHEST_PAY_RE.search(norm) else "experience")
    if RECOMMEND_RE.search(norm):
        scope = _merge(current_filters, pf, norm)[0] if pf else current_filters
        return _recommend(conn, user, scope)
    if COUNT_RE.search(norm) and not pf:
        total, _ = repo.search_jobs(conn, current_filters, user["id"], limit=1)
        if current_filters:
            text = f"I found {total} {describe(current_filters, total)}. Say read the list to hear them."
        else:
            text = f"There {'is 1 open job' if total == 1 else f'are {total} open jobs'} right now. Tell me a role, skill or city to narrow it down."
        return _resp("count", text, total=total, expect_reply=True, suggestions=SUGGESTIONS["search"])
    if MORE_LIST_RE.match(norm) and not pf:
        if current and not LIST_MORE_WORDS_RE.search(norm):
            return _section(conn, user, current, "all")
        if result_ids:
            return _read_list(conn, user, result_ids, start=_listed_so_far(history))
        return _resp("read_list", "There's no result list yet. Tell me what kind of job you're looking for first.",
                     expect_reply=True, suggestions=SUGGESTIONS["start"])
    if SHOW_AVAILABLE_RE.match(norm):
        return _search(conn, user, current_filters) if current_filters else _search(conn, user, {}, cleared=True)

    # ---- questions about one job
    req = REQUIRED_Q_RE.match(norm)
    if req and job_ctx and not SEARCHY_RE.search(norm):
        answer = _yes_no(conn, user, job_ctx, req.group(1) or req.group(2) or "")
        if answer:
            return answer
    yes = YESNO_RE.match(norm)
    if yes and job_ctx and not SEARCHY_RE.search(norm):
        answer = _yes_no(conn, user, job_ctx, yes.group(1))
        if answer:
            return answer

    section = _detect_section(norm)
    if PROFILE_CONTEXT_RE.search(norm) and not JOB_SEARCH_REQUEST_RE.search(norm):
        return _app_request_fallback()
    searchy = bool(SEARCHY_RE.search(norm)) and not (job_ctx and section == "openings" and not pf)
    # "read the full description" parses 'full' as a role; with a job open, a question/read verb wins
    noise_filters = bool(pf) and set(pf) <= {"role", "q"} and bool(job_ctx) and bool(QUESTIONISH_RE.match(norm))
    if section and (not pf or noise_filters) and not searchy:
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
                return _resp("navigate", "That was the last job in the list. Say read the list, or start a new search.",
                             expect_reply=True)
            if idx < 0:
                return _resp("navigate", "That's the first job in the list.", expect_reply=True)
            return _open(conn, user, result_ids[idx], result_ids)
    elif not pf and (NEXT_RE.search(norm) or PREV_RE.search(norm)):
        return _resp("navigate", "There's no result list yet. Tell me what kind of job you're looking for first.",
                     expect_reply=True, suggestions=SUGGESTIONS["start"])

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
    if parsed.ignored and JOB_SEARCH_REQUEST_RE.search(norm):
        words = " ".join(parsed.ignored[:3])
        return _resp("no_match", f"Sorry, I don't have any jobs matching {words} right now. "
                                 "Try roles like data analyst, React developer or DevOps engineer.",
                     expect_reply=True, suggestions=SUGGESTIONS["start"])
    if APP_WORDS_RE.search(norm):
        return _app_request_fallback()
    return _unknown(norm, job_obj(), len(result_ids))
