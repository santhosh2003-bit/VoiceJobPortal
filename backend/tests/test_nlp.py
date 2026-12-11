import pytest

from app import nlp

PARSE_CASES = [
    ("show me data analyst jobs in hyderabad with 2 years experience",
     {"role": "data analyst", "location": ["Hyderabad"], "experience": 2}),
    ("remote react developer jobs", {"work_mode": "Remote", "skills": ["React"], "role": "developer"}),
    ("python jobs paying above 10 lakhs", {"skills": ["Python"], "min_salary": 10}),
    ("internships for freshers in bangalore", {"job_type": "Internship", "experience": 0, "location": ["Bengaluru"]}),
    ("senior devops engineer in pune hybrid",
     {"level": "Senior", "role": "devops engineer", "location": ["Pune"], "work_mode": "Hybrid"}),
    ("jobs between five and ten lakhs", {"min_salary": 5, "max_salary": 10}),
    ("java developer with three to five years of experience",
     {"skills": ["Java"], "role": "developer", "experience": 3, "experience_max": 5}),
    ("ui ux designer jobs posted this week", {"role": "ui ux designer", "posted_within": 7}),
    ("full stack developer jobs at orchid edtech", {"role": "full stack developer", "company": "Orchid EdTech"}),
    ("Node.js and MongoDB backend jobs, work from home",
     {"skills": ["Node.js", "MongoDB"], "role": "backend", "work_mode": "Remote"}),
    ("highest paying machine learning jobs", {"sort": "salary_desc", "skills": ["Machine Learning"]}),
    ("c sharp dot net jobs in delhi", {"skills": ["C#", ".NET"], "location": ["Noida", "Gurugram"]}),
    ("Power BI developer in Hyderabad under 12 LPA",
     {"skills": ["Power BI"], "role": "developer", "location": ["Hyderabad"], "max_salary": 12}),
    ("data analyst internship with stipend above 20k per month",
     {"role": "data analyst", "job_type": "Internship", "min_salary": 2.4}),
    ("part time python developer", {"job_type": "Part-time", "skills": ["Python"], "role": "developer"}),
    ("frontend developer jobs in bangalor", {"role": "frontend developer", "location": ["Bengaluru"]}),
    ("cyber security analyst jobs in noida", {"role": "cyber security analyst", "location": ["Noida"]}),
    ("latest QA testing jobs", {"sort": "latest", "role": "qa"}),
    ("I'm a fresher looking for an on-site job in Chennai",
     {"experience": 0, "work_mode": "On-site", "location": ["Chennai"]}),
    ("software developer jobs in hyderabad or pune",
     {"role": "software developer", "location": ["Hyderabad", "Pune"]}),
    ("not development jobs", {"exclude_role": ["development"]}),
    ("data analyst jobs but not software development",
     {"role": "data analyst", "exclude_role": ["software developer"]}),
    ("avoid developer positions", {"exclude_role": ["developer"]}),
    ("not only development jobs", {"role": "development"}),
    ("developer jobs, but not remote",
     {"role": "developer", "exclude_work_mode": ["Remote"]}),
    ("not full time or internship positions",
     {"exclude_job_type": ["Full-time", "Internship"]}),
    ("data analyst jobs in Hyderabad but not remote or contract",
     {"role": "data analyst", "location": ["Hyderabad"],
      "exclude_work_mode": ["Remote"], "exclude_job_type": ["Contract"]}),
    ("data and analytics category jobs", {"category": "Data & Analytics"}),
    ("avoid data and analytics category", {"exclude_category": ["Data & Analytics"]}),
    ("developer jobs not in Mumbai", {"role": "developer", "exclude_location": ["Mumbai"]}),
    ("jobs with SQL but without Python",
     {"skills": ["SQL"], "exclude_skills": ["Python"]}),
    ("developer jobs with salary in between 8 and 12 lpa",
     {"role": "developer", "min_salary": 8, "max_salary": 12}),
    ("developer jobs not salary between 10 and 15 LPA",
     {"role": "developer", "exclude_salary_ranges": [{"min": 10, "max": 15}]}),
    ("salary range from 80k to 120k monthly", {"min_salary": 9.6, "max_salary": 14.4}),
    ("salary between 80k and 12 LPA", {"min_salary": 9.6, "max_salary": 12}),
    ("jobs not below 10 lakhs", {"min_salary": 10}),
    ("jobs not above 20 lakhs", {"max_salary": 20}),
    ("don't show remote or freelance jobs",
     {"exclude_work_mode": ["Remote"], "exclude_job_type": ["Contract"]}),
    ("don't show me remote or contract jobs",
     {"exclude_work_mode": ["Remote"], "exclude_job_type": ["Contract"]}),
    ("don't show salaries between 10 and 15 LPA",
     {"exclude_salary_ranges": [{"min": 10, "max": 15}]}),
    ("latest uploaded jobs", {"sort": "latest"}),
]


@pytest.mark.parametrize("text,expected", PARSE_CASES)
def test_parse(vocab, text, expected):
    assert nlp.parse(text, vocab).filters == expected


@pytest.mark.parametrize("text,expected", [
    ("open the second job", 2),
    ("tell me about job 3", 3),
    ("the last one", -1),
    ("show the 4th one", 4),
    ("number one", 1),
    ("python jobs with 2 years experience", None),
    ("jobs posted in the last week", None),
    ("python job 2 years experience", None),
])
def test_ordinal(text, expected):
    assert nlp.find_ordinal(nlp.prepare(text)) == expected


@pytest.mark.parametrize("text,expected", [
    ("two to five years", "2 to 5 years"),
    ("twenty five lakhs", "25 lakhs"),
    ("open the second one", "open the second one"),
    ("a year of experience", "1 year of experience"),
])
def test_words_to_digits(text, expected):
    assert nlp.words_to_digits(text) == expected


def test_unknown_words_are_reported(vocab):
    result = nlp.parse("astronaut jobs", vocab)
    assert result.filters == {}
    assert result.ignored == ["astronaut"]
