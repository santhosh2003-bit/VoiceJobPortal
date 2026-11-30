from app.db import PostgresConnection


def test_postgres_keeps_explicit_upsert_on_two_value_insert():
    sql = (
        "INSERT INTO resume_profiles (user_id, profile_json) VALUES (?, ?) "
        "ON CONFLICT(user_id) DO UPDATE SET profile_json = excluded.profile_json"
    )

    assert PostgresConnection._sql(sql) == (
        "INSERT INTO resume_profiles (user_id, profile_json) VALUES (%s, %s) "
        "ON CONFLICT(user_id) DO UPDATE SET profile_json = excluded.profile_json"
    )


def test_postgres_translates_insert_or_ignore_without_changing_other_inserts():
    sql = "INSERT OR IGNORE INTO job_skills (job_id, skill) VALUES (?, ?)"

    assert PostgresConnection._sql(sql) == (
        "INSERT INTO job_skills (job_id, skill) VALUES (%s, %s) ON CONFLICT DO NOTHING"
    )
