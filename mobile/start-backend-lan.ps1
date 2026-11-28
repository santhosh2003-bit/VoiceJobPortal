$backend = Join-Path (Split-Path -Parent $PSScriptRoot) 'backend'
Push-Location $backend
Write-Host 'VoiceHire API listening on port 8000 for the local network.'
Write-Host 'Set EXPO_PUBLIC_API_URL to http://<this-computer-LAN-IP>:8000/api in mobile/.env.local.'
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000
Pop-Location
