# VoiceHire - voice-assisted job portal

Sign in, tap the animated voice orb on the home page and **say what job you want**:

> "Show me remote data analyst jobs in Hyderabad with 2 years experience paying above 6 lakhs"

The assistant picks the filters out of the sentence (role, category, city, work mode, experience,
salary, skills, company, job type, level and posting date), including exclusions such as “not remote”
or “without Python”. It shows them as chips and in the filter bar, lists only jobs that satisfy the
requested constraints, and **reads the results back**. Then keep talking:

> "Open the second one" - "What are the roles and responsibilities?" - "Which skills are needed?"
> "Does it require Tableau?" - "Only hybrid ones" - "Next job" - "Apply for this job"

Every part of the job (description, responsibilities, requirements, skills, benefits, education,
company) can be heard by voice, and the section being read is highlighted on screen.

Speech-to-text is done by **[Wispr Flow](https://wisprflow.ai)**. Without a Wispr Flow key, the app falls back to
the browser's built-in speech recognition (Chrome / Edge) so it still works.

## Features

- Login and registration (JWT, PBKDF2 password hashing)
- Home page with a filter bar and a large animated voice orb. The orb is drawn on a canvas and reacts to
  your voice: it shows mic level while listening, spinning arcs while thinking, and pulses with each word while speaking
- Voice assistant panel: live transcript, chat history, detected-filter chips, suggestions, typed fallback
- Hands-free mode: after the bot asks a question it listens again automatically
- Tap the orb to interrupt the bot. Alt + V opens the assistant from anywhere
- Explicit search constraints are never silently dropped; if nothing matches, the assistant says so
  and keeps the filters available to refine or clear
- Job detail drawer, apply by voice or button, "My applications" page
- Voice-led application flow with an optional job-tailored LaTeX resume PDF
- Private resume profile with voice dictation, Cohere summary writing, and MiKTeX compilation
- Per-user saved resume library with later PDF downloads
- Per-account job ranking that learns from explicit voice or button feedback after enough examples
- Works on desktop (assistant as a side panel) and mobile (bottom sheet)

## Tech stack

| Layer | Tech |
|---|---|
| Frontend | React 18, Vite, Tailwind CSS, Framer Motion, lucide icons |
| Voice in | Wispr Flow API (default when configured) or the Web Speech API |
| Voice out | Browser speech synthesis (sentence-chunked, Indian-English voice preferred) |
| Backend | FastAPI, SQLite (local) or PostgreSQL (Docker or Neon), PyJWT, httpx |
| Language understanding | Rule-based parser (`backend/app/nlp.py`): no API key, deterministic, unit tested |
| Personal ranking | Per-user pairwise logistic ranker with resume-profile cold start and explicit relevance feedback |

## Quick start (Windows)

Requirements: Python 3.10+ and Node 18+.

```powershell
# 1. backend packages (once)
cd backend
python -m pip install -r requirements.txt

# 2. optional: Wispr Flow and Cohere keys
copy .env.example .env      # add WISPR_API_KEY and COHERE_API_KEY when available

# 3. build the UI and run everything on one port
cd ..
.\start.ps1
```

Open http://127.0.0.1:8000 and sign in with **demo@voicehire.dev / Demo@123** (or create an account).
When using the configured Neon database, this demo account and its jobs are read from Neon.
Allow the microphone when the browser asks.

## Docker with PostgreSQL

Docker Compose starts PostgreSQL and the FastAPI backend. The backend image includes pdflatex
packages for resume compilation; local Windows development auto-detects MiKTeX. On first startup,
the backend creates the tables but does not insert static demo data. The named `postgres_data`
volume keeps database contents across restarts.

```powershell
# From the project root
docker compose up --build
```

Open http://localhost:8000/docs. The frontend can continue to run in development mode with
`cd frontend; npm install; npm run dev` at http://localhost:5173. For a non-demo deployment,
set `POSTGRES_PASSWORD`, `VOICEHIRE_SECRET`, and `COHERE_API_KEY` in the shell or a root `.env` file before starting.
Keep API keys out of source control.
To stop containers while preserving data, run `docker compose down`; `docker compose down -v`
also deletes the database volume. The original SQLite quick start remains available unchanged.

## Use Neon PostgreSQL

The backend uses PostgreSQL for all backend data when `DATABASE_URL` is set; otherwise it
continues using the local SQLite database. This includes jobs, companies, accounts,
applications, resume profiles, and feedback. The local SQLite file is left unchanged.

1. Rotate the Neon database password if its connection string has been shared, then copy the
   new connection string from Neon. Keep it private and do not commit it.
2. Set `DATABASE_URL` to the new Neon connection string (including `sslmode=require`) in
   `backend/.env`. Do not put credentials in `.env.example`.
3. Start the backend. Its schema setup and job searches use Neon; it does not reseed or
   overwrite database contents on startup.

For Docker Compose, set `DATABASE_URL` in a root `.env` file; Compose uses that URL when
provided and keeps the local PostgreSQL container as its default otherwise.

When `DATABASE_URL` is unset, the existing SQLite database remains the fallback. Static sample
data is retained only as an isolated backend test fixture, not as an application data source.

## React Native mobile app

The native Expo app lives in `mobile/` and uses the same FastAPI backend and signed-in accounts as
the web app. It includes voice job search, job details and spoken descriptions, explicit fit feedback,
job applications, resume profile dictation, tailored PDF generation, saved resume selection/download,
and application history. Mobile voice input uses the device's native speech recognition; voice queries
are still parsed and answered by the existing backend assistant.

On mobile, after you sign in, VoiceHire introduces itself aloud and starts listening for requests.
Allow microphone and speech-recognition permissions when prompted. No wake phrase or repeated mic
tap is required: ask naturally to search or refine job filters, open or close job details, apply by
voice, or switch between app sections. Say "stop" or "cancel" to interrupt a spoken response, and
"back" to return to the previously visited tab. The assistant speaks its responses and resumes listening;
recognized words appear under the search box while you speak. The header microphone control pauses
or restarts it. Listening pauses automatically when the app is in the background.
Voice commands can also navigate and act in one request: say "open Applied" or "show My resumes,"
"tell me my applied jobs," "how many applications do I have," or "what is the status of my first
application." On Profile, voice edits remain drafts until you say yes to save; say no to keep editing
or "discard changes" to revert them. You can also say "update my skills to Python and SQL." To see the
available sections, ask "what pages are available?" Sign-out asks for a spoken yes/no confirmation;
sign-in credentials must be entered in the form. If a request belongs to another section, the app
opens that section and carries out the request there.
Unrecognized app requests stay in the current section and receive relevant voice guidance instead of
being reported as unavailable jobs; actual job-search requests still report when no matching roles exist.

Install Android Studio and its Android SDK, then run the native Expo development build (the speech
recognition module requires a development build and does not run inside Expo Go):

```powershell
# Terminal 1, from the project root
.\start.ps1

# Terminal 2
cd mobile
npm install
npx expo run:android
```

The Android emulator uses `http://10.0.2.2:8000/api` to reach the host backend. Start the backend
with `.\start.ps1` first. To use a physical phone on the same Wi-Fi, run
`.\mobile\start-backend-lan.ps1`, copy `mobile/.env.example` to `mobile/.env.local`, and set
`EXPO_PUBLIC_API_URL=http://<your-computer-LAN-IP>:8000/api`. The computer firewall must allow
port 8000 from the phone. For iOS Simulator, set the URL to `http://127.0.0.1:8000/api` and build
with Xcode on macOS. The Android development build permits HTTP to reach the local API; deploy the
backend over HTTPS before distributing a production app.

### Development mode (hot reload)

```powershell
# terminal 1
cd backend
python -m uvicorn app.main:app --reload --port 8000

# terminal 2
cd frontend
npm install
npm run dev          # http://localhost:5173 (proxies /api to :8000)
```

API docs (Swagger): http://127.0.0.1:8000/docs

## Wispr Flow setup

1. The Wispr Flow API needs approved access: request it via enterprise@wisprflow.ai, then create a key
   at https://platform.wisprflow.ai (API Keys > Create new key).
2. Put the key in `backend/.env`:
   ```
   WISPR_API_KEY=fl-xxxxxxxx
   ```
3. Restart the backend. The assistant header now says "Speech by Wispr Flow".

How it works:

```
Browser (AudioWorklet)                 FastAPI                           Wispr Flow
record mic -> detect end of speech ->  POST /api/voice/transcribe   ->  POST /api/v1/dash/api
encode 16 kHz mono 16-bit WAV          adds API key + a dictionary       returns text
                                       of job words (skills, cities,
                                       companies) for better spelling
                       <- text <-
POST /api/assistant {text, filters on screen, result order, open job}
  -> intent + filters + jobs + spoken reply segments
```

- The key never reaches the browser.
- Recording stops by itself about 1.3 s after you stop talking. You can also tap the orb to stop.
- In the assistant's settings (gear icon) you can switch between Wispr Flow and browser recognition,
  choose the language accent, select and preview an installed English voice, adjust the professional
  speaking pace, and turn hands-free mode on or off. Available voices depend on the browser and device.
- Because Wispr Flow does the speech-to-text, voice input also works in browsers without the Web Speech
  API (for example Firefox).

## Voice-led resume generation

Say **"apply for this job"** while a job is open. The assistant asks whether to create a tailored resume
first. Say **"yes"** to create and download a PDF, then submit the portal application, or say **"no"** to
apply without a new resume. If resume details are missing, the app opens **Resume profile**; each field
supports browser dictation, and Wispr Flow can also dictate into a focused field.

Create `backend/.env` from `backend/.env.example` and set `COHERE_API_KEY`. The key stays on the backend.
Resume details are stored per account. Cohere writes only the professional summary from job information
and user-provided facts. The app prioritizes the user's existing skills and reorders their existing
experience and projects by relevance without adding claims. MiKTeX is auto-detected on Windows; set
`PDFLATEX_PATH` if it is installed in a nonstandard location. Docker uses the image's pdflatex compiler.

## Personal job ranking

Use **Good fit** or **Not for me** in a job's details, or say **"good fit"**, **"not for me"**, or
**"I don't like this job"** while the job is open. A disliked job is removed from subsequent search
results, and similar jobs are ranked lower immediately; the per-account pairwise ranker trains after at
least eight positive and eight negative ratings. Ratings are not shared across accounts, views are not
treated as labels, and the UI does not present ranking scores as hiring probabilities. The model is stored
per user, refreshed when feedback or the resume profile changes, and fits on a bounded recent sample.

Generated PDFs are stored under a user-specific directory and indexed per account, so each person's
tailored resume stays available from **My resumes**. Docker uses a persistent `resume_data` volume;
local runs save files under `backend/data/resumes`.

## Things you can say

| Goal | Example |
|---|---|
| Search | "Python developer jobs in Pune", "UI UX design internships", "jobs at Orchid EdTech" |
| Exclude | "not development jobs", "avoid developer roles", "not remote or contract", "without Python", "not in Mumbai" |
| Experience | "with 3 years experience", "2 to 5 years", "for freshers" |
| Salary | "above 10 lakhs", "under 12 LPA", "between 6 and 10 lakhs", "not salary between 10 and 15 LPA", "stipend above 20k per month" |
| Mode / type | "remote", "work from home", "hybrid", "on-site", "part time", "contract" |
| Date / sort | "posted this week", "last 3 days", "highest paying", "latest uploaded" |
| Refine | "only remote ones", "what about Bangalore", "remove the salary filter", "clear filters" |
| Results | "read the list", "open the second job", "tell me about job 3", "next job", "previous" |
| Job details | "what are the responsibilities", "requirements", "skills", "salary", "benefits", "about the company", "tell me everything" |
| Questions | "is it remote?", "does it need SQL?", "can freshers apply?" |
| Act | "apply for this job", "stop", "close" |
| Personalize | With a job open, say "good fit", "not for me", or "I don't like this job" |

## API

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/register`, `/api/auth/login` | create account / sign in, returns JWT |
| GET | `/api/auth/me` | current user |
| GET | `/api/meta` | cities, categories, skills, companies for the filter bar |
| GET | `/api/jobs` | search with `q`, `role`, `category`, `location`, `work_mode`, `job_type`, `level`, experience, salary, skills, and `exclude_role`, `exclude_category`, `exclude_location`, `exclude_work_mode`, `exclude_job_type`, `exclude_level`, `exclude_skills`, `exclude_salary_ranges` (JSON array) |
| GET | `/api/jobs/{id}` | full job: description, responsibilities, requirements, skills, benefits, company |
| POST | `/api/jobs/{id}/apply`, GET `/api/applications` | apply / list applications |
| GET | `/api/recommendations/status` | per-user training counts and whether the ranker is active |
| POST | `/api/jobs/{id}/feedback` | save fit feedback and refresh the personal ranker |
| GET/PUT | `/api/resume/profile` | read or save the signed-in user's resume details |
| POST | `/api/jobs/{id}/resume` | generate and download a tailored PDF |
| GET | `/api/resumes` | list the signed-in user's saved resume PDFs |
| GET | `/api/resumes/{id}/download` | download a saved PDF owned by the signed-in user |
| GET | `/api/voice/config` | which speech engine to use |
| POST | `/api/voice/transcribe` | WAV (base64) -> text through Wispr Flow |
| POST | `/api/assistant` | one utterance + screen context -> intent, filters, jobs, reply to speak |
| POST | `/api/assistant/parse` | debug: the filters a sentence produces |

## Tests

```powershell
cd backend
python -m pytest -q
postman collection run ..\postman\VoiceHire.postman_collection.json   # needs the server running
```

## Project layout

```
backend/app/
  main.py         FastAPI routes
  assistant.py    intents, follow-up questions, spoken replies
  nlp.py          sentence -> filters (cities, skills, salary, experience, ...)
  stt.py          Wispr Flow client
  jobs.py         SQL search, job detail, applications
frontend/src/
  hooks/useVoiceAssistant.js   listen -> transcribe -> ask -> speak loop
  lib/recorder.js              AudioWorklet recorder, silence detection, WAV encoder
  components/VoiceOrb.jsx      animated canvas orb
  pages/Home.jsx               hero, filters, results, detail drawer, assistant
postman/                       API collection with tests
```

All companies and jobs in the demo data are fictional.
