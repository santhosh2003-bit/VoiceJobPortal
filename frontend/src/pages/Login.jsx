import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertCircle, Eye, EyeOff, Headphones, ListFilter, Loader2, Mic, Sparkles } from 'lucide-react'
import VoiceOrb from '../components/VoiceOrb'
import { Logo } from '../components/Navbar'
import { useAuth } from '../context/AuthContext'
import { cn } from '../lib/format'

const DEMO = [
  { status: 'listening', text: '"Show me remote data analyst jobs in Hyderabad"' },
  { status: 'thinking', text: 'Role: Data Analyst  -  Location: Hyderabad  -  Mode: Remote' },
  { status: 'speaking', text: '"I found 3 jobs. The top match is Data Analyst at Nimbus Analytics..."' },
  { status: 'idle', text: 'Then ask: "What are the requirements?"' },
]
const FEATURES = [
  { icon: Mic, title: 'Speak your filters', text: 'Role, city, experience, salary, skills and work mode in one sentence.' },
  { icon: ListFilter, title: 'Instant matches', text: 'Detected filters appear as chips and the job list updates live.' },
  { icon: Headphones, title: 'Hear every detail', text: 'Job description, responsibilities and requirements read aloud.' },
]

export default function Login() {
  const { login, register } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [mode, setMode] = useState('login')
  const [form, setForm] = useState({ name: '', email: '', password: '' })
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [step, setStep] = useState(0)

  useEffect(() => {
    const t = setInterval(() => setStep((s) => (s + 1) % DEMO.length), 2800)
    return () => clearInterval(t)
  }, [])

  const update = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (mode === 'login') await login(form.email, form.password)
      else await register(form.name, form.email, form.password)
      navigate(location.state?.from || '/', { replace: true })
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      {/* brand + animated assistant preview */}
      <aside className="relative hidden overflow-hidden bg-slate-950 p-10 text-white lg:flex lg:flex-col">
        <div className="hero-grid absolute inset-0" />
        <div className="absolute -left-40 top-20 h-[30rem] w-[30rem] animate-drift rounded-full bg-indigo-600/35 blur-3xl" />
        <div className="absolute -bottom-32 right-0 h-[26rem] w-[26rem] animate-drift-slow rounded-full bg-fuchsia-600/25 blur-3xl" />
        <div className="relative"><Logo /></div>
        <div className="relative flex flex-1 flex-col items-center justify-center">
          <VoiceOrb status={DEMO[step].status} size={280} demo />
          <div className="mt-2 h-14 max-w-md text-center">
            <AnimatePresence mode="wait">
              <motion.p
                key={step}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="text-lg font-medium text-indigo-100"
              >
                {DEMO[step].text}
              </motion.p>
            </AnimatePresence>
          </div>
        </div>
        <div className="relative grid gap-4 xl:grid-cols-3">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <div key={title} className="rounded-2xl border border-white/10 bg-white/5 p-4 backdrop-blur">
              <Icon className="h-5 w-5 text-violet-300" />
              <p className="mt-2 text-sm font-bold">{title}</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">{text}</p>
            </div>
          ))}
        </div>
      </aside>

      {/* sign in / sign up */}
      <main className="flex items-center justify-center bg-slate-50 px-4 py-12">
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="w-full max-w-md">
          <div className="mb-8 flex justify-center lg:hidden">
            <span className="rounded-2xl bg-slate-950 px-4 py-3"><Logo /></span>
          </div>
          <div className="card p-6 shadow-xl shadow-slate-900/5 sm:p-8">
            <h1 className="text-2xl font-extrabold text-slate-900">
              {mode === 'login' ? 'Welcome back' : 'Create your account'}
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              {mode === 'login' ? 'Sign in to search jobs with your voice.' : 'It takes less than a minute.'}
            </p>

            <div className="mt-6 grid grid-cols-2 rounded-xl bg-slate-100 p-1 text-sm font-semibold">
              {['login', 'register'].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setMode(m)
                    setError('')
                  }}
                  className={cn('rounded-lg py-2 transition', mode === m ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700')}
                >
                  {m === 'login' ? 'Sign in' : 'Sign up'}
                </button>
              ))}
            </div>

            <form onSubmit={submit} className="mt-6 space-y-4">
              <AnimatePresence initial={false}>
                {mode === 'register' && (
                  <motion.label initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="block overflow-hidden">
                    <span className="field-label">Full name</span>
                    <input className="input" value={form.name} onChange={update('name')} required minLength={2} autoComplete="name" />
                  </motion.label>
                )}
              </AnimatePresence>
              <label className="block">
                <span className="field-label">Email</span>
                <input className="input" type="email" value={form.email} onChange={update('email')} required autoComplete="email" />
              </label>
              <label className="block">
                <span className="field-label">Password</span>
                <div className="relative">
                  <input
                    className="input pr-10"
                    type={showPassword ? 'text' : 'password'}
                    value={form.password}
                    onChange={update('password')}
                    required
                    minLength={6}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-slate-400 hover:text-slate-600"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </label>

              {error && (
                <p className="flex items-center gap-2 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">
                  <AlertCircle className="h-4 w-4 shrink-0" /> {error}
                </p>
              )}

              <button type="submit" className="btn-primary w-full py-3" disabled={busy}>
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                {mode === 'login' ? 'Sign in' : 'Create account'}
              </button>
            </form>

            {mode === 'login' && (
              <button
                type="button"
                onClick={() => setForm({ name: '', email: 'demo@voicehire.dev', password: 'Demo@123' })}
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-indigo-200 bg-indigo-50/50 py-2.5 text-sm font-semibold text-indigo-700 transition hover:bg-indigo-50"
              >
                <Sparkles className="h-4 w-4" /> Use the demo account
              </button>
            )}
          </div>
        </motion.div>
      </main>
    </div>
  )
}
