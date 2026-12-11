import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useNavigate } from 'react-router-dom'
import { AlertCircle, AudioLines, FileText, Loader2, SearchX, Sparkles } from 'lucide-react'
import Navbar from '../components/Navbar'
import FilterBar from '../components/FilterBar'
import ActiveFilters from '../components/ActiveFilters'
import JobCard from '../components/JobCard'
import JobDetail from '../components/JobDetail'
import AssistantPanel from '../components/AssistantPanel'
import VoiceLauncher, { FloatingMic } from '../components/VoiceLauncher'
import { useAuth } from '../context/AuthContext'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { useVoiceAssistant } from '../hooks/useVoiceAssistant'
import { api } from '../lib/api'
import { removeChip } from '../lib/format'

const EXAMPLES = [
  'Data analyst jobs in Hyderabad with 2 years experience',
  'Remote React developer jobs',
  'Python jobs paying above 10 lakhs',
  'UI UX design internships',
]
const PANEL_WIDTH = 400

function Skeletons() {
  return Array.from({ length: 6 }, (_, i) => (
    <div key={i} className="card space-y-3 p-5">
      <div className="flex gap-3">
        <div className="skeleton h-11 w-11" />
        <div className="flex-1 space-y-2">
          <div className="skeleton h-4 w-3/4" />
          <div className="skeleton h-3 w-1/2" />
        </div>
      </div>
      <div className="skeleton h-3 w-full" />
      <div className="skeleton h-3 w-5/6" />
      <div className="skeleton h-6 w-2/3" />
    </div>
  ))
}

