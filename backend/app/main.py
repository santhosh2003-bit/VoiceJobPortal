"""VoiceHire API.

Run (from the backend folder):  uvicorn app.main:app --reload --port 8000
Docs:                            http://127.0.0.1:8000/docs
"""
from __future__ import annotations

import re
import json
import sqlite3
from contextlib import asynccontextmanager
from typing import Any, Literal

from fastapi import Depends, FastAPI, HTTPException, Query, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import ai, assistant, info, interview, nlp, recommendations, resume as resume_service, stt
from . import jobs as repo
from .config import CORS_ORIGINS, FRONTEND_DIST
from .db import connect, get_db, init_db
from .security import create_token, decode_token, hash_password, verify_password


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    conn = connect()
    try:
        nlp.refresh_vocab(conn)
        stt.refresh_dictionary(conn)
    finally:
        conn.close()
    yield


app = FastAPI(
    title="VoiceHire API",
    version="1.0.0",
    description="Job portal API with a voice assistant that turns spoken sentences into job filters.",
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware, allow_origins=CORS_ORIGINS, allow_methods=["*"], allow_headers=["*"],
    expose_headers=["X-Resume-Id"],
)

_bearer = HTTPBearer(auto_error=False)
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


# ------------------------------------------------------------ models
class RegisterIn(BaseModel):
    name: str = Field(..., min_length=2, max_length=60)
    email: str = Field(..., max_length=120)
    password: str = Field(..., min_length=6, max_length=128)


class LoginIn(BaseModel):
    email: str = Field(..., max_length=120)
    password: str = Field(..., max_length=128)


class ConversationTurn(BaseModel):
    role: Literal["user", "assistant"]
    text: str = Field(..., max_length=500)

class AssistantIn(BaseModel):
    text: str = Field(..., max_length=500, description="What the user said (speech-to-text result)")
    filters: dict[str, Any] | None = Field(None, description="Filters currently applied in the UI")
    result_ids: list[int] = Field(default_factory=list, max_length=200, description="Job ids in on-screen order")
    current_job_id: int | None = Field(None, description="Job open in the detail panel, if any")
    history: list[ConversationTurn] = Field(
        default_factory=list, max_length=12,
        description="Recent user and assistant turns used to resolve short follow-up replies",
    )
    voice: bool = Field(False, description="Whether this request came from speech input")
    interpreted: bool = Field(False, description="Text is already an AI-rewritten command; don't rewrite again")


class InterpretIn(BaseModel):
    text: str = Field(..., max_length=500)
    page: str = Field("Find jobs", max_length=40, description="Find jobs, Applied, Profile or My resumes")
    last_reply: str = Field("", max_length=500)
    open_job: str | None = Field(None, max_length=200)
    result_count: int = Field(0, ge=0, le=1000)


class ResumeProfileIn(BaseModel):
    full_name: str = Field("", max_length=160)
    email: str = Field("", max_length=160)
    phone: str = Field("", max_length=80)
    location: str = Field("", max_length=160)
    linkedin: str = Field("", max_length=300)
    github: str = Field("", max_length=300)
    portfolio: str = Field("", max_length=300)
    education: str = Field("", max_length=3000)
    skills: str = Field("", max_length=6000)
    experience: str = Field("", max_length=12000)
    projects: str = Field("", max_length=12000)


class JobFeedbackIn(BaseModel):
    rating: Literal[-1, 1] = Field(..., description="1 = good fit, -1 = not for me")


class ApplyIn(BaseModel):
    resume_id: int | None = Field(None, ge=1)


class ParseIn(BaseModel):
    text: str = Field(..., max_length=500)


class TranscribeIn(BaseModel):
    audio: str = Field(..., max_length=12_000_000, description="Base64 16 kHz mono 16-bit PCM WAV")
    language: str | None = Field("en", max_length=10, description="e.g. en or en-IN; empty = auto-detect")


# ------------------------------------------------------------ auth
def current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(_bearer),
    conn: sqlite3.Connection = Depends(get_db),
) -> dict:
    payload = decode_token(creds.credentials) if creds else None
    if not payload:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Please sign in again.")
    row = conn.execute("SELECT id, name, email FROM users WHERE id = ?", (int(payload["sub"]),)).fetchone()
    if not row:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Please sign in again.")
    return dict(row)


def _session(user: dict) -> dict:
    return {"token": create_token(user["id"], user["name"]), "user": {k: user[k] for k in ("id", "name", "email")}}


@app.get("/api/health", tags=["system"])
def health() -> dict:
    return {"status": "ok"}


