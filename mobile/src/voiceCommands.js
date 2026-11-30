function normalizeVoiceText(text) {
  return String(text || '').toLowerCase().replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim()
}

const ECHO_NUMBER_WORDS = {
  '0': 'zero', '1': 'one', '2': 'two', '3': 'three', '4': 'four',
  '5': 'five', '6': 'six', '7': 'seven', '8': 'eight', '9': 'nine',
  '10': 'ten', '11': 'eleven', '12': 'twelve', '13': 'thirteen', '14': 'fourteen',
  '15': 'fifteen', '16': 'sixteen', '17': 'seventeen', '18': 'eighteen', '19': 'nineteen',
  '20': 'twenty', '1st': 'first', '2nd': 'second', '3rd': 'third', '4th': 'fourth', '5th': 'fifth',
}

const ECHO_CONTRACTIONS = {
  im: ['i', 'am'],
  youre: ['you', 'are'],
  weve: ['we', 'have'],
  ive: ['i', 'have'],
  cant: ['can', 'not'],
  dont: ['do', 'not'],
  didnt: ['did', 'not'],
  doesnt: ['does', 'not'],
  wont: ['will', 'not'],
  its: ['it', 'is'],
  thats: ['that', 'is'],
  heres: ['here', 'is'],
  lets: ['let', 'us'],
  whats: ['what', 'is'],
}

const ECHO_STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'to', 'of', 'in', 'on', 'for', 'is', 'are', 'i', 'you', 'your', 'my', 'me', 'it', 'this', 'that',
])

function canonicalizeEchoWords(words) {
  const expanded = []
  for (const raw of words) {
    const word = String(raw || '').toLowerCase()
    if (!word) continue
    if (ECHO_CONTRACTIONS[word]) {
      expanded.push(...ECHO_CONTRACTIONS[word])
    } else if (ECHO_NUMBER_WORDS[word]) {
      expanded.push(ECHO_NUMBER_WORDS[word])
    } else {
      expanded.push(word)
    }
  }
  return expanded
}

function editDistanceAtMostOne(a, b) {
  if (a === b) return true
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  let j = 0
  let edits = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1
      j += 1
    } else {
      edits += 1
      if (edits > 1) return false
      if (a.length > b.length) i += 1
      else if (b.length > a.length) j += 1
      else {
        i += 1
        j += 1
      }
    }
  }
  if (i < a.length || j < b.length) edits += 1
  return edits <= 1
}

function echoWordsMatch(a, b) {
  if (a === b) return true
  if (a.length >= 4 && b.length >= 4) {
    if ((a.startsWith(b) || b.startsWith(a)) && Math.abs(a.length - b.length) <= 2) return true
    if (editDistanceAtMostOne(a, b)) return true
  }
  return false
}

function tokenizeSpokenForEcho(spokenText) {
  const tokens = []
  const pattern = /[\w']+/g
  let match
  while ((match = pattern.exec(String(spokenText || ''))) !== null) {
    const clean = match[0].replace(/'/g, '').toLowerCase()
    const expanded = canonicalizeEchoWords([clean])
    for (const part of expanded) {
      tokens.push({ text: part, index: match.index, end: match.index + match[0].length })
    }
  }
  return tokens
}

function isLikelyAssistantEcho(transcript, spokenText, speechCursor, matchAnywhere = false) {
  const rawHeard = String(transcript || '').replace(/'/g, '').toLowerCase().match(/[\w]+/g) || []
  const heard = canonicalizeEchoWords(rawHeard)
  const spoken = String(spokenText || '')
  if (!heard.length || !spoken) return false
  const words = tokenizeSpokenForEcho(spoken)
  if (!words.length) return false
  const cursor = Math.max(0, Math.min(spoken.length, Number(speechCursor) || 0))
  const earliest = cursor - 120
  const latest = cursor + 30
  const heardJoined = heard.join('')

  // Check contiguous exact/fuzzy spans and compound joins (e.g. "voice hire" == "voicehire")
  for (let start = 0; start < words.length; start += 1) {
    const first = words[start]
    if (start + heard.length <= words.length) {
      let fuzzyMatches = 0
      for (let offset = 0; offset < heard.length; offset += 1) {
        if (echoWordsMatch(words[start + offset].text, heard[offset])) {
          fuzzyMatches += 1
        }
      }
      const end = words[start + heard.length - 1].end
      const inWindow = end >= earliest && first.index <= latest
      const allowedMismatches = heard.length >= 4 ? 1 : 0
      if (fuzzyMatches >= heard.length - allowedMismatches && (inWindow || (matchAnywhere && heard.length >= 3))) {
        return true
      }
    }

    if (heard.length >= 2 && heardJoined.length >= 6) {
      let joined = ''
      let end = first.end
      for (let span = start; span < Math.min(words.length, start + heard.length + 2); span += 1) {
        joined += words[span].text
        end = words[span].end
        if (joined === heardJoined) {
          const inWindow = end >= earliest && first.index <= latest
          if (inWindow || (matchAnywhere && heard.length >= 2)) return true
        }
        if (joined.length >= heardJoined.length) break
      }
    }
  }

  // Fallback for ASR-mangled TTS echo of 3+ words when matchAnywhere is enabled
  if (matchAnywhere && heard.length >= 3) {
    let matchedCount = 0
    let matchedContentCount = 0
    for (const h of heard) {
      if (words.some((w) => echoWordsMatch(w.text, h))) {
        matchedCount += 1
        if (!ECHO_STOPWORDS.has(h) && h.length >= 3) matchedContentCount += 1
      }
    }
    if (matchedCount / heard.length >= 0.7 && matchedContentCount >= 2) {
      return true
    }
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
  const hasActiveSpeech = Boolean(spokenText)
  if (hasActiveSpeech && isLikelyAssistantEcho(transcript, spokenText, speechCursor, isInterruption ? false : true)) {
    return 'echo'
  }
  const recentSpeechAge = now - Number(recentSpeechEndedAt)
  if (
    recentSpeechText &&
    recentSpeechAge >= 0 &&
    recentSpeechAge <= 2500 &&
    isLikelyAssistantEcho(transcript, recentSpeechText, recentSpeechCursor, true)
  ) return 'echo'
  if (isInterruption && !isFinal) return 'interrupt'
  if (!isFinal) return 'partial'
  if (isInterruption) return 'interrupt'
  return 'user'
}

function shouldInterruptAssistantSpeech({
  transcript,
  resultType,
  isFinal,
  isInterruption,
}) {
  if (resultType === 'echo') return false
  if (isInterruption) return true
  if (isFinal) return true
  const words = normalizeVoiceText(transcript).split(' ').filter(Boolean)
  return words.length >= 2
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
  shouldInterruptAssistantSpeech,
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
