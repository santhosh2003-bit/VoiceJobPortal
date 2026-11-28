import { useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AudioLines, Briefcase, Building2, CalendarDays, CheckCircle2, Clock, FileText, Gift, GraduationCap, Headphones,
  IndianRupee, Layers, ListChecks, Loader2, MapPin, Sparkles, Star, Target, Users, Volume2, Wifi, X,
  ThumbsDown, ThumbsUp,
} from 'lucide-react'
import { CompanyBadge } from './JobCard'
import { cn } from '../lib/format'

function Section({ id, title, icon: Icon, live, speaking, children }) {
  return (
    <section data-section={id} className={cn('scroll-mt-3 rounded-2xl p-4 transition-colors duration-300', live && 'section-live')}>
      <h3 className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500">
        <Icon className="h-4 w-4 text-indigo-500" />
        {title}
        {live && (
          <span className="chip ml-auto bg-indigo-600 normal-case tracking-normal text-white">
            {speaking ? <><Volume2 className="h-3 w-3" /> Reading aloud</> : <><AudioLines className="h-3 w-3" /> Asked by voice</>}
          </span>
        )}
      </h3>
      {children}
    </section>
  )
}

function Fact({ icon: Icon, label, value }) {
  return (
    <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
        <Icon className="h-3.5 w-3.5" /> {label}
      </p>
      <p className="mt-1 text-sm font-semibold text-slate-800">{value}</p>
    </div>
  )
}

function Numbered({ items }) {
  return (
    <ol className="space-y-2">
      {items.map((item, i) => (
        <li key={item} className="flex gap-3 text-sm leading-relaxed text-slate-700">
          <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">{i + 1}</span>
          {item}
        </li>
      ))}
    </ol>
  )
}

function Checks({ items, icon: Icon = CheckCircle2, color = 'text-emerald-500' }) {
  return (
    <ul className="space-y-2">
      {items.map((item) => (
        <li key={item} className="flex gap-2.5 text-sm leading-relaxed text-slate-700">
          <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', color)} />
          {item}
        </li>
      ))}
    </ul>
  )
}