function downloadResume(blob, job) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${(job?.title || 'tailored-resume').replace(/[^a-z0-9]+/gi, '-')}-resume.pdf`
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

export default function Home() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const isDesktop = useMediaQuery('(min-width: 1024px)')
  const isSmall = useMediaQuery('(max-width: 640px)')

  const [meta, setMeta] = useState(null)
  const [recommendationStatus, setRecommendationStatus] = useState(null)
  const [filters, setFilters] = useState({})
  const [jobs, setJobs] = useState([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState(null)
  const [resumeOffer, setResumeOffer] = useState(null)
  const [resumeBusy, setResumeBusy] = useState(false)
  const [savedResumes, setSavedResumes] = useState([])
  const [showSavedResumes, setShowSavedResumes] = useState(false)
  const [highlight, setHighlight] = useState(null)
  const [voiceKeys, setVoiceKeys] = useState([])
  const [applying, setApplying] = useState(false)
  const [feedbackBusy, setFeedbackBusy] = useState(false)
  const [heroOrbVisible, setHeroOrbVisible] = useState(true)
  const heroOrbRef = useRef(null)

  // the floating mic only appears once the big hero orb has scrolled out of view
  useEffect(() => {
    const el = heroOrbRef.current
    if (!el || !('IntersectionObserver' in window)) return undefined
    const io = new IntersectionObserver(([entry]) => setHeroOrbVisible(entry.isIntersecting), { threshold: 0.2 })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  const skipFetch = useRef(false)
  const screen = useRef({})
  screen.current = { filters, jobs, selected, resumeOffer }

  const markApplied = useCallback((jobId) => {
    setJobs((list) => list.map((j) => (j.id === jobId ? { ...j, applied: true } : j)))
    setSelected((s) => (s && s.id === jobId ? { ...s, applied: true } : s))
  }, [])

  const handleJobFeedback = useCallback(async (jobId, rating) => {
    setFeedbackBusy(true)
    try {
      const status = await api.jobFeedback(jobId, rating)
      const [results, job] = await Promise.all([api.jobs(screen.current.filters), api.job(jobId)])
      setRecommendationStatus(status)
      setJobs(results.jobs)
      setTotal(results.total)
      setSelected(job)
      return rating > 0
        ? 'Thanks. I saved that as a good fit and updated your personal job ranking.'
        : 'Thanks. I saved that this job is not for you and updated your personal job ranking.'
    } finally {
      setFeedbackBusy(false)
    }
  }, [])

  useEffect(() => {
    if (!resumeOffer) { setSavedResumes([]); setShowSavedResumes(false); return undefined }
    let cancelled = false
    api.savedResumes().then((items) => { if (!cancelled) setSavedResumes(items) }).catch(() => {})
    return () => { cancelled = true }
  }, [resumeOffer?.id])

  const handleResumeChoice = useCallback(async (jobId, action, chosenResumeId = null) => {
    const job = screen.current.resumeOffer
    setResumeBusy(true)
    try {
      let resumeId = null
      if (action === 'generate') {
        let generated
        try {
          generated = await api.generateResume(jobId)
        } catch (e) {
          if (e.message.toLowerCase().includes('complete your resume profile')) {
            setResumeOffer(null)
            navigate(`/resume-profile?job=${jobId}`)
            return 'I opened your resume profile. Add your details there, and I will generate the resume and continue the application.'
          }
          throw e
        }
        downloadResume(generated.blob, job)
        resumeId = generated.resumeId
      } else if (action === 'saved') {
        resumeId = chosenResumeId || savedResumes[0]?.id
        if (!resumeId) return 'You do not have a saved resume PDF yet. Generate one first from your resume profile.'
      }
      const result = await api.apply(jobId, resumeId)
      markApplied(jobId)
      setResumeOffer(null)
      if (result.already_applied) return 'You have already applied for this job.'
      if (action === 'generate') return `Your tailored resume is downloaded and associated with your application for ${job?.title || 'this job'}.`
      if (action === 'saved') return `Your saved PDF is associated with your application for ${job?.title || 'this job'}. You can download it from My resumes.`
      return 'Okay, I submitted your application without a resume.'
    } finally {
      setResumeBusy(false)
    }
  }, [markApplied, navigate, savedResumes])

  useEffect(() => {
    api.meta().then(setMeta).catch((e) => setError(e.message))
    api.recommendationStatus().then(setRecommendationStatus).catch(() => {})
  }, [])

  // fetch jobs whenever the filters change (unless the voice assistant already sent the results)
  const filtersKey = JSON.stringify(filters)
  useEffect(() => {
    if (skipFetch.current) {
      skipFetch.current = false
      return undefined
    }
    let cancelled = false
    setLoading(true)
    api.jobs(filters)
      .then((r) => {
        if (cancelled) return
        setJobs(r.jobs)
        setTotal(r.total)
        setError('')
      })
      .catch((e) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [filtersKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const va = useVoiceAssistant({
    getContext: () => ({
      filters: screen.current.filters,
      result_ids: screen.current.jobs.map((j) => j.id),
      current_job_id: screen.current.selected?.id ?? null,
      resume_offer_job_id: screen.current.resumeOffer?.id ?? null,
    }),
    onResponse: (res) => {
      if (res.intent === 'resume_offer' && res.job) setResumeOffer(res.job)
      if (res.jobs) {
        setJobs(res.jobs)
        setTotal(res.total ?? res.jobs.length)
        setLoading(false)
        setError('')
      }
      if (res.filters) {
        const changed = JSON.stringify(res.filters) !== JSON.stringify(screen.current.filters)
        if (changed) skipFetch.current = Boolean(res.jobs)
        setFilters(res.filters)
        setVoiceKeys(res.detected || [])
      }
      if (res.job) {
        setSelected(res.job)
        setHighlight(res.section || null)
      }
      if (res.intent === 'close') setSelected(null)
      if (res.intent === 'apply' && res.job) markApplied(res.job.id)
    },
    onSegment: (section) => setHighlight(section),
    onResumeCommand: handleResumeChoice,
    onJobFeedback: handleJobFeedback,
  })

  // Alt + V opens the assistant and starts listening
  useEffect(() => {
    const onKey = (e) => {
      if (e.altKey && e.key.toLowerCase() === 'v') {
        e.preventDefault()
        va.toggle()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [va.toggle]) // eslint-disable-line react-hooks/exhaustive-deps

  const openJob = useCallback(async (id) => {
    try {
      setSelected(await api.job(id))
      setHighlight(null)
    } catch (e) {
      setError(e.message)
    }
  }, [])

  const closeJob = useCallback(() => {
    setSelected(null)
    setHighlight(null)
  }, [])

  const applyJob = async (id) => {
    const job = screen.current.jobs.find((item) => item.id === id) || screen.current.selected
    if (job) setResumeOffer(job)
  }

  const manualChange = (next) => {
    setVoiceKeys([])
    setFilters(next)
  }

  const offset = va.open && isDesktop ? PANEL_WIDTH : 0
  const firstName = user?.name?.split(' ')[0] || 'there'
  const reading = va.status === 'speaking' && Boolean(highlight)

  return (
    <div className="min-h-screen">
      <Navbar />
      <main className="pt-16 transition-[padding] duration-500" style={{ paddingRight: offset }}>
        {/* hero with the voice assistant */}
        <section className="relative overflow-hidden bg-slate-950 pb-28 pt-10 text-white sm:pt-14">
          <div className="hero-grid absolute inset-0" />
          <div className="absolute -left-32 -top-32 h-96 w-96 animate-drift rounded-full bg-indigo-600/40 blur-3xl" />
          <div className="absolute -right-24 top-10 h-[28rem] w-[28rem] animate-drift-slow rounded-full bg-fuchsia-600/25 blur-3xl" />
          <div className="absolute bottom-0 left-1/3 h-64 w-64 animate-drift rounded-full bg-sky-500/20 blur-3xl" />

          <div className="relative mx-auto grid max-w-6xl items-center gap-8 px-4 sm:px-6 md:grid-cols-[1.35fr_1fr]">
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
              <span className="chip border border-violet-400/30 bg-violet-500/15 text-violet-200">
                <Sparkles className="h-3.5 w-3.5" /> Voice-powered job search
              </span>
              <h1 className="mt-4 text-3xl font-extrabold leading-tight tracking-tight sm:text-5xl">
                Hi {firstName}, find your next job{' '}
                <span className="bg-gradient-to-r from-indigo-300 via-violet-300 to-fuchsia-300 bg-clip-text text-transparent">
                  just by saying it.
                </span>
              </h1>
              <p className="mt-4 max-w-xl text-sm leading-relaxed text-slate-300 sm:text-base">
                Tap the orb and say a role with your filters. The assistant picks out the role, city, experience,
                salary and skills, shows the matching jobs, and reads out the job description, responsibilities and
                requirements of any job you ask about.
              </p>
              <div className="mt-5 flex flex-wrap gap-2">
                {EXAMPLES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => va.ask(t)}
                    className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-indigo-100 transition hover:border-violet-300/50 hover:bg-white/10 sm:text-sm"
                  >
                    "{t}"
                  </button>
                ))}
              </div>
              {meta && (
                <p className="mt-6 text-xs text-slate-400">
                  {meta.total_jobs} open jobs - {meta.companies.length} companies - {meta.locations.length} cities
                </p>
              )}
            </motion.div>
            <motion.div ref={heroOrbRef} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.6, delay: 0.1 }}>
              <VoiceLauncher va={va} size={isSmall ? 170 : 230} />
            </motion.div>
          </div>
        </section>

        <section className="relative z-10 mx-auto -mt-20 max-w-6xl px-4 sm:px-6">
          <FilterBar filters={filters} meta={meta} total={total} onChange={manualChange} onReset={() => manualChange({})} />
        </section>

        <section className="mx-auto max-w-6xl space-y-4 px-4 pb-28 pt-6 sm:px-6">
          <ActiveFilters
            filters={filters}
            voiceKeys={voiceKeys}
            onRemove={(chip) => manualChange(removeChip(filters, chip))}
            onClear={() => manualChange({})}
          />

          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                {loading ? 'Searching...' : `${total} job${total === 1 ? '' : 's'} match`}
              </h2>
              <p className="flex items-center gap-1 text-xs text-slate-500">
                <AudioLines className="h-3.5 w-3.5 text-violet-500" />
                Say "open job 2" or "tell me about the first one" to hear any job.
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {recommendationStatus?.trained
                  ? `Personal ranking learned from ${recommendationStatus.positive_count} good-fit and ${recommendationStatus.negative_count} not-for-me ratings.`
                  : recommendationStatus?.needs_more_signal
                    ? 'Your ratings do not yet show a consistent preference in the available job details, so results remain profile- and search-based.'
                    : `Personal ranking is waiting for ${recommendationStatus?.minimum_per_class ?? 8} good-fit and ${recommendationStatus?.minimum_per_class ?? 8} not-for-me ratings (${recommendationStatus?.positive_count ?? 0} and ${recommendationStatus?.negative_count ?? 0} so far).`}
                {' '}It does not predict your chance of getting hired.
              </p>
            </div>
          </div>

          {error && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              <AlertCircle className="h-4 w-4" /> {error}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {loading && !jobs.length ? (
              <Skeletons />
            ) : (
              <AnimatePresence mode="popLayout">
                {jobs.map((job, i) => (
                  <JobCard key={job.id} job={job} index={i} active={selected?.id === job.id} onOpen={openJob} />
                ))}
              </AnimatePresence>
            )}
          </div>

          {!loading && !jobs.length && !error && (
            <div className="card flex flex-col items-center px-6 py-14 text-center">
              <SearchX className="h-10 w-10 text-slate-300" />
              <h3 className="mt-3 font-bold text-slate-800">No jobs match these filters</h3>
              <p className="mt-1 text-sm text-slate-500">Remove a filter above, or ask the assistant for something else.</p>
              <button type="button" className="btn-soft mt-4" onClick={() => manualChange({})}>Clear filters</button>
            </div>
          )}
        </section>
      </main>

      <JobDetail
        job={selected}
        highlight={highlight}
        onClose={closeJob}
        onApply={applyJob}
        applying={applying}
        onListen={() => va.ask('read everything about this job', { silent: true })}
        reading={reading}
        feedback={selected?.user_feedback || 0}
        feedbackBusy={feedbackBusy}
        onFeedback={(id, rating) => handleJobFeedback(id, rating).catch((e) => setError(e.message))}
        rightOffset={offset}
      />
      <AnimatePresence>
        {resumeOffer && (
          <motion.div className="fixed inset-0 z-[80] grid place-items-center bg-slate-950/60 p-4 backdrop-blur-sm"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.section role="dialog" aria-modal="true" aria-labelledby="resume-offer-title"
              className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl"
              initial={{ y: 16, scale: 0.98 }} animate={{ y: 0, scale: 1 }} exit={{ y: 8, scale: 0.98 }}>
              <div className="grid h-12 w-12 place-items-center rounded-2xl bg-violet-100 text-violet-700"><FileText className="h-6 w-6" /></div>
              <h2 id="resume-offer-title" className="mt-4 text-xl font-extrabold text-slate-900">Choose a resume for this application</h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">Generate a tailored PDF, choose one you saved earlier, or apply without a resume. A selected PDF is associated with this portal application and remains available in My resumes. You can say â€œyesâ€ or â€œnoâ€ to the voice assistant.</p>
              <div className="mt-5 grid gap-2 sm:grid-cols-2">
                <button type="button" className="btn-primary justify-center" disabled={resumeBusy} onClick={() => handleResumeChoice(resumeOffer.id, 'generate').catch((e) => setError(e.message))}>
                  {resumeBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />} Generate and apply
                </button>
                <button type="button" className="btn-soft justify-center" disabled={resumeBusy || !savedResumes.length} onClick={() => setShowSavedResumes((value) => !value)}>Use a saved PDF ({savedResumes.length})</button>
              {showSavedResumes && <div className="mt-3 max-h-48 space-y-2 overflow-y-auto">{savedResumes.map((resume) => <div key={resume.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3"><div className="min-w-0"><p className="truncate text-sm font-semibold text-slate-800">{resume.filename}</p><p className="text-xs text-slate-500">{resume.title || 'Saved resume'} · {resume.company || 'Personal'}</p></div><button type="button" className="btn-primary shrink-0 px-3 py-2 text-xs" disabled={resumeBusy} onClick={() => handleResumeChoice(resumeOffer.id, 'saved', resume.id).catch((e) => setError(e.message))}>Use this PDF</button></div>)}</div>}
              <button type="button" className="btn-soft mt-2 w-full justify-center" disabled={resumeBusy} onClick={() => handleResumeChoice(resumeOffer.id, 'skip').catch((e) => setError(e.message))}>Apply without resume</button>
              </div>
              <button type="button" className="mt-3 w-full py-2 text-sm text-slate-500 hover:text-slate-800" disabled={resumeBusy} onClick={() => setResumeOffer(null)}>Cancel</button>
            </motion.section>
          </motion.div>
        )}
      </AnimatePresence>
      <AssistantPanel va={va} isDesktop={isDesktop} />
      <AnimatePresence>{!va.open && !heroOrbVisible && <FloatingMic va={va} />}</AnimatePresence>
    </div>
  )
}
