function normalizeVoiceText(text) {
  return String(text || '').toLowerCase().replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim()
}

function isLikelyAssistantEcho(transcript, spokenText, speechCursor, matchAnywhere = false) {
  const heard = normalizeVoiceText(transcript).split(' ').filter(Boolean)
  const spoken = String(spokenText || '')
  if (!heard.length || !spoken) return false
  const words = []
  const pattern = /[\w]+/g
  let match
  while ((match = pattern.exec(spoken)) !== null) words.push({ text: match[0].toLowerCase(), index: match.index })
  const cursor = Math.max(0, Math.min(spoken.length, Number(speechCursor) || 0))
  const earliest = cursor - 120
  const latest = cursor + 30
  for (let start = 0; start <= words.length - heard.length; start += 1) {
    let matches = true
    for (let offset = 0; offset < heard.length; offset += 1) {
      if (words[start + offset].text !== heard[offset]) {
        matches = false
        break
      }
    }
    if (!matches) continue
    const end = words[start + heard.length - 1].index + words[start + heard.length - 1].text.length
    if ((end >= earliest && end <= latest) || (matchAnywhere && heard.length >= 3)) return true
  }
  return false
}

function classifyAssistantSpeechResult({
  transcript,
  spokenText,
  speechCursor,
  isFinal,
  isInterruption,
  recentSpeechText,
  recentSpeechCursor,
  recentSpeechEndedAt,
  now = Date.now(),
}) {
  if (isLikelyAssistantEcho(transcript, spokenText, speechCursor)) return 'echo'
  const recentSpeechAge = now - Number(recentSpeechEndedAt)
  if (
    recentSpeechText &&
    recentSpeechAge >= 0 &&
    recentSpeechAge <= 2500 &&
    isLikelyAssistantEcho(transcript, recentSpeechText, recentSpeechCursor, true)
  ) return 'echo'
  if (!isFinal) return 'partial'
  if (isInterruption) return 'interrupt'
  return 'user'
}

