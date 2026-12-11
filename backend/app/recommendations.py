"""Per-user hybrid job ranking with a confidence-gated pairwise model.

The model learns only from explicit good-fit / not-for-me ratings. Until a user
has enough examples of both classes, search order stays grounded in query and
resume-profile matches. No score is presented as an application probability.
"""
from __future__ import annotations

import json
import collections
import math
import re
from typing import Any

from .textnorm import normalize, search_tokens

MIN_LABELS_PER_CLASS = 8
MODEL_VERSION = 1
FEATURES = (
    "profile_skill_match", "profile_role_match",
    "liked_skill_similarity", "disliked_skill_similarity",
    "liked_category_affinity", "disliked_category_affinity",
    "liked_location_affinity", "disliked_location_affinity",
    "liked_mode_affinity", "disliked_mode_affinity",
)


def _tokens(text: str) -> set[str]:
    return {token for token in search_tokens(normalize(text)) if len(token) > 1}


def _profile(conn: Any, user_id: int) -> tuple[set[str], set[str]]:
    row = conn.execute("SELECT profile_json FROM resume_profiles WHERE user_id = ?", (user_id,)).fetchone()
    if not row:
        return set(), set()
    try:
        data = json.loads(row["profile_json"])
    except (TypeError, json.JSONDecodeError):
        return set(), set()
    skills = {
        normalize(item).strip()
        for item in re.split(r"[,;\n]+", str(data.get("skills", "")))
        if normalize(item).strip()
    }
    text = " ".join(str(data.get(k, "")) for k in ("experience", "projects", "education"))
    return skills, _tokens(text)


def _profile_text(conn: Any, user_id: int) -> str:
    """Return only user-provided resume facts for content matching."""
    row = conn.execute("SELECT profile_json FROM resume_profiles WHERE user_id = ?", (user_id,)).fetchone()
    if not row:
        return ""
    try:
        data = json.loads(row["profile_json"])
    except (TypeError, json.JSONDecodeError):
        return ""
    return " ".join(str(data.get(key, "")) for key in ("skills", "experience", "projects", "education"))


def _tfidf_profile_scores(conn: Any, user_id: int, jobs: list[dict]) -> dict[int, float]:
    """Cosine similarity between a user's resume facts and each candidate job.

    IDF is calculated over the current candidate set plus the profile. This is
    deliberately a content relevance signal, not a hiring-probability estimate.
    """
    profile_text = _profile_text(conn, user_id)
    ids = [int(job["id"]) for job in jobs]
    if not profile_text or not ids:
        return {}
    placeholders = ",".join("?" for _ in ids)
    rows = conn.execute(
        f"SELECT id, title, category, description "
        f"FROM jobs WHERE id IN ({placeholders})", ids,
    ).fetchall()
    point_rows = conn.execute(
        f"SELECT job_id, text FROM job_points WHERE job_id IN ({placeholders}) "
        "AND kind IN ('responsibility', 'requirement', 'nice_to_have')", ids,
    ).fetchall()
    points_by_id: dict[int, list[str]] = {job_id: [] for job_id in ids}
    for row in point_rows:
        points_by_id[int(row["job_id"])].append(str(row["text"]))
    skills_by_id: dict[int, list[str]] = {job_id: [] for job_id in ids}
    skill_rows = conn.execute(
        f"SELECT job_id, skill FROM job_skills WHERE job_id IN ({placeholders})", ids,
    ).fetchall()
    for row in skill_rows:
        skills_by_id[int(row["job_id"])].append(str(row["skill"]))
    documents: dict[int, str] = {}
    for row in rows:
        job_id = int(row["id"])
        documents[job_id] = " ".join(str(row[key] or "") for key in
                                      ("title", "category", "description")) \
                            + " " + " ".join(points_by_id[job_id]) \
                            + " " + " ".join(skills_by_id[job_id])

    def counts(text: str) -> collections.Counter[str]:
        return collections.Counter(token for token in search_tokens(text) if len(token) > 1)

    profile_counts = counts(profile_text)
    doc_counts = {job_id: counts(documents.get(job_id, "")) for job_id in ids}
    all_docs = [profile_counts, *doc_counts.values()]
    df: collections.Counter[str] = collections.Counter()
    for doc in all_docs:
        df.update(doc.keys())
    total_docs = len(all_docs)
    idf = {term: math.log((1 + total_docs) / (1 + frequency)) + 1 for term, frequency in df.items()}

    def vector(doc: collections.Counter[str]) -> dict[str, float]:
        return {term: (1 + math.log(freq)) * idf[term] for term, freq in doc.items()}

    profile_vector = vector(profile_counts)
    profile_norm = math.sqrt(sum(value * value for value in profile_vector.values()))
    if not profile_norm:
        return {}
    scores: dict[int, float] = {}
    for job_id, doc in doc_counts.items():
        job_vector = vector(doc)
        job_norm = math.sqrt(sum(value * value for value in job_vector.values()))
        dot = sum(value * job_vector.get(term, 0.0) for term, value in profile_vector.items())
        scores[job_id] = dot / (profile_norm * job_norm) if job_norm else 0.0
    return scores


