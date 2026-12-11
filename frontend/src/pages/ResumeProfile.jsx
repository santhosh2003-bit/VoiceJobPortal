import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AlertCircle, CheckCircle2, FileText, Loader2, Mic, Save } from 'lucide-react'
import Navbar from '../components/Navbar'
import { api } from '../lib/api'

const FIELDS = [
  ['full_name', 'Full name', 'Your name as it should appear on the resume'],
  ['email', 'Email', 'name@example.com'],
  ['phone', 'Phone', '+91 ...'],
  ['location', 'Location', 'City, country'],
  ['linkedin', 'LinkedIn URL', 'Optional'],
  ['github', 'GitHub URL', 'Optional'],
  ['portfolio', 'Portfolio URL', 'Optional'],
  ['education', 'Education', 'Degree, institution, location, dates, and grade'],
  ['skills', 'Skills', 'One per line, or separated by commas'],
  ['experience', 'Experience', 'One achievement or responsibility per line. Include role, employer, and dates.'],
  ['projects', 'Projects', 'One project and its factual details per line'],
]
const LONG_FIELDS = new Set(['education', 'skills', 'experience', 'projects'])

function Dictate({ onText }) {
  const [listening, setListening] = useState(false)
  const [message, setMessage] = useState('')
  const recognitionRef = useRef(null)
  const supported = typeof window !== 'undefined' && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)
  function toggle() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SpeechRecognition) {
      setMessage('Voice dictation is unavailable in this browser. Use Wispr Flow with this field focused.')
      return
    }
    if (listening) {
      recognitionRef.current?.stop()
      setListening(false)
      return
    }
    const recognition = new SpeechRecognition()
    recognition.lang = 'en-IN'
    recognition.interimResults = false
    recognition.continuous = false
    recognition.onresult = (event) => {
      const words = event.results?.[0]?.[0]?.transcript?.trim()
      if (words) onText(words)
      setMessage('')
    }
    recognition.onerror = () => setMessage('Could not capture speech. Check microphone permission and try again.')
    recognition.onend = () => { recognitionRef.current = null; setListening(false) }
    recognitionRef.current = recognition
    setListening(true)
    setMessage('Listening…')
    try { recognition.start() } catch { setListening(false); setMessage('Could not start voice dictation.') }
  }
  return <div className="mt-1 flex items-center gap-2">
    <button type="button" onClick={toggle} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50" aria-pressed={listening}>
      <Mic className={`h-3.5 w-3.5 ${listening ? 'text-rose-500' : ''}`} /> {listening ? 'Listening…' : 'Dictate'}
    </button>
    {!supported && !message && <span className="text-xs text-slate-400">Wispr Flow works while this field is focused.</span>}
    {message && <span className="text-xs text-slate-500">{message}</span>}
  </div>
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

export default function ResumeProfile() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const jobId = useMemo(() => Number(params.get('job')) || null, [params])
  const [profile, setProfile] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    api.resumeProfile().then(setProfile).catch((e) => setError(e.message))
  }, [])

  const update = (key, value) => setProfile((old) => ({ ...old, [key]: value }))
  const submit = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const saved = await api.saveResumeProfile(profile)
      setProfile(saved)
      if (!jobId) {
        setNotice('Your resume profile is saved. It will be used for future applications.')
        return
      }
      const generated = await api.generateResume(jobId)
      download(generated.blob, `tailored-resume-job-${jobId}.pdf`)
      const applied = await api.apply(jobId, generated.resumeId)
      setNotice(applied.already_applied
        ? 'Your tailored resume was downloaded. You had already applied to this job.'
        : 'Your tailored resume was downloaded and the application was submitted.')
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  return <div className="min-h-screen bg-slate-50">
    <Navbar />
    <main className="mx-auto max-w-4xl px-4 pb-16 pt-24 sm:px-6">
      <div className="flex items-start gap-3">
        <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-violet-100 text-violet-700"><FileText className="h-5 w-5" /></div>
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">Resume profile</h1>
          <p className="mt-1 text-sm leading-relaxed text-slate-600">Add your real details once. For every job, the app reorders your existing skills for the job description and uses Cohere to write only a truthful tailored summary. Speak into a field with its Dictate button or use Wispr Flow while the field is focused.</p>
        </div>
      </div>

      {error && <p role="alert" className="mt-5 flex items-start gap-2 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</p>}
      {notice && <p role="status" className="mt-5 flex items-start gap-2 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-700"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />{notice}</p>}

      {!profile ? <div className="card mt-6 flex items-center gap-3 p-6 text-slate-500"><Loader2 className="h-5 w-5 animate-spin" />Loading your profile…</div> :
        <form onSubmit={submit} className="card mt-6 p-5 sm:p-7">
          <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
            {FIELDS.map(([key, label, hint]) => {
              const long = LONG_FIELDS.has(key)
              return <label key={key} className={`block ${long ? 'sm:col-span-2' : ''}`}>
                <span className="field-label">{label}{['full_name', 'email', 'phone', 'education', 'skills', 'experience', 'projects'].includes(key) ? ' *' : ''}</span>
                {long ? <textarea required={['education', 'skills', 'experience', 'projects'].includes(key)} rows={key === 'experience' || key === 'projects' ? 5 : 3}
                  className="input mt-1 min-h-0 resize-y" value={profile[key] || ''} placeholder={hint}
                  onChange={(e) => update(key, e.target.value)} /> : <input required={['full_name', 'email', 'phone'].includes(key)} type={key === 'email' ? 'email' : 'text'}
                  className="input mt-1" value={profile[key] || ''} placeholder={hint} onChange={(e) => update(key, e.target.value)} />}
                <Dictate onText={(words) => update(key, `${profile[key] ? `${profile[key]} ` : ''}${words}`)} />
              </label>
            })}
          </div>
          <p className="mt-5 text-xs leading-relaxed text-slate-500">Required fields must reflect your actual background. Skills and job details are never invented from the job description. Your resume profile is private to your signed-in account.</p>
          <div className="mt-5 flex flex-wrap gap-3">
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : jobId ? <FileText className="h-4 w-4" /> : <Save className="h-4 w-4" />}
              {busy ? 'Working…' : jobId ? 'Save, generate resume, and apply' : 'Save resume profile'}
            </button>
            <button type="button" className="btn-soft" disabled={busy} onClick={() => navigate('/')}>Back to jobs</button>
          </div>
        </form>}
    </main>
  </div>
}
