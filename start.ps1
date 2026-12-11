# Starts VoiceHire on http://127.0.0.1:8000 (API + built UI on one port).
# First run installs the UI packages and builds it. Python packages: see README.
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

if (-not (Test-Path "$root\frontend\dist\index.html")) {
    Push-Location "$root\frontend"
    if (-not (Test-Path "node_modules")) { npm install }
    npm run build
    Pop-Location
}

Push-Location "$root\backend"
Write-Host "VoiceHire running at http://127.0.0.1:8000  (demo login: demo@voicehire.dev / Demo@123)"
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
Pop-Location
