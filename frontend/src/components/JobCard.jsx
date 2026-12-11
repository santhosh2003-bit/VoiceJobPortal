import { motion } from 'framer-motion'
import { Briefcase, CheckCircle2, Clock, MapPin, Wifi } from 'lucide-react'
import { cn } from '../lib/format'

const MODE_STYLE = {
  Remote: 'bg-emerald-50 text-emerald-700',
  Hybrid: 'bg-sky-50 text-sky-700',
  'On-site': 'bg-amber-50 text-amber-700',
}

export function CompanyBadge({ job, size = 'h-11 w-11 text-sm' }) {
  return (
    <span
      className={cn('grid shrink-0 place-items-center rounded-xl font-bold text-white shadow-sm', size)}
      style={{ background: `linear-gradient(135deg, ${job.brand_color}, ${job.brand_color}cc)` }}
      aria-hidden="true"
    >
      {job.company_initials}
    </span>
  )
}

export default function JobCard({ job, index, active, onOpen }) {
  const open = () => onOpen(job.id)
  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.25, delay: Math.min(index, 8) * 0.03 }}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          open()
        }
      }}
      role="button"
      tabIndex={0}
      aria-label={`Job ${index + 1}: ${job.title} at ${job.company}`}
      className={cn(
        'card group relative flex cursor-pointer flex-col p-5 transition hover:-translate-y-0.5 hover:border-indigo-200 hover:shadow-lg hover:shadow-indigo-500/10 focus:outline-none focus-visible:ring-4 focus-visible:ring-indigo-100',
        active && 'border-indigo-300 ring-2 ring-indigo-400',
      )}
    >
      <span
        className={cn(
          'absolute right-4 top-4 grid h-7 min-w-[1.75rem] place-items-center rounded-full px-2 text-xs font-bold',
          active ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-500',
        )}
        title={`Say "open job ${index + 1}"`}
      >
        #{index + 1}
      </span>
      <div className="flex items-start gap-3 pr-10">
        <CompanyBadge job={job} />
        <div className="min-w-0">
          <h3 className="font-semibold leading-snug text-slate-900 group-hover:text-indigo-700">{job.title}</h3>
          <p className="truncate text-sm text-slate-500">{job.company}</p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-1.5">
        <span className="chip bg-slate-100 text-slate-700"><MapPin className="h-3 w-3" />{job.location}</span>
        <span className={cn('chip', MODE_STYLE[job.work_mode])}><Wifi className="h-3 w-3" />{job.work_mode}</span>
        <span className="chip bg-slate-100 text-slate-700"><Briefcase className="h-3 w-3" />{job.job_type}</span>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 text-sm">
        <span className="flex items-center gap-1.5 text-slate-600"><Clock className="h-4 w-4 text-slate-400" />{job.experience_label}</span>
        <span className="font-bold text-emerald-700">{job.salary_label}</span>
      </div>

      <p className="mt-3 line-clamp-2 text-sm text-slate-600">{job.snippet}</p>
      {job.recommendation_reason && job.recommendation_reason !== 'Ranked by your search filters' && (
        <p className="mt-2 text-xs font-medium text-violet-700">{job.recommendation_reason}</p>
      )}

      <div className="mt-3 flex flex-wrap gap-1.5">
        {job.skills.slice(0, 4).map((s) => (
          <span key={s} className="chip border border-indigo-100 bg-indigo-50/60 text-indigo-700">{s}</span>
        ))}
        {job.skills.length > 4 && <span className="chip text-slate-400">+{job.skills.length - 4}</span>}
      </div>

      <div className="mt-auto flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500 [margin-top:1rem]">
        <span>{job.posted_label} - {job.openings} opening{job.openings === 1 ? '' : 's'}</span>
        {job.applied ? (
          <span className="chip bg-emerald-50 text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" />Applied</span>
        ) : (
          <span className="font-semibold text-indigo-600 group-hover:underline">View details</span>
        )}
      </div>
    </motion.article>
  )
}
