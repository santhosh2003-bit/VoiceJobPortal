const BASE = import.meta.env.VITE_API_URL || '/api'
const TOKEN_KEY = 'voicehire_token'

export function storeGet(key) {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}
export function storeSet(key, value) {
  try {
    if (value === null || value === undefined) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, value)
  } catch {
    /* storage can be blocked; the app still works for this session */
  }
}

let token = storeGet(TOKEN_KEY)
let onUnauthorized = null

export const getToken = () => token
export function setToken(next) {
  token = next
  storeSet(TOKEN_KEY, next)
}
export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn
}

function toQuery(filters) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters || {})) {
    if (value === null || value === undefined || value === '') continue
    if (Array.isArray(value)) {
      if (value.length) {
        const serialized = value.some((item) => item && typeof item === 'object') ? JSON.stringify(value) : value.join(',')
        params.set(key, serialized)
      }
    } else params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `?${qs}` : ''
}

async function request(path, { method = 'GET', body, params, signal } = {}) {
  let res
  try {
    res = await fetch(`${BASE}${path}${params ? toQuery(params) : ''}`, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal,
    })
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    throw new Error('Cannot reach the server. Make sure the backend is running on port 8000.')
  }
  const data = await res.json().catch(() => null)
  if (res.status === 401 && token && !path.startsWith('/auth/')) onUnauthorized?.()
  if (!res.ok) {
    const detail = data?.detail
    const message = typeof detail === 'string'
      ? detail
      : Array.isArray(detail)
        ? detail.map((d) => d.msg?.replace(/^Value error, /, '')).join('. ')
        : `Request failed (${res.status})`
    throw new Error(message)
  }
  return data
}

export const api = {
  login: (email, password) => request('/auth/login', { method: 'POST', body: { email, password } }),
  register: (name, email, password) => request('/auth/register', { method: 'POST', body: { name, email, password } }),
  me: () => request('/auth/me'),
  meta: () => request('/meta'),
  jobs: (filters) => request('/jobs', { params: filters }),
  job: (id) => request(`/jobs/${id}`),
  apply: (id, resumeId = null) => request(`/jobs/${id}/apply`, {
    method: 'POST', ...(resumeId ? { body: { resume_id: resumeId } } : {}),
  }),
  applications: () => request('/applications'),
  recommendationStatus: () => request('/recommendations/status'),
  jobFeedback: (jobId, rating) => request(`/jobs/${jobId}/feedback`, { method: 'POST', body: { rating } }),
  resumeProfile: () => request('/resume/profile'),
  saveResumeProfile: (profile) => request('/resume/profile', { method: 'PUT', body: profile }),
  savedResumes: () => request('/resumes'),
  generateResume: async (jobId) => {
    let res
    try {
      res = await fetch(`${BASE}/jobs/${jobId}/resume`, {
        method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
    } catch {
      throw new Error('Cannot reach the server. Make sure the backend is running on port 8000.')
    }
    if (!res.ok) {
      const data = await res.json().catch(() => null)
      throw new Error(typeof data?.detail === 'string' ? data.detail : `Resume generation failed (${res.status})`)
    }
    return { blob: await res.blob(), resumeId: Number(res.headers.get('X-Resume-Id')) || null }
  },
  downloadSavedResume: async (resumeId) => {
    let res
    try {
      res = await fetch(`${BASE}/resumes/${resumeId}/download`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
    } catch {
      throw new Error('Cannot reach the server. Make sure the backend is running on port 8000.')
    }
    if (!res.ok) {
      const data = await res.json().catch(() => null)
      throw new Error(typeof data?.detail === 'string' ? data.detail : `Resume download failed (${res.status})`)
    }
    return res.blob()
  },
  assistant: (payload, { signal } = {}) => request('/assistant', { method: 'POST', body: payload, signal }),
  voiceConfig: () => request('/voice/config'),
  transcribe: (audio, language, { signal } = {}) => request('/voice/transcribe', { method: 'POST', body: { audio, language }, signal }),
}