@app.post("/api/auth/register", tags=["auth"], status_code=201)
def register(body: RegisterIn, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    email = body.email.strip().lower()
    if not _EMAIL_RE.match(email):
        raise HTTPException(422, "Please enter a valid email address.")
    try:
        cur = conn.execute(
            "INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?) RETURNING id",
            (body.name.strip(), email, hash_password(body.password)),
        )
        user_id = cur.fetchone()[0]  # read RETURNING before commit: SQLite refuses to commit an unfinished statement
        conn.commit()
    except sqlite3.IntegrityError:
        raise HTTPException(409, "An account with this email already exists.") from None
    except Exception as exc:
        from psycopg2 import IntegrityError
        if isinstance(exc, IntegrityError):
            raise HTTPException(409, "An account with this email already exists.") from None
        raise
    return _session({"id": user_id, "name": body.name.strip(), "email": email})


@app.post("/api/auth/login", tags=["auth"])
def login(body: LoginIn, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    row = conn.execute(
        "SELECT id, name, email, password_hash FROM users WHERE email = ?", (body.email.strip().lower(),)
    ).fetchone()
    if not row or not verify_password(body.password, row["password_hash"]):
        raise HTTPException(401, "Invalid email or password.")
    return _session(dict(row))


@app.get("/api/auth/me", tags=["auth"])
def me(user: dict = Depends(current_user)) -> dict:
    return user


# ------------------------------------------------------------ jobs
@app.get("/api/meta", tags=["jobs"])
def meta(_: dict = Depends(current_user), conn: sqlite3.Connection = Depends(get_db)) -> dict:
    return repo.meta(conn)


@app.get("/api/jobs", tags=["jobs"])
def list_jobs(
    q: str | None = Query(None, description="Keyword: title, company, category or skill"),
    role: str | None = Query(None, description="Role words matched against title and category"),
    exclude_role: str | None = Query(None, description="Comma-separated role terms to exclude"),
    category: str | None = None,
    exclude_category: str | None = Query(None, description="Comma-separated categories to exclude"),
    location: str | None = Query(None, description="Comma-separated cities"),
    exclude_location: str | None = Query(None, description="Comma-separated cities to exclude"),
    work_mode: str | None = Query(None, description="On-site, Hybrid or Remote"),
    exclude_work_mode: str | None = Query(None, description="Comma-separated work modes to exclude"),
    job_type: str | None = Query(None, description="Full-time, Part-time, Contract or Internship"),
    exclude_job_type: str | None = Query(None, description="Comma-separated job types to exclude"),
    level: str | None = None,
    exclude_level: str | None = Query(None, description="Comma-separated seniority levels to exclude"),
    experience: float | None = Query(None, ge=0, le=40, description="Years of experience the candidate has"),
    experience_max: float | None = Query(None, ge=0, le=40),
    min_salary: float | None = Query(None, ge=0, le=500, description="Lakhs per annum"),
    max_salary: float | None = Query(None, ge=0, le=500),
    exclude_salary_ranges: str | None = Query(None, description="JSON array of salary ranges to exclude"),
    skills: str | None = Query(None, description="Comma-separated skills (all must match)"),
    exclude_skills: str | None = Query(None, description="Comma-separated skills to exclude"),
    company: str | None = None,
    duty: str | None = Query(None, description="Comma-separated phrases that must appear in responsibilities"),
    exclude_duty: str | None = Query(None, description="Comma-separated responsibility phrases to exclude"),
    posted_within: int | None = Query(None, ge=1, le=365, description="Days"),
    sort: str | None = Query(None, description="relevance, latest, salary_desc or salary_asc"),
    limit: int = Query(100, ge=1, le=200),
    user: dict = Depends(current_user),
    conn: sqlite3.Connection = Depends(get_db),
) -> dict:
    try:
        salary_ranges = json.loads(exclude_salary_ranges) if exclude_salary_ranges else None
    except json.JSONDecodeError:
        raise HTTPException(422, "exclude_salary_ranges must be a JSON array") from None
    if salary_ranges is not None and not isinstance(salary_ranges, list):
        raise HTTPException(422, "exclude_salary_ranges must be a JSON array")
    f = repo.clean_filters(dict(
        q=q, role=role, exclude_role=exclude_role, category=category, exclude_category=exclude_category,
        location=location, exclude_location=exclude_location, work_mode=work_mode,
        exclude_work_mode=exclude_work_mode, job_type=job_type, exclude_job_type=exclude_job_type,
        exclude_level=exclude_level,
        level=level, experience=experience, experience_max=experience_max, min_salary=min_salary,
        max_salary=max_salary, exclude_salary_ranges=salary_ranges, skills=skills,
        exclude_skills=exclude_skills, company=company, duty=duty, exclude_duty=exclude_duty,
        posted_within=posted_within, sort=sort,
    ))
    total, found = repo.search_jobs(conn, f, user["id"], limit)
    return {"total": total, "jobs": found, "filters": f}


@app.get("/api/jobs/{job_id}", tags=["jobs"])
def job_detail(job_id: int, user: dict = Depends(current_user), conn: sqlite3.Connection = Depends(get_db)) -> dict:
    job = repo.get_job(conn, job_id, user["id"])
    if not job:
        raise HTTPException(404, "Job not found.")
    return job


@app.post("/api/jobs/{job_id}/apply", tags=["applications"])
def apply_job(job_id: int, body: ApplyIn | None = None, user: dict = Depends(current_user),
              conn: sqlite3.Connection = Depends(get_db)) -> dict:
    if not repo.job_exists(conn, job_id):
        raise HTTPException(404, "Job not found.")
    resume_id = body.resume_id if body else None
    if resume_id is not None and not resume_service.saved_file(conn, user, resume_id):
        raise HTTPException(404, "Saved resume not found.")
    created = repo.apply(conn, user["id"], job_id, resume_id)
    return {"job_id": job_id, "applied": True, "already_applied": not created, "resume_id": resume_id}


@app.get("/api/applications", tags=["applications"])
def my_applications(user: dict = Depends(current_user), conn: sqlite3.Connection = Depends(get_db)) -> list[dict]:
    return repo.applications(conn, user["id"])


@app.get("/api/recommendations/status", tags=["recommendations"])
def recommendation_status(user: dict = Depends(current_user), conn: sqlite3.Connection = Depends(get_db)) -> dict:
    return recommendations.status(conn, user["id"])


@app.post("/api/jobs/{job_id}/feedback", tags=["recommendations"])
def job_feedback(job_id: int, body: JobFeedbackIn, user: dict = Depends(current_user),
                 conn: sqlite3.Connection = Depends(get_db)) -> dict:
    if not repo.job_exists(conn, job_id):
        raise HTTPException(404, "Job not found.")
    model_status = recommendations.save_feedback(conn, user["id"], job_id, body.rating)
    return {"job_id": job_id, "rating": body.rating, **model_status}


@app.get("/api/resume/profile", tags=["resume"])
def resume_profile(user: dict = Depends(current_user), conn: sqlite3.Connection = Depends(get_db)) -> dict:
    return resume_service.get_profile(conn, user)


@app.put("/api/resume/profile", tags=["resume"])
def update_resume_profile(body: ResumeProfileIn, user: dict = Depends(current_user),
                          conn: sqlite3.Connection = Depends(get_db)) -> dict:
    profile = resume_service.save_profile(conn, user, body.model_dump())
    recommendations.refresh_model(conn, user["id"])
    return profile


@app.post("/api/jobs/{job_id}/resume", tags=["resume"])
def generate_job_resume(job_id: int, user: dict = Depends(current_user),
                        conn: sqlite3.Connection = Depends(get_db)) -> FileResponse:
    try:
        path, filename, resume_id = resume_service.generate(conn, user, job_id)
    except ValueError as exc:
        print(f"Error generating resume for user {user['id']} and job {job_id}: {exc}",flush=True)
        raise HTTPException(409, str(exc)) from None
    except LookupError as exc:
        print(f"Error generating resume for user {user['id']} and job {job_id}: {exc}",flush=True)
        raise HTTPException(404, str(exc)) from None
    except RuntimeError as exc:
        print(f"Error generating resume for user {user['id']} and job {job_id}: {exc}",flush=True)
        raise HTTPException(503, str(exc)) from None
    return FileResponse(path, media_type="application/pdf", filename=filename,
                        headers={"X-Resume-Id": str(resume_id)})


@app.get("/api/resumes", tags=["resume"])
def saved_resumes(user: dict = Depends(current_user), conn: sqlite3.Connection = Depends(get_db)) -> list[dict]:
    """List only the signed-in user's generated resume PDFs."""
    return resume_service.list_saved(conn, user)


@app.get("/api/resumes/{resume_id}/download", tags=["resume"])
def download_saved_resume(resume_id: int, user: dict = Depends(current_user),
                          conn: sqlite3.Connection = Depends(get_db)) -> Response:
    try:
        saved = resume_service.saved_file(conn, user, resume_id)
    except RuntimeError as exc:
        raise HTTPException(502, str(exc)) from None
    if not saved:
        raise HTTPException(404, "Saved resume not found.")
    path_or_content, filename = saved
    if isinstance(path_or_content, bytes):
        return Response(
            content=path_or_content,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )
    return FileResponse(path_or_content, media_type="application/pdf", filename=filename)


# ------------------------------------------------------------ voice assistant
@app.post("/api/assistant", tags=["assistant"])
def ask_assistant(body: AssistantIn, user: dict = Depends(current_user),
                  conn: sqlite3.Connection = Depends(get_db)) -> dict:
    history = [turn.model_dump() for turn in body.history]
    return assistant.handle(
        conn, user, body.text, body.filters, body.result_ids, body.current_job_id, body.voice, history,
        interpreted=body.interpreted,
    )


class InterviewQuestionsIn(BaseModel):
    job_id: int | None = Field(None, description="Job to interview for (uses its skills and requirements)")
    role: str | None = Field(None, max_length=80, description="Any role, when no job is chosen")


class InterviewAnswerIn(BaseModel):
    role: str = Field("", max_length=80)
    question: str = Field(..., max_length=400)
    answer: str = Field(..., max_length=2000)
    key_points: list[str] = Field(default_factory=list, max_length=6)


@app.post("/api/interview/questions", tags=["interview"])
def interview_questions(body: InterviewQuestionsIn, user: dict = Depends(current_user),
                        conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """5 mock-interview questions for a job or role (Cohere when available, built-in otherwise)."""
    if body.job_id and not repo.job_exists(conn, body.job_id):
        raise HTTPException(404, "Job not found")
    return interview.questions(conn, user, body.job_id, body.role)


@app.post("/api/interview/evaluate", tags=["interview"])
def interview_evaluate(body: InterviewAnswerIn, _: dict = Depends(current_user)) -> dict:
    """Score one answer (1-5) with feedback, a correction and a model answer."""
    return interview.evaluate(body.role, body.question, body.answer, body.key_points)


@app.get("/api/info/news", tags=["assistant"])
def latest_news(topic: str | None = Query(None, max_length=60), _: dict = Depends(current_user)) -> dict:
    """Latest headlines for a topic (AI by default), ready to be spoken."""
    return info.news_speech(topic)


class PhraseIn(BaseModel):
    text: str = Field(..., max_length=1500)
    user_said: str = Field("", max_length=500)


@app.post("/api/assistant/phrase", tags=["assistant"])
def phrase_naturally(body: PhraseIn, _: dict = Depends(current_user)) -> dict:
    """Natural, human wording for a message the phone is about to speak (facts are checked, else unchanged)."""
    return {"text": ai.polish(body.text, "page", body.user_said)}


@app.post("/api/assistant/interpret", tags=["assistant"])
def interpret_command(body: InterpretIn, _: dict = Depends(current_user),
                      conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """Rewrite free speech into an app command with Cohere (used by pages whose commands run on the phone)."""
    result = ai.interpret(conn, body.text, {
        "page": body.page, "last_reply": body.last_reply, "open_job": body.open_job,
        "result_count": body.result_count,
    })
    if result is None:
        return {"available": False, "command": "", "target": "", "clarify": ""}
    return {"available": True, **result}


@app.get("/api/voice/config", tags=["voice"])
def voice_config(_: dict = Depends(current_user)) -> dict:
    """Which speech-to-text engine the browser should use."""
    available = stt.is_configured()
    return {"wispr_available": available, "default_provider": "wispr" if available else "browser"}


@app.post("/api/voice/transcribe", tags=["voice"])
def transcribe(body: TranscribeIn, _: dict = Depends(current_user)) -> dict:
    """Speech-to-text with Wispr Flow. The API key stays on the server."""
    language = (body.language or "").split("-")[0].lower()[:2] or None
    try:
        return stt.transcribe(body.audio, language=language)
    except stt.STTError as e:
        raise HTTPException(e.status, str(e)) from None


@app.post("/api/assistant/parse", tags=["assistant"])
def parse_only(body: ParseIn, _: dict = Depends(current_user)) -> dict:
    """Debug helper: shows which filters a sentence produces, without searching."""
    norm = nlp.prepare(body.text)
    result = nlp.parse(norm, prepared=True)
    return {"normalized": norm, "filters": result.filters, "ignored": result.ignored,
            "ordinal": nlp.find_ordinal(norm)}


# ------------------------------------------------------------ built frontend (production mode)
if FRONTEND_DIST.joinpath("index.html").exists():
    if FRONTEND_DIST.joinpath("assets").exists():
        app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa(full_path: str) -> FileResponse:
        if full_path.startswith("api/"):
            raise HTTPException(404, "Not found")
        root = FRONTEND_DIST.resolve()
        candidate = (root / full_path).resolve()
        if full_path and candidate.is_file() and root in candidate.parents:
            return FileResponse(candidate)
        return FileResponse(root / "index.html")
