import * as SecureStore from 'expo-secure-store'

// Android emulator reaches the host machine through 10.0.2.2. Set
// EXPO_PUBLIC_API_URL to your computer's LAN URL to use a physical device.
export const API_BASE = (process.env.EXPO_PUBLIC_API_URL).replace(/\/$/, '')

const TOKEN_KEY = 'voicehire_token'
const SPEECH_VOICE_KEY = 'voicehire_speech_voice'
let token = null

export async function loadSpeechVoice() {
  return SecureStore.getItemAsync(SPEECH_VOICE_KEY)
}

export async function saveSpeechVoice(identifier) {
  if (identifier) await SecureStore.setItemAsync(SPEECH_VOICE_KEY, identifier)
  else await SecureStore.deleteItemAsync(SPEECH_VOICE_KEY)
}

export async function loadToken() {
  token = await SecureStore.getItemAsync(TOKEN_KEY)
  return token
}
export async function saveToken(value) {
  token = value || null
  if (token) await SecureStore.setItemAsync(TOKEN_KEY, token)
  else await SecureStore.deleteItemAsync(TOKEN_KEY)
}
export function getToken() { return token }

async function request(path, { method = 'GET', body, response = 'json', signal } = {}) {
  let result
  try {
    result = await fetch(`${API_BASE}${path}`, {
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
    throw new Error(`Cannot connect to ${API_BASE}. Set EXPO_PUBLIC_API_URL to an address reachable by this phone.`)
  }
  if (!result.ok) {
    const data = await result.json().catch(() => null)
    const detail = data?.detail
    throw new Error(typeof detail === 'string' ? detail : Array.isArray(detail) ? detail.map((item) => item.msg).join('. ') : `Request failed (${result.status})`)
  } 
  if (response === 'blob') {
    const contentType = result.headers.get('Content-Type') || ''
    if (!contentType.toLowerCase().includes('application/pdf')) {
      throw new Error('The server did not return a PDF. Please retry resume generation.')
    }
    const data = await result.blob()
    if (!data.size) throw new Error('The server returned an empty PDF. Please retry resume generation.')
    return { data, headers: result.headers }
  }
  return result.json()
}

export const api = {
  login: (email, password) => request('/auth/login', { method: 'POST', body: { email, password } }),
  register: (name, email, password) => request('/auth/register', { method: 'POST', body: { name, email, password } }),
  me: () => request('/auth/me'),
  jobs: (filters = {}) => {
    const params = new URLSearchParams()
    Object.entries(filters).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        const serialized = Array.isArray(value)
          ? value.some((item) => item && typeof item === 'object') ? JSON.stringify(value) : value.join(',')
          : String(value)
        params.set(key, serialized)
      }
    })
    return request(`/jobs${params.size ? `?${params}` : ''}`)
  },
  job: (id) => request(`/jobs/${id}`),
  assistant: (payload, { signal } = {}) => request('/assistant', { method: 'POST', body: payload, signal }),
  // Cohere rewrite of free speech into an app command (for pages whose commands run on the phone)
  interpret: (payload) => request('/assistant/interpret', { method: 'POST', body: payload }),
  // natural wording for messages the phone speaks itself (profile, applications, saved resumes)
  phrase: (payload, { signal } = {}) => request('/assistant/phrase', { method: 'POST', body: payload, signal }),
  // live headlines read by the assistant
  news: (topic) => request(`/info/news${topic ? `?topic=${encodeURIComponent(topic)}` : ''}`),
  // mock interview: 5 questions for a job (job_id) or any role, then feedback on each answer
  interviewQuestions: ({ jobId = null, role = '' } = {}) => request('/interview/questions', { method: 'POST', body: { job_id: jobId, role: role || null } }),
  interviewEvaluate: (payload) => request('/interview/evaluate', { method: 'POST', body: payload }),
  apply: (id, resumeId = null) => request(`/jobs/${id}/apply`, { method: 'POST', ...(resumeId ? { body: { resume_id: resumeId } } : {}) }),
  applications: () => request('/applications'),
  feedback: (id, rating) => request(`/jobs/${id}/feedback`, { method: 'POST', body: { rating } }),
  resumeProfile: () => request('/resume/profile'),
  saveResumeProfile: (profile) => request('/resume/profile', { method: 'PUT', body: profile }),
  savedResumes: () => request('/resumes'),
  generateResume: (jobId) => request(`/jobs/${jobId}/resume`, { method: 'POST', response: 'blob' }),
  downloadResume: (resumeId) => request(`/resumes/${resumeId}/download`, { response: 'blob' }),
}