const APPLICATIONS_TARGET_RE = /\b(?:applications?|application history|applied jobs?)\b/
const APPLICATIONS_ACTION_RE = /\b(?:read|list|tell|show|summarize|what|how many|count|refresh|reload|update|status|details?|open)\b/
const SAVED_RESUMES_REQUEST_RE = /^(?:read|list|tell me|show|what are|what do i have)\b.*\b(?:saved )?resumes?\b/
const PROFILE_SAVE_RE = /^(?:save|save my|save my resume|save my resume profile|save profile|save my profile|save (?:the )?(?:profile|changes|it)|save my changes)$/
const PROFILE_DISCARD_RE = /^(?:discard|discard my|discard my profile|discard profile|discard profile changes|discard changes|discard my changes|cancel profile changes|cancel my profile changes|revert profile changes)$/
const PROFILE_READ_RE = /^(?:please )?(?:read|show|tell me about|summarize|what is|what are)\s+(?:my\s+)?(?:resume\s+)?profile(?:\s+please)?$/
const PROFILE_EDIT_RE = /^(?:please )?(?:(?:(?:can|could|would) you|i (?:want|need|would like) to|i d like to) )?(?:update|change|edit|set) (?:my )?(?:resume )?profile(?: details)?(?: to .+)?$/
const PROFILE_UPDATE_RE = /^\s*(?:please\s+)?(?:(?:(?:can|could|would)\s+you|i\s+(?:want|need|would like)\s+to|i['’]d like to)\s+)?(?:update|change|set|edit)\s+(?:(?:my\s+)?(?:resume\s+)?profile\s+)?(?:my\s+)?(full name|name|email(?: address)?|phone(?: number)?|mobile(?: number)?|linkedin(?: url)?|github(?: url)?|portfolio(?: url)?|skills?|experience|education|projects?|location|city|this field)(?:\s+(?:to|as|with|is)\s+(.+?))?\s*[.!?]*\s*$/i
const CLEAR_FILTERS_RE = /^(?:please )?(?:(?:clear|reset|remove)(?:\s+(?:all|my|the|search|job(?:\s+search)?))*\s+filters?|(?:show|list) all (?:jobs|results)|(?:clear|reset) (?:the )?search)$/
const JOB_SEARCH_REQUEST_RE = /\b(?:jobs?|roles?|positions?|openings?|vacancies|opportunities|internships?|careers?|employment|development|developer|engineer|analyst|designer|accountant|recruiter|devops)\b/
const JOB_SEARCH_FILTER_RE = /\b(?:only|filter|search|sort|find|show me)\b.*\b(?:salary|pay\w*|remote|hybrid|on site|experience|years?)\b|\b(?:remote|hybrid|on site|salary|pay\w*)\b.*\b(?:jobs?|roles?|positions?|ones?)\b/
const PROFILE_FIELD_KEYS = {
  name: 'full_name',
  'email address': 'email',
  'phone number': 'phone',
  'mobile number': 'phone',
  'full name': 'full_name',
  'linkedin url': 'linkedin',
  'github url': 'github',
  'portfolio url': 'portfolio',
  skill: 'skills',
  project: 'projects',
  city: 'location',
}

function isApplicationsRequest(text) {
  const normalized = normalizeVoiceText(text)
  return APPLICATIONS_TARGET_RE.test(normalized) && APPLICATIONS_ACTION_RE.test(normalized)
}

function parseApplicationsVoiceCommand(text) {
  const normalized = normalizeVoiceText(text)
  const hasApplicationContext = APPLICATIONS_TARGET_RE.test(normalized)
  if (/^(?:please )?(?:refresh|reload|update)(?: my)?(?: application| applied)?s?$/.test(normalized) ||
      (hasApplicationContext && /\b(?:refresh|reload|update)\b/.test(normalized))) {
    return { action: 'refresh' }
  }
  if (/\b(?:how many|count)\b/.test(normalized) && (hasApplicationContext || /\b(?:do i have|have i submitted)\b/.test(normalized))) {
    return { action: 'count' }
  }
  const named = normalized.match(/\b(?:application|applied job)(?: at| for| with)\s+(.+)$/)
  if (named && /\b(?:status|details?|read|show|open|tell)\b/.test(normalized)) {
    return { action: /\bstatus\b/.test(normalized) ? 'status' : 'details', query: named[1] }
  }
  const selected = normalized.match(/\b(first|second|third|fourth|fifth|last|latest|number \d+|\d+(?:st|nd|rd|th)?)\b/)
  const hasSelectedApplication = hasApplicationContext || /\b(?:application|applied job|one|it)\b/.test(normalized)
  const hasApplicationAction = /\b(?:status|details?|read|show|open)\b/.test(normalized)
  if (selected && (hasSelectedApplication || hasApplicationAction)) {
    const ordinal = selected[1]
    const index = ({ first: 0, second: 1, third: 2, fourth: 3, fifth: 4 })[ordinal] ??
      (ordinal === 'last' || ordinal === 'latest' ? -1 : Number(ordinal.replace(/^number /, '').replace(/(?:st|nd|rd|th)$/, '')) - 1)
    return { action: /\bstatus\b/.test(normalized) ? 'status' : 'details', index }
  }
  if (/\bstatus\b/.test(normalized)) return { action: 'status' }
  if (isApplicationsRequest(text)) return { action: 'list' }
  if (/^(?:please )?(?:refresh|reload|update)\b/.test(normalized)) return { action: 'refresh' }
  if (/^(?:how many|count)\b/.test(normalized)) return { action: 'count' }
  return null
}

function isSavedResumesRequest(text) {
  return SAVED_RESUMES_REQUEST_RE.test(normalizeVoiceText(text))
}

function isProfileSaveRequest(text) {
  return PROFILE_SAVE_RE.test(normalizeVoiceText(text))
}

function isProfileDiscardRequest(text) {
  return PROFILE_DISCARD_RE.test(normalizeVoiceText(text))
}

function isProfileReadRequest(text) {
  return PROFILE_READ_RE.test(normalizeVoiceText(text))
}

function isProfileEditRequest(text) {
  return PROFILE_EDIT_RE.test(normalizeVoiceText(text))
}

function isClearFiltersRequest(text) {
  return CLEAR_FILTERS_RE.test(normalizeVoiceText(text))
}

function parseProfileUpdateRequest(text) {
  const match = String(text || '').match(PROFILE_UPDATE_RE)
  if (!match) return null
  const label = match[1].toLowerCase()
  const field = label === 'this field' ? null : PROFILE_FIELD_KEYS[label] || label
  const value = (match[2] || '').trim().replace(/[.!?]+$/, '')
  return { field, value }
}

function getProfileFieldKey(text) {
  const label = normalizeVoiceText(text).replace(/^(?:my|the)\s+/, '')
  const field = PROFILE_FIELD_KEYS[label] || label
  return ['full_name', 'email', 'phone', 'location', 'linkedin', 'github', 'portfolio', 'education', 'skills', 'experience', 'projects'].includes(field)
    ? field
    : null
}

function getVoicePageAction(text) {
  if (isApplicationsRequest(text)) return 'Applications'
  if (isProfileSaveRequest(text) || isProfileDiscardRequest(text) || isProfileReadRequest(text) || isProfileEditRequest(text) || parseProfileUpdateRequest(text)) return 'Resume'
  if (isSavedResumesRequest(text) || /^(?:download|open)\b.*\b(?:saved )?resumes?\b/.test(normalizeVoiceText(text))) return 'Saved'
  return null
}

function isJobSearchRequest(text) {
  const normalized = normalizeVoiceText(text)
  return JOB_SEARCH_REQUEST_RE.test(normalized) || JOB_SEARCH_FILTER_RE.test(normalized)
}

function getVoiceDestination(text) {
  const normalized = normalizeVoiceText(text)
  const destinations = [
    [/\b(?:saved resumes|my resumes|resume library|saved resume)\b/, 'Saved'],
    [/\b(?:resume profile|my profile|profile|edit profile)\b/, 'Resume'],
    [/\b(?:applications|application history|applied jobs|my applications|applied)\b/, 'Applications'],
    [/\b(?:find jobs|home(?: page)?|job search|search page)\b/, 'Search'],
  ]
  const destination = destinations.find(([pattern]) => pattern.test(normalized))?.[1]
  if (destination && /\b(?:go to|open|show|view|take me to|switch to|navigate to|my)\b/.test(normalized)) {
    return destination
  }
  return null
}

function getVoiceBackDestination(history, current) {
  const index = Array.isArray(history) ? history.lastIndexOf(current) : -1
  if (index > 0) return history[index - 1]
  return current && current !== 'Search' ? 'Search' : null
}

module.exports = {
  getVoiceBackDestination,
  getVoiceDestination,
  getVoicePageAction,
  classifyAssistantSpeechResult,
  isLikelyAssistantEcho,
  isJobSearchRequest,
  isProfileReadRequest,
  isApplicationsRequest,
  isClearFiltersRequest,
  isProfileDiscardRequest,
  isProfileEditRequest,
  isProfileSaveRequest,
  isSavedResumesRequest,
  getProfileFieldKey,
  normalizeVoiceText,
  parseApplicationsVoiceCommand,
  parseProfileUpdateRequest,
}
