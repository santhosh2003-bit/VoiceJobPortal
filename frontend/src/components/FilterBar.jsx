import { useEffect, useState } from 'react'
import { RotateCcw, Search, SlidersHorizontal } from 'lucide-react'

const EXPERIENCE = [['', 'Any'], ['0', 'Fresher'], ['1', '1 year'], ['2', '2 years'], ['3', '3 years'], ['5', '5 years'], ['8', '8 years'], ['10', '10+ years']]
const SALARY = [['', 'Any'], ['3', '3 LPA+'], ['5', '5 LPA+'], ['8', '8 LPA+'], ['10', '10 LPA+'], ['15', '15 LPA+'], ['20', '20 LPA+'], ['30', '30 LPA+']]
const POSTED = [['', 'Any time'], ['1', 'Last 24 hours'], ['3', 'Last 3 days'], ['7', 'Last 7 days'], ['30', 'Last 30 days']]
const SORT = [['', 'Best match'], ['latest', 'Newest first'], ['salary_desc', 'Highest salary'], ['salary_asc', 'Lowest salary']]

/** Adds the current value as an option when voice set something not in the list (e.g. 6 LPA). */
function withCurrent(options, value, label) {
  if (value === '' || value == null || options.some(([v]) => v === String(value))) return options
  return [...options, [String(value), label(value)]]
}

function Field({ label, children, className = '' }) {
  return (
    <label className={className}>
      <span className="field-label">{label}</span>
      {children}
    </label>
  )
}

export default function FilterBar({ filters, meta, onChange, onReset, total }) {
  const [keyword, setKeyword] = useState(filters.q || '')
  useEffect(() => setKeyword(filters.q || ''), [filters.q])

  // debounce typing in the keyword box
  useEffect(() => {
    if ((filters.q || '') === keyword.trim()) return undefined
    const t = setTimeout(() => onChange({ ...filters, q: keyword.trim() || undefined }), 350)
    return () => clearTimeout(t)
  }, [keyword]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = (key, value, cast = (v) => v) => {
    const next = { ...filters }
    if (value === '' || value == null) delete next[key]
    else next[key] = cast(value)
    if (key === 'experience') delete next.experience_max
    if (key === 'min_salary') delete next.max_salary
    onChange(next)
  }

  const locations = meta?.locations || []
  const locValue = filters.location?.length === 1 ? filters.location[0] : filters.location?.length > 1 ? '__multi' : ''
  const expValue = filters.experience_max != null ? '__range' : filters.experience ?? ''
  const expOptions = withCurrent(EXPERIENCE, filters.experience_max != null ? '' : filters.experience, (v) => `${v} years`)

  return (
    <div className="card p-4 shadow-xl shadow-slate-900/5 sm:p-5">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-sm font-bold text-slate-800">
          <SlidersHorizontal className="h-4 w-4 text-indigo-500" /> Filter jobs
          <span className="font-medium text-slate-400">- or just tell the voice assistant</span>
        </h2>
        <button type="button" onClick={onReset} className="flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-indigo-600">
          <RotateCcw className="h-3.5 w-3.5" /> Reset
        </button>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Field label="Keyword" className="col-span-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              className="input pl-9"
              placeholder="Title, skill or company"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
          </div>
        </Field>
        <Field label="Location">
          <select className="select" value={locValue} onChange={(e) => set('location', e.target.value, (v) => [v])}>
            <option value="">All cities</option>
            {locValue === '__multi' && <option value="__multi">{filters.location.join(' / ')}</option>}
            {locations.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </Field>
        <Field label="Category">
          <select className="select" value={filters.category || ''} onChange={(e) => set('category', e.target.value)}>
            <option value="">All categories</option>
            {(meta?.categories || []).map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
        <Field label="Work mode">
          <select className="select" value={filters.work_mode || ''} onChange={(e) => set('work_mode', e.target.value)}>
            <option value="">Any</option>
            {(meta?.work_modes || []).map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </Field>
        <Field label="Job type">
          <select className="select" value={filters.job_type || ''} onChange={(e) => set('job_type', e.target.value)}>
            <option value="">Any</option>
            {(meta?.job_types || []).map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </Field>
        <Field label="Experience">
          <select className="select" value={String(expValue)} onChange={(e) => set('experience', e.target.value, Number)}>
            {filters.experience_max != null && (
              <option value="__range">{filters.experience}-{filters.experience_max} years</option>
            )}
            {expOptions.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <Field label="Min salary">
          <select className="select" value={String(filters.min_salary ?? '')} onChange={(e) => set('min_salary', e.target.value, Number)}>
            {withCurrent(SALARY, filters.min_salary, (v) => `${v} LPA+`).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <Field label="Posted">
          <select className="select" value={String(filters.posted_within ?? '')} onChange={(e) => set('posted_within', e.target.value, Number)}>
            {withCurrent(POSTED, filters.posted_within, (v) => `Last ${v} days`).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <Field label="Sort by">
          <select className="select" value={filters.sort || ''} onChange={(e) => set('sort', e.target.value)}>
            {SORT.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <div className="col-span-2 flex items-end sm:col-span-1">
          <div className="w-full rounded-xl bg-indigo-50 px-3 py-2.5 text-center text-sm font-semibold text-indigo-700">
            {total} job{total === 1 ? '' : 's'} found
          </div>
        </div>
      </div>
    </div>
  )
}
