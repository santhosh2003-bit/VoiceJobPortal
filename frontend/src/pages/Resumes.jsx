import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertCircle, Download, FileText, Files, Loader2, MapPin } from 'lucide-react'
import Navbar from '../components/Navbar'
import { api } from '../lib/api'

const when = (iso) => {
  const value = String(iso || '')
  const date = new Date(`${value.replace(' ', 'T')}Z`)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

export default function Resumes() {
  const [items, setItems] = useState(null)
  const [error, setError] = useState('')
  const [downloading, setDownloading] = useState(null)

  useEffect(() => {
    api.savedResumes().then(setItems).catch((e) => setError(e.message))
  }, [])

  const download = async (item) => {
    setDownloading(item.id)
    setError('')
    try {
      saveBlob(await api.downloadSavedResume(item.id), item.filename)
    } catch (e) {
      setError(e.message)
    } finally {
      setDownloading(null)
    }
  }

  return <div className="min-h-screen">
    <Navbar />
    <main className="mx-auto max-w-4xl px-4 pb-16 pt-24 sm:px-6">
      <h1 className="flex items-center gap-2 text-2xl font-extrabold text-slate-900">
        <Files className="h-6 w-6 text-indigo-500" /> My resumes
      </h1>
      <p className="mt-1 text-sm text-slate-500">Your job-tailored PDF resumes are saved to your account for later download. Each job keeps its own latest resume.</p>

      {error && <p role="alert" className="mt-5 flex items-center gap-2 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700"><AlertCircle className="h-4 w-4" />{error}</p>}
      {!items && !error && <div className="card mt-6 flex items-center gap-3 p-6 text-slate-500"><Loader2 className="h-5 w-5 animate-spin" />Loading saved resumes…</div>}
      {items?.length === 0 && <div className="card mt-6 p-10 text-center">
        <FileText className="mx-auto h-9 w-9 text-slate-300" />
        <p className="mt-3 font-semibold text-slate-800">No saved resumes yet</p>
        <p className="mt-1 text-sm text-slate-500">Generate a tailored resume when you apply for a job. It will appear here for your next visit.</p>
        <Link to="/" className="btn-primary mt-4">Find jobs</Link>
      </div>}

      <div className="mt-6 space-y-3">
        {(items || []).map((item) => <article key={item.id} className="card flex flex-wrap items-center gap-4 p-4">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-violet-100 text-violet-700"><FileText className="h-5 w-5" /></span>
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-semibold text-slate-900">{item.title}</h2>
            <p className="text-sm text-slate-500">{item.company}</p>
            <div className="mt-1 flex flex-wrap gap-3 text-xs text-slate-500">
              <span className="flex items-center gap-1"><MapPin className="h-3 w-3" />{item.location}</span>
              <span>Generated {when(item.generated_at)}</span>
            </div>
          </div>
          <button type="button" className="btn-soft" disabled={downloading !== null} onClick={() => download(item)}>
            {downloading === item.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            {downloading === item.id ? 'Preparing…' : 'Download PDF'}
          </button>
        </article>)}
      </div>
    </main>
  </div>
}