def _history(conn: Any, user_id: int) -> list[dict]:
    rows = conn.execute(
        "SELECT f.job_id, f.rating, j.title, j.category, c.name AS company, j.location, j.work_mode "
        "FROM job_feedback f JOIN jobs j ON j.id = f.job_id JOIN companies c ON c.id = j.company_id "
        "WHERE f.user_id = ? AND j.is_active = 1 ORDER BY f.updated_at DESC, f.job_id DESC LIMIT 200",
        (user_id,),
    ).fetchall()
    items = [dict(row) for row in rows]
    ids = [int(item["job_id"]) for item in items]
    if ids:
        skills_by_id: dict[int, set[str]] = {job_id: set() for job_id in ids}
        placeholders = ",".join("?" for _ in ids)
        skill_rows = conn.execute(
            f"SELECT job_id, skill FROM job_skills WHERE job_id IN ({placeholders})", ids
        ).fetchall()
        for row in skill_rows:
            skills_by_id[int(row["job_id"])].add(normalize(row["skill"]).strip())
        for item in items:
            item["skills"] = skills_by_id[int(item["job_id"])]
    return items


def _jaccard(left: set[str], right: set[str]) -> float:
    union = left | right
    return len(left & right) / len(union) if union else 0.0


def _features(job: dict, profile: tuple[set[str], set[str]], history: list[dict]) -> list[float]:
    profile_skills, profile_terms = profile
    job_skills = {normalize(skill).strip() for skill in job.get("skills", []) if normalize(skill).strip()}
    title_terms = _tokens(f"{job.get('title', '')} {job.get('category', '')}")
    positive = [item for item in history if int(item["rating"]) > 0]
    negative = [item for item in history if int(item["rating"]) < 0]

    def similarity(items: list[dict]) -> float:
        if not items:
            return 0.0
        return max((_jaccard(job_skills, item.get("skills", set())) for item in items), default=0.0)

    def affinity(items: list[dict], field: str) -> float:
        return sum(1 for item in items if normalize(str(job.get(field, ""))) == normalize(str(item.get(field, "")))) / len(items) if items else 0.0

    return [
        len(profile_skills & job_skills) / len(job_skills) if job_skills else 0.0,
        len(profile_terms & title_terms) / len(title_terms) if title_terms else 0.0,
        similarity(positive), similarity(negative),
        affinity(positive, "category"), affinity(negative, "category"),
        affinity(positive, "location"), affinity(negative, "location"),
        affinity(positive, "work_mode"), affinity(negative, "work_mode"),
    ]


def _sigmoid(value: float) -> float:
    value = max(-30.0, min(30.0, value))
    return 1.0 / (1.0 + math.exp(-value))


def _fit(history: list[dict], profile: tuple[set[str], set[str]]) -> tuple[list[float] | None, int, int]:
    all_positive = [item for item in history if int(item["rating"]) > 0]
    all_negative = [item for item in history if int(item["rating"]) < 0]
    if len(all_positive) < MIN_LABELS_PER_CLASS or len(all_negative) < MIN_LABELS_PER_CLASS:
        return None, len(all_positive), len(all_negative)
    # Bound per-feedback training cost while retaining a recent representative sample.
    positive = all_positive[:30]
    negative = all_negative[:30]

    pairs: list[list[float]] = []
    for liked in positive:
        for disliked in negative:
            excluded = {int(liked["job_id"]), int(disliked["job_id"])}
            context = [item for item in history if int(item["job_id"]) not in excluded]
            left = _features(liked, profile, context)
            right = _features(disliked, profile, context)
            pairs.append([a - b for a, b in zip(left, right)])
    if not any(abs(value) > 1e-9 for pair in pairs for value in pair):
        return None, len(all_positive), len(all_negative)

    weights = [0.0] * len(FEATURES)
    learning_rate = 0.18
    regularization = 0.08
    # Deterministic full-batch pairwise logistic training (BPR objective).
    for _ in range(180):
        gradient = [regularization * weight for weight in weights]
        for diff in pairs:
            probability_wrong = _sigmoid(-sum(w * x for w, x in zip(weights, diff)))
            for index, value in enumerate(diff):
                gradient[index] -= probability_wrong * value / len(pairs)
        weights = [weight - learning_rate * grad for weight, grad in zip(weights, gradient)]
    if max(abs(weight) for weight in weights) < 0.05:
        return None, len(all_positive), len(all_negative)
    return weights, len(positive), len(negative)


