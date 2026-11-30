export const cn = (...parts) => parts.filter(Boolean).join(' ')

export const titleCase = (s = '') =>
  s.replace(/\b(ui|ux|qa|hr|bi|ai)\b/gi, (m) => m.toUpperCase()).replace(/\b[a-z]/g, (c) => c.toUpperCase())

const num = (x) => String(Number(x))

const LEVEL_LABEL = { Internship: 'Internship', Entry: 'Entry level', Mid: 'Mid level', Senior: 'Senior', Lead: 'Lead' }
const SORT_LABEL = { latest: 'Newest first', salary_desc: 'Highest salary', salary_asc: 'Lowest salary' }

export function experienceText(f) {
  if (f.experience_max != null && f.experience_max !== f.experience) return `${num(f.experience)}-${num(f.experience_max)} yrs`
  if (Number(f.experience) === 0) return 'Fresher'
  return `${num(f.experience)} yr${Number(f.experience) === 1 ? '' : 's'}`
}

export function salaryText(f) {
  const a = f.min_salary
  const b = f.max_salary
  if (a != null && b != null) return `₹${num(a)}-${num(b)} LPA`
  if (a != null) return `₹${num(a)}+ LPA`
  return `Up to ₹${num(b)} LPA`
}

export function postedText(days) {
  if (Number(days) === 1) return 'Last 24 hours'
  return `Last ${days} days`
}

/** One removable chip per active filter (skills get one chip each). */
export function filterChips(f = {}) {
  const chips = []
  if (f.role) chips.push({ id: 'role', keys: ['role'], label: 'Role', value: titleCase(f.role) })
  if (f.exclude_role?.length) chips.push({ id: 'exclude_role', keys: ['exclude_role'], label: 'Avoid', value: f.exclude_role.map(titleCase).join(' / ') })
  if (f.exclude_category?.length) chips.push({ id: 'exclude_category', keys: ['exclude_category'], label: 'Avoid category', value: f.exclude_category.join(' / ') })
  if (f.q) chips.push({ id: 'q', keys: ['q'], label: 'Keyword', value: `"${f.q}"` })
  if (f.category) chips.push({ id: 'category', keys: ['category'], label: 'Category', value: f.category })
  for (const skill of f.skills || []) chips.push({ id: `skill:${skill}`, keys: ['skills'], item: skill, label: 'Skill', value: skill })
  if (f.exclude_skills?.length) chips.push({ id: 'exclude_skills', keys: ['exclude_skills'], label: 'Avoid skills', value: f.exclude_skills.join(' / ') })
  if (f.company) chips.push({ id: 'company', keys: ['company'], label: 'Company', value: f.company })
  if (f.location?.length) chips.push({ id: 'location', keys: ['location'], label: 'Location', value: f.location.join(' / ') })
  if (f.exclude_location?.length) chips.push({ id: 'exclude_location', keys: ['exclude_location'], label: 'Avoid location', value: f.exclude_location.join(' / ') })
  if (f.work_mode) chips.push({ id: 'work_mode', keys: ['work_mode'], label: 'Mode', value: f.work_mode })
  if (f.exclude_work_mode?.length) chips.push({ id: 'exclude_work_mode', keys: ['exclude_work_mode'], label: 'Avoid mode', value: f.exclude_work_mode.join(' / ') })
  if (f.job_type) chips.push({ id: 'job_type', keys: ['job_type'], label: 'Type', value: f.job_type })
  if (f.exclude_job_type?.length) chips.push({ id: 'exclude_job_type', keys: ['exclude_job_type'], label: 'Avoid type', value: f.exclude_job_type.join(' / ') })
  if (f.level) chips.push({ id: 'level', keys: ['level'], label: 'Level', value: LEVEL_LABEL[f.level] || f.level })
  if (f.exclude_level?.length) chips.push({ id: 'exclude_level', keys: ['exclude_level'], label: 'Avoid level', value: f.exclude_level.map((level) => LEVEL_LABEL[level] || level).join(' / ') })
  if (f.experience != null) chips.push({ id: 'experience', keys: ['experience', 'experience_max'], label: 'Experience', value: experienceText(f) })
  if (f.min_salary != null || f.max_salary != null) chips.push({ id: 'salary', keys: ['min_salary', 'max_salary'], label: 'Salary', value: salaryText(f) })
  if (f.exclude_salary_ranges?.length) {
    const ranges = f.exclude_salary_ranges.map((range) => `₹${num(range.min)}-${num(range.max)} LPA`)
    chips.push({ id: 'exclude_salary_ranges', keys: ['exclude_salary_ranges'], label: 'Avoid salary', value: ranges.join(' / ') })
  }
  if (f.posted_within) chips.push({ id: 'posted', keys: ['posted_within'], label: 'Posted', value: postedText(f.posted_within) })
  if (f.sort) chips.push({ id: 'sort', keys: ['sort'], label: 'Sort', value: SORT_LABEL[f.sort] || f.sort })
  return chips
}

export function removeChip(filters, chip) {
  const next = { ...filters }
  if (chip.item) {
    next.skills = (next.skills || []).filter((s) => s !== chip.item)
    if (!next.skills.length) delete next.skills
    return next
  }
  for (const key of chip.keys) delete next[key]
  return next
}

export const isDetected = (chip, detected = []) => chip.keys.some((k) => detected.includes(k))

export const initials = (name = '') =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('')
