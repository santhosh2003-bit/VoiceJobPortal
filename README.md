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

## Setup requirements

For the web app and API:

- Git
- Python 3.10 or newer (Python 3.12 is a good choice)
- Node.js 24.3 or newer and npm. Expo SDK 58 also supports Node 22.13 or newer; use an even-numbered Node release.
- No database server is required for a local run: SQLite is the default.

Optional integrations and features:

- **Tailored resume PDFs:** a working `pdflatex` compiler and a Cohere API key. On Windows, install MiKTeX; on Linux, install TeX Live. The backend looks for `pdflatex` automatically. Set `PDFLATEX_PATH` only if it is installed in a non-standard location. Without either dependency, the rest of the app works, but tailored PDF generation does not.
- **Cloudinary resume storage:** optional. Set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` in `backend/.env` for a direct backend run, or in the project-root `.env` when using Docker Compose. PDFs are uploaded as authenticated assets; the database stores the Cloudinary public ID and secure asset URL, and downloads still go through the signed-in API. Without these values, resume PDFs continue to use local disk storage.
- **Wispr Flow transcription:** a `WISPR_API_KEY`. This is optional; the web app can use browser speech recognition instead.
- **PostgreSQL:** optional for local runs. Use Neon or Docker Compose if you need PostgreSQL.
- **Android app builds:** Android Studio, JDK 17, Android SDK Platform 37 and SDK build/platform tools, plus Android NDK 27.1.12297006 and CMake 4.1.2 in Android Studio's SDK Manager. This repository pins the Android CMake version to 4.1.2. CMake is for building the Android app; it is not needed by the web app, API, or LaTeX PDF compiler.
- **iOS app builds:** macOS and Xcode. iOS builds cannot be made on Windows.

Expo SDK 58's Android build and environment requirements are documented in [Expo's environment setup guide](https://docs.expo.dev/get-started/set-up-your-environment/) and [SDK reference](https://docs.expo.dev/versions/v58.0.0/).

## Quick start (Windows, web app)

Open two PowerShell terminals from the project folder. These steps use a project-local Python environment, so they do not install backend packages into the system Python.

**Terminal 1 - API:**

```powershell
cd backend
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

Edit `backend/.env` only for optional services or a database connection. Keep real keys and database URLs private; do not commit `.env` files. The API docs are at http://127.0.0.1:8000/docs.

**Terminal 2 - web UI:**

```powershell
cd frontend
npm.cmd ci
npm.cmd run dev
```

Open http://localhost:5173. The Vite development server proxies `/api` requests to the API on port 8000. `npm.cmd` avoids PowerShell execution-policy errors that can occur with the `npm.ps1` shim.

Create an account from the sign-in screen. A fresh local SQLite database starts with an empty schema: it does not include a demo account or job listings. To see jobs, set `DATABASE_URL` to a PostgreSQL database that already contains the VoiceHire job data. The demo login and fixture listings are only used by the automated backend tests.

### Run the built web app on one port

Build the UI once, then start the API from the project root:

```powershell
cd frontend
npm.cmd ci
npm.cmd run build
cd ..
.\backend\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

Open http://127.0.0.1:8000. The backend serves `frontend/dist` when it exists.

## Docker Compose (web app + API + PostgreSQL)

Docker Compose builds the frontend and backend into one image, starts PostgreSQL, and serves the complete web app at **http://localhost:3000**. No `.env` file or third-party API keys are required to start it. The root `Dockerfile` is for this full-stack Compose setup; the existing `backend/Dockerfile` remains the backend-only image.

```powershell
# From the project root
docker compose up --build
```

Create an account from the app's sign-in screen. The Compose database is persistent but starts empty, so job listings appear only after loading VoiceHire job data into that database or configuring `DATABASE_URL` to point to a database that already has listings. The app itself loads without Cohere or Wispr keys; tailored resume generation needs `COHERE_API_KEY`, and browser speech recognition is used when Wispr is not configured.

To stop the services while keeping PostgreSQL records, resumes, and the generated JWT signing key, press Ctrl+C or run `docker compose down`. `docker compose down -v` deletes the named data volumes, including the existing `postgres_data` and `resume_data` volumes. Keep API keys out of Git. If you need overrides, copy `.env.example` to `.env` and fill in only the values you use; the app does not require that file for startup.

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

The native Expo app in `mobile/` shares the FastAPI backend, accounts, and job data with the web app. Mobile speech recognition uses Android/iOS native APIs, so this app must be built as a development build; it does not run in Expo Go.

### Android setup on Windows

1. Install Node.js 24.3 or newer, JDK 17, and Android Studio.
2. In Android Studio > **SDK Manager**, install Android SDK Platform 37, Android SDK Build-Tools, Platform-Tools, an Android Emulator (if using an emulator), Android NDK 27.1.12297006, and **CMake 4.1.2**. The project config pins CMake to 4.1.2. EAS Android builds install that CMake version with the pre-install hook before Gradle runs.
3. Start the backend using the API steps in [Quick start](#quick-start-windows-web-app). Keep the API running.
4. In a second terminal:

```powershell
cd mobile
npm.cmd ci
npx.cmd expo run:android
```

The default mobile API address is `http://10.0.2.2:8000/api`, which reaches the backend on the host from the Android emulator when running the local API. If the API is running with Docker Compose, set `EXPO_PUBLIC_API_URL=http://10.0.2.2:3000/api` for the emulator (or `http://<computer-LAN-IP>:3000/api` for a phone). On a physical Android phone, both devices must be on the same network. From the project root, start the API with `.\mobile\start-backend-lan.ps1` (it listens on the local network), copy `mobile/.env.example` to `mobile/.env.local`, and set `EXPO_PUBLIC_API_URL` to `http://<computer-LAN-IP>:8000/api`. Allow inbound port 8000 through the computer firewall if prompted. Never use `127.0.0.1` as the API host from a physical phone.

The first `expo run:android` generates the ignored `mobile/android/` native project and builds the app. Do not copy `mobile/android/local.properties` from another computer; it contains a machine-specific Android SDK path. The app needs microphone and speech-recognition permissions at runtime.

### iOS setup

Use a Mac with Xcode. Set `EXPO_PUBLIC_API_URL` to the reachable backend address, install dependencies with `npm ci`, then run `npx expo run:ios`. For the iOS Simulator on the same Mac, `http://127.0.0.1:8000/api` is the local API address. For a physical iPhone, use the Mac's LAN IP and bind the backend to the LAN as described above. Use HTTPS for a distributed production app.

### Local-only files on a new computer

The following are intentionally not included in Git and must be created or installed on each computer:

- Python virtual environment: recreate it with the commands above and reinstall `backend/requirements.txt`.
- JavaScript dependencies: run `npm.cmd ci` in `frontend/` and `mobile/` as needed.
- `backend/.env`: copy from `backend/.env.example`, then add private API keys and/or `DATABASE_URL`.
- `mobile/.env.local`: only needed to override the emulator's default API address, such as for a physical phone.
- Android `local.properties`: generated for the local Android SDK path; never copy it from another computer.

### Development mode (hot reload)

```powershell
# terminal 1
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000

# terminal 2
cd frontend
npm.cmd ci
npm.cmd run dev      # http://localhost:5173 (proxies /api to :8000)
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