def refresh_model(conn: Any, user_id: int) -> dict:
    """Train/update this user's model after an explicit feedback/profile change."""
    history = _history(conn, user_id)
    profile = _profile(conn, user_id)
    weights, positive_count, negative_count = _fit(history, profile)
    encoded = json.dumps(weights) if weights is not None else "[]"
    conn.execute(
        "INSERT INTO recommendation_models (user_id, model_version, weights_json, positive_count, negative_count) "
        "VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET model_version = excluded.model_version, "
        "weights_json = excluded.weights_json, "
        "positive_count = excluded.positive_count, negative_count = excluded.negative_count, "
        "updated_at = CURRENT_TIMESTAMP",
        (user_id, MODEL_VERSION, encoded, positive_count, negative_count),
    )
    conn.commit()
    enough_ratings = positive_count >= MIN_LABELS_PER_CLASS and negative_count >= MIN_LABELS_PER_CLASS
    return {"trained": weights is not None, "positive_count": positive_count,
            "negative_count": negative_count, "minimum_per_class": MIN_LABELS_PER_CLASS,
            "needs_more_signal": enough_ratings and weights is None}


def status(conn: Any, user_id: int) -> dict:
    row = conn.execute(
        "SELECT model_version, weights_json, positive_count, negative_count FROM recommendation_models WHERE user_id = ?",
        (user_id,),
    ).fetchone()
    if not row:
        return {"trained": False, "positive_count": 0, "negative_count": 0,
                "minimum_per_class": MIN_LABELS_PER_CLASS, "needs_more_signal": False}
    try:
        weights = json.loads(row["weights_json"])
    except (TypeError, json.JSONDecodeError):
        weights = []
    trained = row["model_version"] == MODEL_VERSION and len(weights) == len(FEATURES)
    enough_ratings = (int(row["positive_count"]) >= MIN_LABELS_PER_CLASS
                      and int(row["negative_count"]) >= MIN_LABELS_PER_CLASS)
    return {"trained": trained, "positive_count": int(row["positive_count"]),
            "negative_count": int(row["negative_count"]), "minimum_per_class": MIN_LABELS_PER_CLASS,
            "needs_more_signal": enough_ratings and not trained}


def save_feedback(conn: Any, user_id: int, job_id: int, rating: int) -> dict:
    conn.execute(
        "INSERT INTO job_feedback (user_id, job_id, rating) VALUES (?, ?, ?) "
        "ON CONFLICT(user_id, job_id) DO UPDATE SET rating = excluded.rating, updated_at = CURRENT_TIMESTAMP",
        (user_id, job_id, rating),
    )
    conn.commit()
    return refresh_model(conn, user_id)


def rank_jobs(conn: Any, user_id: int, jobs: list[dict], query_scores: dict[int, float]) -> list[dict]:
    model = status(conn, user_id)
    history = _history(conn, user_id)
    profile = _profile(conn, user_id)
    model_row = conn.execute(
        "SELECT model_version, weights_json FROM recommendation_models WHERE user_id = ?", (user_id,)
    ).fetchone()
    weights: list[float] = []
    if model_row and model["trained"] and model_row["model_version"] == MODEL_VERSION:
        try:
            weights = json.loads(model_row["weights_json"])
        except (TypeError, json.JSONDecodeError):
            weights = []
    job_ids = [int(job["id"]) for job in jobs]
    ratings: dict[int, int] = {}
    if job_ids:
        placeholders = ",".join("?" for _ in job_ids)
        feedback_rows = conn.execute(
            f"SELECT job_id, rating FROM job_feedback WHERE user_id = ? AND job_id IN ({placeholders})",
            [user_id, *job_ids],
        ).fetchall()
        ratings = {int(item["job_id"]): int(item["rating"]) for item in feedback_rows}
    positive = [item for item in history if int(item["rating"]) > 0]
    profile_similarity = _tfidf_profile_scores(conn, user_id, jobs)
    enriched = []
    for job in jobs:
        features = _features(job, profile, history)
        tfidf = profile_similarity.get(int(job["id"]), 0.0)
        content = 0.4 * features[0] + 0.2 * features[1] + 0.4 * tfidf
        learned = _sigmoid(sum(w * x for w, x in zip(weights, features))) if weights else 0.5
        negative_similarity = max(features[3], features[5], features[7], features[9])
        job["user_feedback"] = ratings.get(int(job["id"]), 0)
        if model["trained"]:
            job["recommendation_reason"] = "Ranked using your explicit job feedback"
        elif features[0] > 0 or tfidf >= 0.08:
            matches = len(profile[0] & {normalize(s).strip() for s in job.get("skills", [])})
            job["recommendation_reason"] = (f"Matches {matches} skill{'s' if matches != 1 else ''} in your resume profile"
                                             if matches else "Description matches your resume experience and projects")
        elif negative_similarity > 0:
            job["recommendation_reason"] = "Ranked lower because it resembles a job you marked not for you"
        elif any(_jaccard({normalize(s).strip() for s in job.get("skills", [])}, item.get("skills", set())) > 0
                 for item in positive):
            job["recommendation_reason"] = "Similar to jobs you marked as a good fit"
        else:
            job["recommendation_reason"] = "Ranked by your search filters"
        preference_adjustment = (learned - 0.5) * 1.5 if model["trained"] else -1.5 * negative_similarity
        job["_personal_rank"] = content * 1.5 + preference_adjustment
        job["_query_rank"] = query_scores.get(int(job["id"]), 0.0)
        enriched.append(job)
    return enriched