export default function JobDetail({ job, highlight, onClose, onApply, applying, onListen, reading,
  feedback = 0, feedbackBusy = false, onFeedback = () => {}, rightOffset = 0 }) {
  const scrollRef = useRef(null)

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 })
  }, [job?.id])

  useEffect(() => {
    if (!highlight || !scrollRef.current) return
    scrollRef.current.querySelector(`[data-section="${highlight}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [highlight, job?.id])

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const live = (id) => highlight === id

  return (
    <AnimatePresence>
      {job && (
        <>
          <motion.div
            key="backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed bottom-0 left-0 top-16 z-40 bg-slate-900/30 backdrop-blur-[2px]"
            style={{ right: rightOffset }}
            onClick={onClose}
          />
          <motion.aside
            key="drawer"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 32, stiffness: 300 }}
            className="fixed bottom-0 top-16 z-40 flex w-full flex-col bg-white shadow-2xl sm:w-[600px]"
            style={{ right: rightOffset }}
            aria-label={`${job.title} details`}
          >
            <header className="border-b border-slate-100 p-5">
              <div className="flex items-start gap-3">
                <CompanyBadge job={job} size="h-14 w-14 text-base" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-slate-400">{job.code} - {job.category}</p>
                  <h2 className="text-xl font-extrabold leading-tight text-slate-900">{job.title}</h2>
                  <p className="text-sm font-medium text-slate-500">{job.company} - {job.location}</p>
                </div>
                <button type="button" onClick={onClose} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Close job details">
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                {job.applied ? (
                  <span className="btn-soft cursor-default border-emerald-200 bg-emerald-50 text-emerald-700 hover:text-emerald-700">
                    <CheckCircle2 className="h-4 w-4" /> Applied
                  </span>
                ) : (
                  <button type="button" className="btn-primary" onClick={() => onApply(job.id)} disabled={applying}>
                    {applying ? <Loader2 className="h-4 w-4 animate-spin" /> : <Briefcase className="h-4 w-4" />} Apply now
                  </button>
                )}
                <button type="button" className="btn-soft" onClick={onListen}>
                  {reading ? <Volume2 className="h-4 w-4 animate-pulse text-indigo-600" /> : <Headphones className="h-4 w-4" />}
                  {reading ? 'Reading...' : 'Listen to full details'}
                </button>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                <span className="mr-1 text-xs text-slate-500">Help personalize your results:</span>
                <button type="button" disabled={feedbackBusy} aria-pressed={feedback === 1}
                  onClick={() => onFeedback(job.id, 1)}
                  className={`inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${feedback === 1 ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-slate-200 text-slate-600 hover:border-emerald-300 hover:text-emerald-700'}`}>
                  <ThumbsUp className="h-3.5 w-3.5" /> Good fit
                </button>
                <button type="button" disabled={feedbackBusy} aria-pressed={feedback === -1}
                  onClick={() => onFeedback(job.id, -1)}
                  className={`inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${feedback === -1 ? 'border-rose-300 bg-rose-50 text-rose-800' : 'border-slate-200 text-slate-600 hover:border-rose-300 hover:text-rose-700'}`}>
                  <ThumbsDown className="h-3.5 w-3.5" /> Not for me
                </button>
              </div>
            </header>

            <div ref={scrollRef} className="scroll-thin flex-1 space-y-2 overflow-y-auto p-3 sm:p-4">
              <Section id="overview" title="Overview" icon={Layers} speaking={reading} live={live('overview')}>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <Fact icon={Clock} label="Experience" value={job.experience_label} />
                  <Fact icon={IndianRupee} label="Salary" value={job.salary_label} />
                  <Fact icon={MapPin} label="Location" value={job.location} />
                  <Fact icon={Wifi} label="Work mode" value={job.work_mode} />
                  <Fact icon={Briefcase} label="Job type" value={job.job_type} />
                  <Fact icon={Target} label="Level" value={job.level} />
                  <Fact icon={Users} label="Openings" value={job.openings} />
                  <Fact icon={CalendarDays} label="Posted" value={job.posted_label} />
                  <Fact icon={Building2} label="Industry" value={job.industry} />
                </div>
              </Section>

              <Section id="description" title="Job description" icon={FileText} speaking={reading} live={live('description')}>
                <p className="text-sm leading-relaxed text-slate-700">{job.description}</p>
              </Section>

              <Section id="responsibilities" title="Roles and responsibilities" icon={ListChecks} speaking={reading} live={live('responsibilities')}>
                <Numbered items={job.responsibilities} />
              </Section>

              <Section id="requirements" title="Requirements" icon={CheckCircle2} speaking={reading} live={live('requirements')}>
                <Checks items={job.requirements} />
              </Section>

              <Section id="skills" title="Skills" icon={Sparkles} speaking={reading} live={live('skills')}>
                <div className="flex flex-wrap gap-2">
                  {job.skills.map((s) => (
                    <span key={s} className="chip border border-indigo-100 bg-indigo-50 px-3 py-1.5 text-sm text-indigo-700">{s}</span>
                  ))}
                </div>
              </Section>

              <Section id="nice_to_have" title="Good to have" icon={Star} speaking={reading} live={live('nice_to_have')}>
                <Checks items={job.nice_to_have} icon={Star} color="text-amber-400" />
              </Section>

              <Section id="benefits" title="Benefits" icon={Gift} speaking={reading} live={live('benefits')}>
                <Checks items={job.benefits} icon={Gift} color="text-fuchsia-500" />
              </Section>

              <Section id="education" title="Education" icon={GraduationCap} speaking={reading} live={live('education')}>
                <p className="text-sm text-slate-700">{job.education}</p>
              </Section>

              <Section id="company" title={`About ${job.company_info.name}`} icon={Building2} speaking={reading} live={live('company')}>
                <p className="text-sm leading-relaxed text-slate-700">{job.company_info.about}</p>
                <div className="mt-3 flex flex-wrap gap-2 text-xs">
                  <span className="chip bg-slate-100 text-slate-600">{job.company_info.industry}</span>
                  <span className="chip bg-slate-100 text-slate-600">{job.company_info.size} employees</span>
                  <span className="chip bg-slate-100 text-slate-600">HQ: {job.company_info.headquarters}</span>
                </div>
              </Section>
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  )
}
