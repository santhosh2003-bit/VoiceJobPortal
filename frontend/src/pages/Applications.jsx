import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { AlertCircle, ClipboardCheck, MapPin, Wifi } from 'lucide-react'
import Navbar from '../components/Navbar'
import { CompanyBadge } from '../components/JobCard'
import { api } from '../lib/api'

const when = (iso) => {
  const d = new Date(`${iso.replace(' ', 'T')}Z`)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

export default function Applications() {
  const [items, setItems] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api.applications().then(setItems).catch((e) => setError(e.message))
  }, [])

  return (
    <div className="min-h-screen">
      <Navbar />
      <main className="mx-auto max-w-4xl px-4 pb-16 pt-24 sm:px-6">
        <h1 className="flex items-center gap-2 text-2xl font-extrabold text-slate-900">
          <ClipboardCheck className="h-6 w-6 text-indigo-500" /> My applications
        </h1>
        <p className="mt-1 text-sm text-slate-500">Jobs you applied to from the portal or by voice.</p>

        {error && (
          <p className="mt-6 flex items-center gap-2 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">
            <AlertCircle className="h-4 w-4" /> {error}
          </p>
        )}

        {items && items.length === 0 && (
          <div className="card mt-6 p-10 text-center">
            <p className="font-semibold text-slate-800">No applications yet</p>
            <p className="mt-1 text-sm text-slate-500">Open a job and say "apply for this job".</p>
            <Link to="/" className="btn-primary mt-4">Find jobs</Link>
          </div>
        )}

        <div className="mt-6 space-y-3">
          {(items || []).map(({ job, status, applied_at: appliedAt, resume }, i) => (
            <motion.div
              key={job.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.04 }}
              className="card flex flex-wrap items-center gap-4 p-4"
            >
              <CompanyBadge job={job} />
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-slate-900">{job.title}</p>
                <p className="text-sm text-slate-500">{job.company}</p>
                <div className="mt-1 flex flex-wrap gap-3 text-xs text-slate-500">
                  <span className="flex items-center gap-1"><MapPin className="h-3 w-3" />{job.location}</span>
                  <span className="flex items-center gap-1"><Wifi className="h-3 w-3" />{job.work_mode}</span>
                  <span className="font-semibold text-emerald-700">{job.salary_label}</span>
                </div>
                {resume && <p className="mt-2 text-xs text-violet-700">Resume associated: {resume.filename} · available in <Link className="underline" to="/resumes">My resumes</Link></p>}
              </div>
              <div className="text-right">
                <span className="chip bg-emerald-50 text-emerald-700">{status}</span>
                <p className="mt-1 text-xs text-slate-400">{when(appliedAt)}</p>
              </div>
            </motion.div>
          ))}
        </div>
      </main>
    </div>
  )
}
