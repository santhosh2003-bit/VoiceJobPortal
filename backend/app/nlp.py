"""Turns a spoken (or typed) job-search sentence into structured filters.

    "show me remote data analyst jobs in hyderabad with 2 years experience
     paying above 6 lakhs"
      -> {"role": "data analyst", "location": ["Hyderabad"], "work_mode": "Remote",
          "experience": 2, "min_salary": 6}

The parser is rule based on purpose: it is fast, needs no API key, gives the
same answer every time and every rule is unit tested. Cities, skills,
companies and role words are read from the database, so new jobs are
understood without code changes.
"""
from __future__ import annotations

import difflib
import re
import sqlite3
from dataclasses import dataclass, field

from .textnorm import normalize, stem

# ------------------------------------------------------------ number words
_ONES = {"zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9}
_TEENS = {"ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15,
          "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19}
_TENS = {"twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90}
_UNIT_AFTER = {"year", "years", "yr", "yrs", "lakh", "lakhs", "lac", "lacs", "lack", "lacks", "lpa", "l", "day", "days",
               "week", "weeks", "month", "months", "k", "thousand", "plus", "+", "hour", "hours"}
_REF_BEFORE = {"number", "no", "job", "position", "option", "result", "item", "card"}


def _is_num_word(tok: str) -> bool:
    return tok in _ONES or tok in _TEENS or tok in _TENS


def words_to_digits(text: str) -> str:
    """'two to five years' -> '2 to 5 years', but leaves 'the second one' alone."""
    toks = text.split()
    out: list[str] = []
    i = 0
    while i < len(toks):
        tok = toks[i]
        value, used = None, 1
        if tok in _TENS:
            value = _TENS[tok]
            if i + 1 < len(toks) and toks[i + 1] in _ONES and _ONES[toks[i + 1]] > 0:
                value, used = value + _ONES[toks[i + 1]], 2
        elif tok in _TEENS:
            value = _TEENS[tok]
        elif tok in _ONES:
            value = _ONES[tok]
        elif tok == "a" and i + 1 < len(toks) and toks[i + 1] in {"year", "week", "month", "day"}:
            value = 1
        if value is not None:
            nxt = toks[i + used] if i + used < len(toks) else ""
            nxt2 = toks[i + used + 1] if i + used + 1 < len(toks) else ""
            prev = out[-1] if out else ""
            if (
                nxt in _UNIT_AFTER
                or (nxt in {"to", "and", "or"} and (nxt2.replace(".", "", 1).isdigit() or _is_num_word(nxt2)))
                or prev in _REF_BEFORE
            ):
                out.append(str(value))
                i += used
                continue
        out.append(tok)
        i += 1
    return " ".join(out)


def prepare(text: str) -> str:
    """Normalise raw speech/typed text into the form every rule expects."""
    t = normalize(text)
    t = re.sub(r"\bl\s?p\s?a\b", "lpa", t)
    t = re.sub(r"\b(\d+)\s*(st|nd|rd|th)\b", r"\1\2", t)
    return words_to_digits(t)


# ------------------------------------------------------------ ordinals
_ORD_WORDS = {"first": 1, "second": 2, "third": 3, "fourth": 4, "fifth": 5, "sixth": 6,
              "seventh": 7, "eighth": 8, "ninth": 9, "tenth": 10}
_ORD_RE = re.compile(r"\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|(\d{1,2})(?:st|nd|rd|th))\b")
_NUM_REF_RE = re.compile(
    r"\b(?:number|no|job|position|option|result|item|card)\s*(\d{1,2})\b"
    r"(?!\s*(?:\+|plus)?\s*(?:years?|yrs?|yr|lakhs?|lacs?|lacks?|lpa|days?|weeks?|months?|k|thousand)\b)"
)
_LAST_RE = re.compile(
    r"\b(?:the\s+)?last\s+(?:one|job|1|position|result|option)\b"
    r"|\bthe\s+last\b(?!\s+(?:\d|week|month|day|year|few|couple|hour))"
)


def find_ordinal(text: str) -> int | None:
    """1-based position the user refers to ('the second job' -> 2, 'the last one' -> -1)."""
    m = _ORD_RE.search(text)
    if m:
        return _ORD_WORDS.get(m.group(1)) or int(m.group(2))
    m = _NUM_REF_RE.search(text)
    if m:
        return int(m.group(1))
    if _LAST_RE.search(text):
        return -1
    return None


# ------------------------------------------------------------ vocabularies
CITY_ALIASES = {
    "Hyderabad": ["hyderabad", "hyd", "secunderabad", "hitech city", "hi tech city", "gachibowli", "cyberabad", "hyderbad"],
    "Bengaluru": ["bengaluru", "bangalore", "bangaluru", "bengalore", "banglore", "blr"],
    "Chennai": ["chennai", "madras"],
    "Pune": ["pune", "poona"],
    "Mumbai": ["mumbai", "bombay", "navi mumbai"],
    "Noida": ["noida", "greater noida"],
    "Gurugram": ["gurugram", "gurgaon"],
    "Kochi": ["kochi", "cochin", "kochin"],
    "Kolkata": ["kolkata", "calcutta"],
    "Ahmedabad": ["ahmedabad", "amdavad", "ahmadabad"],
    "Jaipur": ["jaipur"], "Lucknow": ["lucknow"], "Indore": ["indore"], "Coimbatore": ["coimbatore"],
    "Visakhapatnam": ["visakhapatnam", "vizag", "vishakapatnam"], "Vijayawada": ["vijayawada"],
    "Bhubaneswar": ["bhubaneswar"], "Nagpur": ["nagpur"], "Chandigarh": ["chandigarh"],
    "Mysuru": ["mysuru", "mysore"], "Thiruvananthapuram": ["thiruvananthapuram", "trivandrum"],
    "Warangal": ["warangal"],
}
REGION_ALIASES = {
    "delhi ncr": ["Noida", "Gurugram"], "new delhi": ["Noida", "Gurugram"],
    "delhi": ["Noida", "Gurugram"], "ncr": ["Noida", "Gurugram"],
}

# canonical skill -> spoken/typed variants (already in normalize() form)
SKILL_ALIASES = {
    "SQL": ["sql", "sequel", "s q l", "structured query language"],
    "SQL Server": ["sql server", "ms sql", "mssql", "microsoft sql server", "t sql", "tsql", "sequel server"],
    "MySQL": ["mysql", "my sql", "my sequel"],
    "PostgreSQL": ["postgresql", "postgres", "postgre sql", "postgre"],
    "MongoDB": ["mongodb", "mongo db", "mongo"],
    "Python": ["python", "python3"],
    "Java": ["java", "core java"],
    "JavaScript": ["javascript", "java script", "js", "ecmascript"],
    "TypeScript": ["typescript", "type script"],
    "React": ["react", "reactjs", "react js", "react dot js"],
    "Node.js": ["nodejs", "node js", "node", "node dot js"],
    "C#": ["csharp", "c sharp", "see sharp"],
    ".NET": ["dotnet", "dot net", "net core", "dotnet core"],
    "ASP.NET Core": ["asp dotnet core", "asp dotnet", "asp net core", "asp net", "asp dot net"],
    "HTML": ["html", "html5"],
    "CSS": ["css", "css3"],
    "Tailwind CSS": ["tailwind css", "tailwind"],
    "Power BI": ["power bi", "powerbi", "power b i", "power bee eye", "business intelligence", "bi"],
    "DAX": ["dax"],
    "Power Query": ["power query"],
    "Excel": ["excel", "ms excel", "advanced excel", "spreadsheets"],
    "Tableau": ["tableau", "tablo"],
    "Statistics": ["statistics", "stats", "statistical"],
    "Data Modeling": ["data modeling", "data modelling"],
    "Apache Spark": ["apache spark", "spark", "pyspark", "py spark"],
    "Azure": ["azure", "microsoft azure", "azure cloud"],
    "AWS": ["aws", "amazon web services", "a w s"],
    "Databricks": ["databricks", "data bricks"],
    "Airflow": ["airflow", "apache airflow", "air flow"],
    "Kafka": ["kafka", "apache kafka"],
    "Machine Learning": ["machine learning", "ml", "ai", "artificial intelligence"],
    "NLP": ["nlp", "natural language processing"],
    "PyTorch": ["pytorch", "py torch"],
    "Pandas": ["pandas"],
    "Scikit-learn": ["scikit learn", "sklearn", "scikit"],
    "MLOps": ["mlops", "ml ops"],
    "Docker": ["docker", "containers", "containerization"],
    "Kubernetes": ["kubernetes", "k8s"],
    "Terraform": ["terraform", "terra form"],
    "CI/CD": ["ci cd", "cicd", "continuous integration"],
    "Linux": ["linux", "unix"],
    "Networking": ["networking", "computer networks", "ccna"],
    "PowerShell": ["powershell", "power shell"],
    "Spring Boot": ["spring boot", "springboot", "spring"],
    "Microservices": ["microservices", "micro services", "microservice"],
    "REST APIs": ["rest apis", "rest api", "restful", "restful apis", "apis", "api development", "web apis"],
    "Django": ["django", "jango"],
    "FastAPI": ["fastapi", "fast api"],
    "Selenium": ["selenium"],
    "Automation Testing": ["automation testing", "test automation", "automated testing"],
    "API Testing": ["api testing"],
    "Postman": ["postman"],
    "Jira": ["jira"],
    "Figma": ["figma"],
    "User Research": ["user research", "ux research"],
    "Prototyping": ["prototyping", "prototypes"],
    "UI Design": ["ui design", "interface design"],
    "Design Systems": ["design systems", "design system"],
    "Adobe XD": ["adobe xd"],
    "Kotlin": ["kotlin"],
    "Android": ["android"],
    "Jetpack Compose": ["jetpack compose", "jetpack"],
    "Firebase": ["firebase", "fire base"],
    "Flutter": ["flutter"],
    "Dart": ["dart"],
    "State Management": ["state management"],
    "Git": ["git", "github", "version control"],
    "Product Strategy": ["product strategy"],
    "Agile": ["agile", "scrum"],
    "Product Analytics": ["product analytics"],
    "Roadmapping": ["roadmapping", "roadmaps", "road mapping"],
    "Communication": ["communication", "communication skills"],
    "Requirements Gathering": ["requirements gathering", "requirement gathering"],
    "SIEM": ["siem", "splunk"],
    "Network Security": ["network security"],
    "Incident Response": ["incident response"],
    "Ethical Hacking": ["ethical hacking", "penetration testing", "pen testing", "pentesting"],
    "Firewalls": ["firewalls", "firewall"],
    "SEO": ["seo", "search engine optimization", "search engine optimisation"],
    "Google Ads": ["google ads", "adwords", "ppc"],
    "Social Media Marketing": ["social media marketing", "social media", "smm"],
    "Content Writing": ["content writing", "copywriting"],
    "Google Analytics": ["google analytics"],
    "Email Marketing": ["email marketing"],
    "Recruitment": ["recruitment", "recruiting"],
    "Sourcing": ["sourcing"],
    "Interviewing": ["interviewing"],
    "Applicant Tracking Systems": ["applicant tracking systems", "applicant tracking system", "ats"],
    "Accounting": ["accounting", "accountancy", "bookkeeping", "book keeping"],
    "Tally": ["tally", "tally erp", "tally prime"],
    "GST": ["gst"],
    "TDS": ["tds"],
    "Financial Reporting": ["financial reporting"],
    "Troubleshooting": ["troubleshooting"],
    "Windows": ["windows", "windows server"],
}

ROLE_SYNONYMS = [(re.compile(p), r) for p, r in [
    (r"\bfront\s?end\b", "frontend"),
    (r"\bback\s?end\b", "backend"),
    (r"\bfull\s?stack\b", "full stack"),
    (r"\bdev\s?ops\b", "devops"),
    (r"\b(?:ui\s?ux|ux\s?ui|u i u x|user experience|ux)\b", "ui ux"),
    (r"\bcyber\s?security\b", "cyber security"),
    (r"\b(?:web|software)\s+(?:developers?|development|devs?)\b", "software developer"),
    (r"\bsde\b", "software developer"),
    (r"\bswe\b", "software engineer"),
    (r"\b(?:programmers?|coders?|devs?|developing)\b", "developer"),
    (r"\b(?:testers?|testing|quality assurance)\b", "qa"),
    (r"\b(?:human resources?|talent acquisition|recruiters?)\b", "hr recruiter"),
    (r"\b(?:mobile\s+)?app\s+developers?\b", "mobile developer"),
    (r"\bdata analysis\b", "data analyst"),
    (r"\bdata science\b", "data scientist"),
    (r"\bdata engineering\b", "data engineer"),
    (r"\b(?:accounts|accounting|accountancy)\b", "accountant"),
    (r"\bdesigning\b", "designer"),
    (r"\b(?:it support|help ?desk|desktop support)\b", "support"),
    (r"\bengg\b", "engineer"),
    (r"\bpm\b", "product manager"),
]]

STOPWORDS = set("""
a an the in at on of for to from with without and or but nor any some all available
show me find search searching get give list display open see view look looking want wanted need needs
like would could can please kindly pls plz i im m s ve ll re d t my we us our you your
based located location near nearby around city area place places is are am be was were been being
there here that this these those it its them they which what where who how when also only just now then
about related kind type types category field sector domain company companies firm firms
experience experienced exp year years yr yrs salary package ctc pay paying pays lakh lakhs lac lacs lack lacks lpa
per annum month months week weeks day days more than less under over above below between least most max
maximum min minimum upto up plus good great nice best better top cool decent high new latest recent
posted require requires requiring required requirement requirements skill skills knowledge using use know
knows tell something anything so do does did have has having had got okay ok hey hi hello assistant bot
voicehire filter filters by sort sorted order as if into onto should must will shall may might let lets
one ones someone candidate candidates fresh profile profiles options option match matches matching
results result suitable relevant fit fits fitting apply applying interested interest help finding
opportunities opportunity career careers rupees rs inr thousand k job jobs role roles position positions
opening openings vacancy vacancies work working employment hiring hire time level india indian anywhere
same other another else much many very really actually currently right now today
first second third fourth fifth sixth seventh eighth ninth tenth last next previous number
details detail describe explain more info information everything read
""".split())

_NUMERIC = re.compile(r"[\d.+]+")


def _alternation(aliases: list[str]) -> re.Pattern:
    alts = sorted({a for a in aliases if a}, key=len, reverse=True)
    return re.compile(r"(?<![a-z0-9])(" + "|".join(re.escape(a) for a in alts) + r")(?![a-z0-9])")


def _camel_split(name: str) -> str:
    return re.sub(r"(?<=[a-z])(?=[A-Z])", " ", name)


@dataclass
class Vocab:
    locations: dict[str, list[str]]
    companies: dict[str, str]
    skills: dict[str, str]
    role_words: set[str]
    categories: dict[str, str] = field(default_factory=dict)
    location_re: re.Pattern = field(init=False)
    company_re: re.Pattern = field(init=False)
    skill_re: re.Pattern = field(init=False)
    category_re: re.Pattern = field(init=False)

    def __post_init__(self) -> None:
        self.location_re = _alternation(list(self.locations))
        self.company_re = _alternation(list(self.companies))
        self.skill_re = _alternation(list(self.skills))
        self.category_re = _alternation(list(self.categories))
        self.role_list = sorted(self.role_words)
        self.location_words = {a: c for a, c in self.locations.items() if " " not in a and len(a) >= 4}
        self.skill_words = {a: c for a, c in self.skills.items() if " " not in a and len(a) >= 4}
        self.company_words = {a: c for a, c in self.companies.items() if " " not in a and len(a) >= 4}

    @classmethod
    def build(cls, companies: list[str], skills: list[str], role_texts: list[str], cities: list[str],
              categories: list[str] | None = None) -> "Vocab":
        locations: dict[str, list[str]] = {}
        for canonical, aliases in CITY_ALIASES.items():
            for a in aliases:
                locations[a] = [canonical]
        for city in cities:
            locations.setdefault(normalize(city), [city])
        stored = {normalize(city): city for city in cities}
        for alias, targets in REGION_ALIASES.items():
            # "delhi" means the NCR cities plus any job actually stored as Delhi / New Delhi
            extra = [stored[name] for name in (alias, "delhi", "new delhi") if "delhi" in alias and name in stored]
            if alias in stored and stored[alias] not in extra:
                extra.append(stored[alias])
            locations[alias] = list(dict.fromkeys([*extra, *targets]))

        comp: dict[str, str] = {}
        for name in companies:
            spaced = _camel_split(name)
            for variant in (name, spaced, name.split()[0], spaced.split()[0]):
                key = normalize(variant)
                if key and (len(key) >= 4) and key not in STOPWORDS:
                    comp.setdefault(key, name)
            if normalize(name.split()[0]) == "harbor":
                comp.setdefault("harbour", name)

        skill_map: dict[str, str] = {}
        for canonical, aliases in SKILL_ALIASES.items():
            for a in aliases + [normalize(canonical)]:
                skill_map.setdefault(a, canonical)
        for s in skills:
            skill_map.setdefault(normalize(s), s)

        category_map: dict[str, str] = {}
        for category in categories or []:
            for variant in (category, category.replace("&", "and")):
                alias = normalize(variant)
                if alias:
                    category_map.setdefault(alias, category)

        words: set[str] = set()
        for text in role_texts:
            words.update(w for w in normalize(text).split() if w not in STOPWORDS and not _NUMERIC.fullmatch(w))
        return cls(locations=locations, companies=comp, skills=skill_map, role_words=words,
                   categories=category_map)

    @classmethod
    def from_db(cls, conn: sqlite3.Connection) -> "Vocab":
        return cls.build(
            companies=[r[0] for r in conn.execute("SELECT name FROM companies")],
            skills=[r[0] for r in conn.execute("SELECT DISTINCT skill FROM job_skills")],
            role_texts=[r[0] for r in conn.execute("SELECT role_text FROM jobs WHERE is_active = 1")],
            cities=[r[0] for r in conn.execute("SELECT DISTINCT location FROM jobs")],
            categories=[r[0] for r in conn.execute("SELECT DISTINCT category FROM jobs WHERE is_active = 1")],
        )


_VOCAB: Vocab | None = None


def refresh_vocab(conn: sqlite3.Connection) -> Vocab:
    global _VOCAB
    _VOCAB = Vocab.from_db(conn)
    return _VOCAB


def get_vocab() -> Vocab:
    if _VOCAB is None:
        from .db import connect

        conn = connect()
        try:
            return refresh_vocab(conn)
        finally:
            conn.close()
    return _VOCAB


# ------------------------------------------------------------ extractors
_NUM = r"(\d+(?:\.\d+)?)"
_LAKH = r"(?:lakhs?|lacs?|lacks?|lpa|l)\b"
_SAL_RANGE_UNIT = rf"(?:{_LAKH}|k|thousand)"
_MAX_WORDS = (r"not more than|no more than|no higher than|not above|not over|below|under|less than|lesser than|"
              r"up to|upto|maximum(?:\s+of)?|max|within|at most")
_MIN_WORDS = (r"not less than|no less than|not below|no lower than|not under|above|over|more than|greater than|"
              r"at least|atleast|minimum(?:\s+of)?|min|starting(?:\s+from|\s+at)?|from|upwards of|beyond|exceeding")
_SAL_KEY = r"(?:salary|salaries|package|ctc|pay|paying|pays|compensation|stipend|earning|income)"
_DIR = rf"(?:({_MIN_WORDS}|{_MAX_WORDS})\s+)?"

_SAL_MONTHLY_RANGE = re.compile(
    rf"(?:(?P<key>{_SAL_KEY})\s+(?:(?:of|is|range|(?:in\s+)?between|from)\s+)?)?"
    rf"(?:(?:in\s+)?between\s+|from\s+)?(?P<a>{_NUM})\s*(?P<ua>k|thousand)\s*(?:to|and|-)\s*"
    rf"(?P<b>{_NUM})\s*(?P<ub>k|thousand)\b(?:\s+(?:per month|a month|monthly|pm))?"
)
_SAL_MONTHLY = re.compile(
    rf"(?:{_SAL_KEY}\s+(?:of\s+|is\s+)?)?{_DIR}{_NUM}\s*(?:k|thousand)\b(?:\s+(?:rupees|rs|inr))?"
    rf"(?:\s+(?:per month|a month|monthly|pm))?(?:\s+{_SAL_KEY})?"
)
_SAL_MONTHLY_RAW = re.compile(
    rf"(?:{_SAL_KEY}\s+(?:of\s+|is\s+)?)?{_DIR}{_NUM}\s*(?:rupees|rs|inr)?\s+(?:per month|a month|monthly)\b"
)
_SAL_RANGE = re.compile(
    rf"(?:(?P<key>{_SAL_KEY})\s+(?:(?:of|is|range|(?:in\s+)?between|from)\s+)?)?"
    rf"(?:(?:in\s+)?between\s+|from\s+)?(?P<a>{_NUM})\s*(?P<ua>{_SAL_RANGE_UNIT})?\s*(?:to|and|-)\s*"
    rf"(?P<b>{_NUM})\s*(?P<ub>{_SAL_RANGE_UNIT})?(?:\s+per annum)?(?:\s+{_SAL_KEY})?"
)
_SAL_DIR = re.compile(
    rf"(?:{_SAL_KEY}\s+(?:of\s+|is\s+|should be\s+)?)?{_DIR}{_NUM}\s*(\+|plus)?\s*{_LAKH}(?:\s+per annum)?"
    rf"(\s+(?:and above|or more|or above|plus|and more|or less|and below|or below))?(?:\s+{_SAL_KEY})?"
)
_SAL_KEYNUM = re.compile(
    rf"{_SAL_KEY}\s+(?:of\s+|is\s+|should be\s+|around\s+)?{_DIR}{_NUM}\b"
    r"(?!\s*(?:\+\s*)?(?:years?|yrs?|yr|days?|weeks?|months?))"
)
_MAX_RE = re.compile(rf"^(?:{_MAX_WORDS})$")


def _is_max(word: str | None, tail: str | None = None) -> bool:
    if word and _MAX_RE.match(word):
        return True
    return bool(tail and re.search(r"less|below", tail))


def _salary(t: str, f: dict) -> str:
    for pattern, conversion in (
        (_SAL_MONTHLY_RANGE, lambda value, unit: round(value * 12 / 100, 2)),
        (_SAL_RANGE, lambda value, unit: round(value * 12 / 100, 2)
         if unit and unit.lower() in {"k", "thousand"} else value),
    ):
        m = pattern.search(t)
        if not m:
            continue
        if pattern is _SAL_RANGE and not (m.group("key") or m.group("ua") or m.group("ub")):
            continue
        a, b = sorted((
            conversion(float(m.group("a")), m.group("ua")),
            conversion(float(m.group("b")), m.group("ub")),
        ))
        before = t[:m.start()]
        negation = re.search(
            r"\b(?:not(?!\s+only\b)|no|without|avoid(?:ing)?|exclude(?:d|ing)?|except|"
            r"don\s+t\s+(?:want|need|show|include)|do not\s+(?:want|need|show|include))\s+"
            r"(?:(?:jobs?|roles?|positions?|openings?|vacancies|with|for|the|any|salary|pay|package|ctc)\s+)*$",
            before,
        )
        if negation:
            f.setdefault("exclude_salary_ranges", []).append({"min": a, "max": b})
            return t[:negation.start()] + " " + t[m.end():]
        f["min_salary"], f["max_salary"] = a, b
        return t[:m.start()] + " " + t[m.end():]
    for pattern, monthly in ((_SAL_MONTHLY, "k"), (_SAL_MONTHLY_RAW, "raw"), (_SAL_DIR, None), (_SAL_KEYNUM, "key")):
        m = pattern.search(t)
        if not m:
            continue
        value = float(m.group(2))
        if monthly == "k":
            value = round(value * 12 / 100, 2)
        elif monthly == "raw":
            value = round(value * 12 / 100000, 2)
        elif monthly == "key" and value >= 10000:
            value = round(value / 100000, 2)
        tail = m.group(4) if pattern is _SAL_DIR else None
        f["max_salary" if _is_max(m.group(1), tail) else "min_salary"] = value
        return t[: m.start()] + " " + t[m.end():]
    return t


_EXP_UNIT = r"(?:years?|yrs?|yr)"
_EXP_TAIL = r"(?:\s+(?:of\s+)?(?:work\s+|relevant\s+|total\s+)?(?:experience|exp|experienced))?"
_EXP_FRESHER = re.compile(
    r"\b(?:freshers?|fresh graduates?|freshly graduated|entry level|no experience|zero experience|0 experience|"
    r"without experience|recent graduates?|beginners?|just graduated)\b"
)
_EXP_RANGE = re.compile(
    rf"(?:(?:with|having|have|has|of)\s+)?(?:between\s+|from\s+)?{_NUM}\s*(?:to|and|-|or)\s*{_NUM}\s*\+?\s*{_EXP_UNIT}\b{_EXP_TAIL}"
)
_EXP_SINGLE = re.compile(
    rf"(?:(?:with|having|have|has|of|i have|i ve)\s+)?(?:(?:about|around|over|more than|at least|atleast|minimum|min|"
    rf"nearly|almost|approximately)\s+)?{_NUM}\s*(?:\+|plus)?\s*{_EXP_UNIT}\b{_EXP_TAIL}"
)
_EXP_KEY = re.compile(rf"\b(?:experience|exp)\s+(?:of\s+|is\s+|level\s+)?{_NUM}\b(?:\s*(?:\+|plus))?(?:\s*{_EXP_UNIT})?")


def _experience(t: str, f: dict) -> str:
    m = _EXP_FRESHER.search(t)
    if m:
        f["experience"] = 0.0
        return t[: m.start()] + " " + t[m.end():]
    m = _EXP_RANGE.search(t)
    if m:
        a, b = sorted((float(m.group(1)), float(m.group(2))))
        f["experience"], f["experience_max"] = a, b
        return t[: m.start()] + " " + t[m.end():]
    for pattern in (_EXP_SINGLE, _EXP_KEY):
        m = pattern.search(t)
        if m:
            f["experience"] = float(m.group(1))
            return t[: m.start()] + " " + t[m.end():]
    return t


_POSTED = [
    (re.compile(r"\b(?:posted\s+)?(?:in\s+)?(?:the\s+)?(?:last|past|previous|within)\s+(?:the\s+)?(\d+)\s+(days?|weeks?|months?)\b"),
     lambda m: int(m.group(1)) * {"d": 1, "w": 7, "m": 30}[m.group(2)[0]]),
    (re.compile(r"\b(?:posted\s+)?(?:today|in the (?:last|past) 24 hours|(?:last|past) 24 hours|since yesterday)\b"), lambda m: 1),
    (re.compile(r"\b(?:posted\s+)?yesterday\b"), lambda m: 2),
    (re.compile(r"\b(?:posted\s+)?(?:in\s+)?(?:the\s+)?(?:this|last|past)\s+week\b"), lambda m: 7),
    (re.compile(r"\b(?:posted\s+)?(?:in\s+)?(?:the\s+)?(?:this|last|past)\s+month\b"), lambda m: 30),
    (re.compile(r"\b(?:posted\s+)?(?:in\s+)?(?:the\s+)?(?:last|past)\s+(?:few|couple of)\s+days\b"), lambda m: 3),
]


def _posted(t: str, f: dict) -> str:
    for pattern, days in _POSTED:
        m = pattern.search(t)
        if m:
            f["posted_within"] = min(365, max(1, days(m)))
            return t[: m.start()] + " " + t[m.end():]
    return t


_ROLE_NEGATION = re.compile(
    r"\b(?:but\s+)?(?:not(?!\s+only\b)|no|without|avoid(?:ing)?|exclud(?:e|ed|es|ing)|except|non|other than|apart from|"
    r"anything but|rather than|minus|"
    r"don\s+t\s+(?:want|need|show|include)|do not\s+(?:want|need|show|include)|not interested in)\s+"
)
_ROLE_NEGATION_BOUNDARY = re.compile(
    r"\b(?:jobs?|roles?|positions?|openings?|vacancies|opportunities|but|however|instead|in|at|near|with|for)\b"
)


def _excluded_roles(t: str, f: dict, v: Vocab) -> str:
    exclusions: list[str] = []
    spans: list[tuple[int, int]] = []
    negations = list(_ROLE_NEGATION.finditer(t))
    for index, match in enumerate(negations):
        tail_end = negations[index + 1].start() if index + 1 < len(negations) else len(t)
        tail = t[match.end():tail_end]
        skipped = re.match(r"(?:(?:a|an|the|only|any|all|in)\s+)+", tail)
        phrase_start = skipped.end() if skipped else 0
        phrase = tail[phrase_start:]
        boundary = _ROLE_NEGATION_BOUNDARY.search(phrase)
        role_text = phrase[:boundary.start()] if boundary else phrase
        for pattern, replacement in ROLE_SYNONYMS:
            role_text = pattern.sub(replacement, role_text)
        role_words = []
        for token in role_text.split():
            if token in STOPWORDS or _NUMERIC.fullmatch(token):
                continue
            candidate = token if token in v.role_words else stem(token) if stem(token) in v.role_words else None
            if candidate and candidate not in role_words:
                role_words.append(candidate)
        if not role_words:
            continue
        exclusion = " ".join(role_words)
        if exclusion not in exclusions:
            exclusions.append(exclusion)
        end = match.end() + phrase_start + (boundary.start() if boundary else len(phrase))
        spans.append((match.start(), end))
    if not exclusions:
        return t
    f["exclude_role"] = list(dict.fromkeys([*f.get("exclude_role", []), *exclusions]))
    for start, end in reversed(spans):
        t = t[:start] + " " + t[end:]
    return t


# ------------------------------------------------------------ responsibilities ("jobs where I will build dashboards")
_DUTY_VERB = (r"(?:work(?:ing)?\s+on|do(?:ing)?|build(?:ing)?|handl(?:e|ing)|manag(?:e|ing)|creat(?:e|ing)|design(?:ing)?"
              r"|develop(?:ing)?|writ(?:e|ing)|lead(?:ing)?|analy[sz](?:e|ing)|maintain(?:ing)?|test(?:ing)?|run(?:ning)?"
              r"|be\s+responsible\s+for|be\s+doing|deal(?:ing)?\s+with|take\s+care\s+of)")
_DUTY_POSITIVE = re.compile(
    r"\b(?:where|in which)\s+(?:i|you|we|one)\s+(?:will|would|can|get to|have to|need to|must|ll)?\s*" + _DUTY_VERB + r"\s+"
    r"|\b(?:that|which)\s+(?:involve|involves|include|includes|require you to|requires you to|need you to|are about|is about"
    r"|focus on|focuses on|deal with|deals with)\s+"
    r"|\b(?:involving|responsible for|focused on|focusing on)\s+"
    r"|\bwith\s+(?:responsibilit(?:y|ies)|duties|tasks|work)\s+(?:like|of|such as|including|in|on|around|related to)\s+"
    r"|\b(?:roles?\s+and\s+)?responsibilit(?:y|ies)\s+(?:like|of|such as|include|including|in|on|around|is|are)\s+"
    r"|\bduties\s+(?:like|of|such as|include|including|in|on|around)\s+"
)
_DUTY_NEGATIVE = re.compile(
    r"\b(?:that|which)\s+(?:don t|do not|doesn t|does not|dont|doesnt)\s+(?:involve|include|require|need)\s+"
    r"|\bnot\s+involving\s+"
    r"|\bwithout\s+(?:any\s+)?(?:responsibilit(?:y|ies)|duties|tasks|work)\s+(?:like|of|such as|in|on|around)\s+"
    r"|\bno\s+(?:responsibilit(?:y|ies)|duties)\s+(?:like|of|in|on|around)\s+"
    r"|\bwhere\s+(?:i|you)\s+(?:won t|will not|don t|do not)\s+(?:have to\s+)?" + _DUTY_VERB + r"\s+"
)
_DUTY_END = re.compile(r"\s+(?:paying|salary|salaries|package|above|below|under|over|between|but|remote|hybrid|on site|onsite"
                       r"|full time|part time|internships?|for\s+\d|with\s+\d|and\s+(?:not|no|without|in|paying|remote)"
                       r"|that|which|who|posted|sorted|sort)\b")
_DUTY_FILLER = {"a", "an", "the", "some", "any", "of", "on", "with", "and", "or", "to", "for", "things", "stuff", "work",
                "tasks", "job", "jobs", "role", "roles", "build", "create", "do", "make", "handle", "develop", "write",
                "use", "using", "doing", "working", "lot", "lots", "daily", "day", "basis", "like", "such", "as", "my", "me"}


def _duties(t: str, f: dict, v: Vocab) -> str:
    for pattern, key in ((_DUTY_NEGATIVE, "exclude_duty"), (_DUTY_POSITIVE, "duty")):
        while True:
            m = pattern.search(t)
            if not m:
                break
            rest = t[m.end():]
            end = _DUTY_END.search(rest)
            cut = end.start() if end else len(rest)
            if v.locations:  # stop before "in Hyderabad" so the city stays a location filter
                for city in v.location_re.finditer(rest[:cut]):
                    prep = re.search(r"\s+(?:in|at|near|around|from)\s*$", rest[:city.start()])
                    if prep:
                        cut = prep.start()
                        break
            words = [w for w in rest[:cut].split() if w not in _DUTY_FILLER][:6]
            phrase = " ".join(words)
            if phrase:
                f[key] = list(dict.fromkeys([*f.get(key, []), phrase]))
            t = t[:m.start()] + " " + rest[cut:]
    return t


_WORK_MODE_ALIASES = {
    "remote": "Remote", "remotely": "Remote", "work from home": "Remote", "from home": "Remote",
    "work from anywhere": "Remote", "wfh": "Remote",
    "hybrid": "Hybrid", "on site": "On-site", "onsite": "On-site", "in office": "On-site",
    "office": "On-site", "at the office": "On-site", "office based": "On-site", "work from office": "On-site",
}
_JOB_TYPE_ALIASES = {
    "full time": "Full-time", "fulltime": "Full-time", "permanent": "Full-time",
    "part time": "Part-time", "parttime": "Part-time",
    "contract": "Contract", "contractual": "Contract", "freelance": "Contract", "temporary": "Contract",
    "internship": "Internship", "internships": "Internship", "intern": "Internship", "interns": "Internship",
    "trainee": "Internship", "trainees": "Internship", "traineeship": "Internship", "traineeships": "Internship",
    "contracts": "Contract",
}
_LEVEL_ALIASES = {
    "senior": "Senior", "sr": "Senior", "junior": "Entry", "jr": "Entry", "entry": "Entry", "entry level": "Entry",
    "mid level": "Mid", "intermediate": "Mid", "mid": "Mid", "lead": "Lead", "principal": "Lead", "staff": "Lead",
}
_EXCLUSION_GAP = re.compile(
    r"[\s,]*(?:(?:and|or)\s+)?(?:(?:[a-z]+\s+){1,2}(?:and|or)\s+)?"  # "excluding sales and marketing": skip an unknown word
    r"(?:(?:a|an|the|any|all|only|jobs?|roles?|positions?|openings?|vacancies|"
    r"opportunities|type|mode|category|in|at|near|from|of|with|to|for|me|requiring|requires|required|"
    r"using|need|needs)\s+)*"
)


def _excluded_facets(t: str, f: dict, v: Vocab) -> str:
    aliases: dict[str, list[tuple[str, str]]] = {}

    def add(alias: str, key: str, value: str) -> None:
        aliases.setdefault(alias, []).append((key, value))

    for alias, values in v.locations.items():
        for value in values:
            add(alias, "exclude_location", value)
    for alias, value in v.skills.items():
        add(alias, "exclude_skills", value)
    for alias, value in v.categories.items():
        add(alias, "exclude_category", value)
    for alias, value in _WORK_MODE_ALIASES.items():
        add(alias, "exclude_work_mode", value)
    for alias, value in _JOB_TYPE_ALIASES.items():
        add(alias, "exclude_job_type", value)
    for alias, value in _LEVEL_ALIASES.items():
        add(alias, "exclude_level", value)
    if not aliases:
        return t

    alias_re = _alternation(list(aliases))
    exclusions: dict[str, list[str]] = {}
    spans: list[tuple[int, int]] = []
    negations = list(_ROLE_NEGATION.finditer(t))
    for index, negation in enumerate(negations):
        tail_end = negations[index + 1].start() if index + 1 < len(negations) else len(t)
        tail = t[negation.end():tail_end]
        cursor = 0
        matched: list[re.Match] = []
        for match in alias_re.finditer(tail):
            gap = tail[cursor:match.start()]
            allowed = (
                re.fullmatch(r"[\s,]*(?:(?:and|or)\s+)?[\s,]*", gap)
                if matched else _EXCLUSION_GAP.fullmatch(gap)
            )
            if not allowed:
                break
            matched_alias = match.group(1)
            if any(key == "exclude_skills" for key, _ in aliases[matched_alias]):
                # "not java developer" is a role; "not java and python" is two skills: only the very next
                # word decides, and it must be a role word that is not itself a skill
                following = tail[match.end():].split()
                nxt = following[0] if following else ""
                if nxt and nxt not in STOPWORDS and (nxt in v.role_words or stem(nxt) in v.role_words) \
                        and nxt not in v.skills:
                    break
            matched.append(match)
            cursor = match.end()
        if not matched:
            continue
        for match in matched:
            for key, value in aliases[match.group(1)]:
                exclusions.setdefault(key, [])
                if value not in exclusions[key]:
                    exclusions[key].append(value)
        spans.append((negation.start(), negation.end() + matched[-1].end()))

    if not exclusions:
        return t
    for key, values in exclusions.items():
        f[key] = list(dict.fromkeys([*f.get(key, []), *values]))
    for start, end in reversed(spans):
        t = t[:start] + " " + t[end:]
    return t


_SORTS = [
    (re.compile(r"\b(?:highest|best|top|high|most|better|maximum)\s+(?:paying|paid|salary|salaries|package|packages|pay)\b"
                r"|\bsort(?:ed)?\s+by\s+(?:salary|pay)\b|\bwell paid\b|\bhigh salary\b"), "salary_desc"),
    (re.compile(r"\b(?:lowest|least)\s+(?:paying|paid|salary|salaries|package)\b"), "salary_asc"),
    (re.compile(r"\b(?:latest|newest|most recent|recently posted|recent|fresh(?:ly)? posted|new)\b"
                r"|\bsort(?:ed)?\s+by\s+date\b"), "latest"),
]
WORK_MODES = [
    (re.compile(r"\b(?:fully\s+)?(?:remote(?:ly)?|work(?:ing)? from home|wfh|from home|work from anywhere)\b"), "Remote"),
    (re.compile(r"\bhybrid\b"), "Hybrid"),
    (re.compile(r"\b(?:on ?site|in office|work from office|from office|wfo|office based|at the office|office)\b"), "On-site"),
]
JOB_TYPES = [
    (re.compile(r"\b(?:full ?time|permanent|full timer)\b"), "Full-time"),
    (re.compile(r"\bpart ?time\b"), "Part-time"),
    (re.compile(r"\b(?:internships?|interns?|trainees?|traineeship)\b"), "Internship"),
    (re.compile(r"\b(?:contract(?:ual)?|freelance|freelancing|freelancer|temporary)\b"), "Contract"),
]
LEVEL_WORDS = [
    (re.compile(r"\b(?:senior|sr)\b"), "Senior"),
    (re.compile(r"\b(?:junior|jr)\b"), "Entry"),
    (re.compile(r"\b(?:lead|principal|staff)\b"), "Lead"),
    (re.compile(r"\b(?:mid ?level|mid senior|intermediate|mid)\b"), "Mid"),
]


_NOT_INCLUDED = re.compile(
    r"\bnot\s+(?:be\s+)?(?:included|includes|including|part|belonging|related|listed|present)"
    r"\s+(?:in|of|to|under|with)\s+(?:the\s+|these\s+|those\s+|this\s+|that\s+|any\s+)?"
    r"|\bnot\s+(?:under|within|among)\s+(?:the\s+|these\s+|those\s+|this\s+|that\s+|any\s+)?"
)


def _work_modes(t: str, f: dict) -> str:
    """One mode -> work_mode; two ("remote and hybrid") -> exclude the third."""
    found = list(dict.fromkeys(value for pattern, value in WORK_MODES if pattern.search(t)))
    for pattern, _ in WORK_MODES:
        t = pattern.sub(" ", t)
    if len(found) == 1:
        f.setdefault("work_mode", found[0])
    elif len(found) == 2 and "work_mode" not in f:
        rest = [m for m in ("On-site", "Hybrid", "Remote") if m not in found]
        f["exclude_work_mode"] = list(dict.fromkeys([*f.get("exclude_work_mode", []), *rest]))
    return t


def _first_of(t: str, f: dict, key: str, rules: list[tuple[re.Pattern, str]]) -> str:
    for pattern, value in rules:
        if pattern.search(t):
            f.setdefault(key, value)
            t = pattern.sub(" ", t)
    return t


def _locations(t: str, f: dict, v: Vocab) -> str:
    found: list[str] = list(f.get("location", []))

    def rep(m: re.Match) -> str:
        for city in v.locations[m.group(1)]:
            if city not in found:
                found.append(city)
        return " "

    t = v.location_re.sub(rep, t)
    if found:
        f["location"] = found
    return t


def _category(t: str, f: dict, v: Vocab) -> str:
    if not v.categories:
        return t
    for match in v.category_re.finditer(t):
        alias = match.group(1)
        if len(alias.split()) == 1:
            before, after = t[:match.start()], t[match.end():]
            explicit = re.search(r"\b(?:category|sector|field|industry)\b", before[-24:] + after[:24])
            job_context = re.search(r"\b(?:jobs?|roles?|positions?|openings?)\s+(?:in|for|from)\s+$", before)
            followed_by_jobs = re.match(r"\s+(?:jobs?|roles?|positions?|openings?)\b", after)
            if not (explicit or job_context or followed_by_jobs):
                continue
        f["category"] = v.categories[alias]
        return t[:match.start()] + " " + t[match.end():]
    return t


def _company(t: str, f: dict, v: Vocab) -> str:
    m = v.company_re.search(t)
    if m:
        f["company"] = v.companies[m.group(1)]
        t = v.company_re.sub(" ", t)
    return t


def _skills(t: str, f: dict, v: Vocab) -> str:
    found: list[str] = list(f.get("skills", []))

    def rep(m: re.Match) -> str:
        skill = v.skills[m.group(1)]
        if skill not in found:
            found.append(skill)
        return " "

    t = v.skill_re.sub(rep, t)
    if found:
        f["skills"] = found
    return t


def _close(word: str, options: dict[str, str] | list[str], cutoff: float) -> str | None:
    match = difflib.get_close_matches(word, list(options), n=1, cutoff=cutoff)
    return match[0] if match else None


def _role(t: str, f: dict, v: Vocab, res: "ParseResult") -> None:
    for pattern, replacement in ROLE_SYNONYMS:
        t = pattern.sub(replacement, t)
    kept: list[str] = []
    for tok in t.split():
        if tok in STOPWORDS or _NUMERIC.fullmatch(tok):
            continue
        cand = tok if tok in v.role_words else (stem(tok) if stem(tok) in v.role_words else None)
        if cand is None and len(tok) >= 4:
            # typo tolerance for typed input ("hyderbad", "pyhton", "analist")
            city = _close(tok, v.location_words, 0.84)
            if city:
                f.setdefault("location", [])
                for c in v.location_words[city]:
                    if c not in f["location"]:
                        f["location"].append(c)
                continue
            skill = _close(tok, v.skill_words, 0.86)
            if skill:
                f.setdefault("skills", [])
                if v.skill_words[skill] not in f["skills"]:
                    f["skills"].append(v.skill_words[skill])
                continue
            company = _close(tok, v.company_words, 0.84)
            if company and "company" not in f:
                f["company"] = v.company_words[company]
                continue
            cand = _close(tok, v.role_list, 0.8)
        if cand:
            if cand not in kept:
                kept.append(cand)
        else:
            res.ignored.append(tok)
    if kept:
        f["role"] = " ".join(kept)


@dataclass
class ParseResult:
    filters: dict = field(default_factory=dict)
    ignored: list[str] = field(default_factory=list)


def parse(text: str, vocab: Vocab | None = None, prepared: bool = False) -> ParseResult:
    """Extract job filters from one sentence."""
    v = vocab or get_vocab()
    t = f" {text if prepared else prepare(text)} "
    t = _NOT_INCLUDED.sub(" not ", t)  # "not included in developer role" -> "not developer role"
    res = ParseResult()
    f = res.filters
    t = _salary(t, f)
    t = _experience(t, f)
    t = _posted(t, f)
    t = _duties(t, f, v)
    t = _excluded_facets(t, f, v)
    t = _excluded_roles(t, f, v)
    t = _locations(t, f, v)          # before sort, so "new delhi" is a place
    t = _first_of(t, f, "sort", _SORTS)
    t = _work_modes(t, f)
    t = _first_of(t, f, "job_type", JOB_TYPES)
    t = _first_of(t, f, "level", LEVEL_WORDS)
    t = _category(t, f, v)          # before skills: "data and AI category" is a category, not the AI skill
    t = _company(t, f, v)
    t = _skills(t, f, v)
    _role(t, f, v, res)
    return res
