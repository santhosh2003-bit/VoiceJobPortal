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

/** Phrases the assistant asked the user to say: “discard changes”, "yes", “open Profile”… */
function quotedPhrases(spokenText) {
  const out = []
  const pattern = /[“"]([^”"]{1,60})[”"]/g
  let match
  while ((match = pattern.exec(String(spokenText || ''))) !== null) out.push(normalizeVoiceText(match[1]))
  return out
}

/**
 * True when a short transcript is the answer the assistant just asked for. Speaker echo of a prompt
 * comes back as a run of the sentence ("say yes to save no to keep editing"), not as the bare answer,
 * so a bare "yes" / "discard changes" right after the prompt is the user replying.
 */
function isExpectedReply(transcript, spokenText) {
  const heard = normalizeVoiceText(transcript)
  const words = heard.split(' ').filter(Boolean)
  if (!words.length || words.length > 5) return false
  const spoken = String(spokenText || '')
  const quoted = quotedPhrases(spoken)
  if (quoted.some((phrase) => phrase === heard || (phrase.length >= 6 && editDistanceAtMostOne(phrase, heard)))) return true
  const asked = /\?|\bsay (?:yes|no)\b|\bshould i\b|\bwould you like\b|\bdo you want\b/i.test(spoken)
  if (asked && (isAffirmative(heard) || isNegative(heard))) return true
  if (asked && /\b(?:save|saving)\b/i.test(spoken) && isProfileSaveRequest(heard)) return true
  if (/\bdiscard\b/i.test(spoken) && isProfileDiscardRequest(heard)) return true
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
    !(isFinal && isExpectedReply(transcript, recentSpeechText)) &&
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
const SAVED_RESUMES_REQUEST_RE = /^(?:read|list|tell me|show|what are|what do i have|how many)\b.*\b(?:saved )?resumes?\b/
const PROFILE_SAVE_RE = /^(?:save|save my|save my resume|save my resume profile|save profile|save my profile|save (?:the )?(?:profile|changes|it)|save my changes)$/
// "discard changes", "discard all the changes", "please throw away my edits", "undo all changes",
// plus how speech recognisers often hear "discard" ("this card", "discord", "dis guard").
// strong verbs only ever mean "throw the draft away", so "discard it" / "scrap everything" are fine;
// weak verbs (cancel, clear, reset, forget) must name the changes: "forget it" means never mind.
const STRONG_DISCARD_VERB = String.raw`(?:discard|this card|dis card|discord|disguard|dis guard|this guard|throw away|throw out|scrap|trash|get rid of|revert|roll back|rollback|undo all|undo every)`
const WEAK_DISCARD_VERB = String.raw`(?:cancel|reset|clear|lose|forget|remove|delete|drop|undo)`
const CHANGE_NOUN = String.raw`(?:changes?|edits?|draft|drafts|updates?|modifications?|unsaved (?:stuff|changes?|edits?)|everything i changed|what i changed|profile changes?)`
const DISCARD_FILLER = String.raw`(?:\s+(?:all|the|my|these|those|this|that|of|all of|unsaved|recent|new|profile|resume|latest|current|last))*`
const PROFILE_DISCARD_RE = new RegExp(String.raw`^(?:(?:ok|okay|so|please|just|actually|no|can you|could you|i want to|i d like to|i would like to|let s)\s+)*` +
  String.raw`(?:${STRONG_DISCARD_VERB}${DISCARD_FILLER}\s+(?:${CHANGE_NOUN}|it|them|everything|all of it)` +
  String.raw`|${WEAK_DISCARD_VERB}${DISCARD_FILLER}\s+${CHANGE_NOUN}` +
  String.raw`|discard|discard all|this card all|revert profile|discard profile|discard my profile|don t keep (?:the |my |these |any )?(?:changes?|edits?)|do not keep (?:the |my |these |any )?(?:changes?|edits?)` +
  String.raw`|go back to (?:the |my )?(?:saved|last saved|original)(?: version| profile)?|restore (?:the |my )?(?:saved|original|last saved)(?: version| profile)?)` +
  String.raw`(?:\s+(?:please|now|then|on my profile|in my profile|from my profile))*$`)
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

// ------------------------------------------------------------------ profile commands
// Every way people name a resume-profile field, longest first so "phone number" wins over "phone".
const PROFILE_FIELD_ALIASES = [
  ['full_name', ['full name', 'complete name', 'legal name', 'first and last name', 'name']],
  ['email', ['email address', 'e mail address', 'e-mail address', 'email id', 'e mail id', 'e-mail id', 'mail id', 'email', 'e mail', 'e-mail', 'mail address']],
  ['phone', ['phone number', 'mobile number', 'mobile no', 'phone no', 'contact number', 'contact no', 'cell number', 'cell phone number', 'whatsapp number', 'telephone number', 'cell phone', 'phone', 'mobile', 'telephone']],
  ['linkedin', ['linkedin profile url', 'linkedin profile', 'linkedin url', 'linkedin link', 'linkedin id', 'linked in profile', 'linked in url', 'linked in', 'linkedin']],
  ['github', ['github profile url', 'github profile', 'github url', 'github link', 'github username', 'github id', 'git hub profile', 'git hub', 'github']],
  ['portfolio', ['portfolio website', 'portfolio url', 'portfolio link', 'personal website', 'personal site', 'website url', 'website', 'portfolio', 'blog']],
  ['education', ['educational qualifications', 'educational qualification', 'education details', 'qualifications', 'qualification', 'education', 'degrees', 'degree', 'college', 'university', 'studies']],
  ['skills', ['technical skills', 'key skills', 'tech stack', 'skill set', 'skillset', 'skills', 'skill']],
  ['experience', ['professional experience', 'work experience', 'employment history', 'work history', 'job history', 'experience', 'work exp']],
  ['projects', ['projects', 'project']],
  ['location', ['current location', 'current city', 'home town', 'hometown', 'location', 'address', 'city']],
]
const PROFILE_ALIAS_TO_FIELD = new Map()
for (const [field, aliases] of PROFILE_FIELD_ALIASES) {
  for (const alias of aliases) PROFILE_ALIAS_TO_FIELD.set(alias.replace(/-/g, ' '), field)
}
const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const FIELD_ALT = [...PROFILE_ALIAS_TO_FIELD.keys()]
  .sort((a, b) => b.length - a.length)
  .map((alias) => escapeRe(alias).replace(/ /g, '[\\s-]+'))
  .join('|')
// Fields whose words also describe a job search ("location", "skills"...): without "my"/"profile",
// only treat them as profile edits while the Profile page is open.
const SEARCH_OVERLAP_FIELDS = new Set(['location', 'skills', 'experience', 'education', 'projects'])
const LIST_FIELDS = new Set(['skills', 'projects', 'experience', 'education'])
const LEAD = String.raw`^(?:(?:hey|ok|okay|so|um|uh|hmm)[\s,]+)*(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?|i\s+(?:want|need|would\s+like|wanna)\s+to\s+|i['’]?d\s+like\s+to\s+|let['’]?s\s+|kindly\s+|go\s+ahead\s+and\s+)?(?:please\s+)?`
const OWNER = String.raw`(?:(?:my|the|our)\s+)?(?:(?:resume\s+)?profile(?:['’]s)?\s+)?(?:(?:my|the)\s+)?`
const FIELD = `(${FIELD_ALT}|this field)`
const TAIL = String.raw`(?:\s+(?:field|details?|info(?:rmation)?|section|entry))?(?:\s+(?:in|on|of)\s+(?:my\s+)?(?:resume\s+)?profile)?`
const PROFILE_PATTERNS = [
  // "change my name to Ravi", "update the phone number as 98...", "set LinkedIn: ..."
  ['set', 'field-value', new RegExp(`${LEAD}(?:update|change|set|edit|modify|replace|correct|fix|make|put|rename)\\s+${OWNER}${FIELD}${TAIL}(?:\\s*(?:to|as|with|into|is|=|:|->)\\s*(.*?))?\\s*$`, 'i')],
  // "my name is Ravi Kumar", "my skills are Python and SQL", "the email should be ..."
  ['set', 'field-value', new RegExp(`${LEAD}(?:my|the)\\s+(?:(?:resume\\s+)?profile\\s+)?${FIELD}${TAIL}\\s+(?:is|are|should\\s+be|must\\s+be|will\\s+be|has\\s+changed\\s+to|changed\\s+to|=|:)\\s+(.+?)\\s*$`, 'i')],
  // "add Docker to my skills", "put AWS in the skills section"
  ['append', 'value-field', new RegExp(`${LEAD}(?:add|include|append|put|insert)\\s+(.+?)\\s+(?:to|in|into|under|on)\\s+${OWNER}${FIELD}${TAIL}\\s*$`, 'i')],
  // "add a skill Docker", "add new project called Chat app"
  ['append', 'field-value', new RegExp(`${LEAD}(?:add|include|append|insert)\\s+(?:a\\s+|an\\s+|one\\s+more\\s+|another\\s+)?(?:new\\s+)?${FIELD}\\s*(?:called|named|as|:|-)?\\s+(.+?)\\s*$`, 'i')],
  // "remove Java from my skills"
  ['remove', 'value-field', new RegExp(`${LEAD}(?:remove|delete|drop|take\\s+out|take\\s+off|erase|get\\s+rid\\s+of)\\s+(.+?)\\s+(?:from|in|out\\s+of|off)\\s+${OWNER}${FIELD}${TAIL}\\s*$`, 'i')],
  // "clear my projects", "delete the portfolio field"
  ['clear', 'field-value', new RegExp(`${LEAD}(?:clear|delete|remove|erase|empty|reset|wipe|blank\\s+out)\\s+(?:out\\s+)?(?:all\\s+(?:of\\s+)?)?${OWNER}${FIELD}${TAIL}\\s*$`, 'i')],
  // "what is my phone number", "read my skills", "tell me my email"
  ['query', 'field-value', new RegExp(`${LEAD}(?:what(?:['’]s|\\s+is|\\s+are|\\s+was|\\s+were)|tell\\s+me|read(?:\\s+out)?|say|show(?:\\s+me)?|check|spell)\\s+(?:me\\s+)?(?:back\\s+)?(?:(?:my|the)\\s+)?(?:(?:resume\\s+)?profile(?:['’]s)?\\s+)?(?:(?:my|the)\\s+)?${FIELD}${TAIL}(?:\\s+(?:you\\s+have|on\\s+file|saved))?(?:\\s+please)?\\s*\\??$`, 'i')],
]
const NAME_PATTERNS = [
  /^(?:please\s+)?(?:call\s+me|rename\s+me\s+(?:to|as)|change\s+me\s+to|i\s+go\s+by)\s+(.+?)\s*$/i,
  /^(?:actually\s+|no\s+)?my\s+(?:full\s+)?name\s+is\s+actually\s+(.+?)\s*$/i,
]
const LOCATION_PATTERNS = [
  /^(?:actually\s+)?i(?:\s+am|['’]m)?\s+(?:now\s+)?(?:live|living|based|staying|located|moved|relocated|shifted)\s+(?:in|to|at|out\s+of)\s+(.+?)\s*$/i,
]
const SKILL_PATTERNS = [
  /^i\s+(?:also\s+)?(?:know|learned|learnt|have\s+learned|have\s+learnt|am\s+good\s+at|am\s+skilled\s+in|can\s+(?:use|code\s+in|work\s+with))\s+(.+?)\s*$/i,
]

const DIGIT_WORDS = { zero: '0', oh: '0', o: '0', one: '1', two: '2', three: '3', four: '4', for: '4', five: '5', six: '6', seven: '7', eight: '8', ate: '8', nine: '9' }

function spokenToPhone(value) {
  const words = String(value || '').toLowerCase().replace(/[^\w+]+/g, ' ').trim().split(/\s+/).filter(Boolean)
  let out = ''
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]
    const repeat = { double: 2, triple: 3 }[word]
    if (repeat && i + 1 < words.length) {
      const next = DIGIT_WORDS[words[i + 1]] ?? (/^\d$/.test(words[i + 1]) ? words[i + 1] : null)
      if (next !== null) { out += next.repeat(repeat); i += 1; continue }
    }
    if (word === 'plus' || word === '+') { if (!out) out = '+'; continue }
    if (DIGIT_WORDS[word] !== undefined) { out += DIGIT_WORDS[word]; continue }
    if (/^\+?\d+$/.test(word)) { out += out || !word.startsWith('+') ? word.replace(/^\+/, '') : word; continue }
  }
  return out
}

function spokenToEmail(value) {
  let v = ` ${String(value || '').trim().toLowerCase()} `
  if (!v.includes('@')) v = v.replace(/\s+(?:at\s+the\s+rate(?:\s+of)?|at\s+sign|at)\s+/, '@')
  v = v
    .replace(/\s+(?:dot|period|full\s+stop|point)\s+/g, '.')
    .replace(/\s+(?:underscore|under\s+score)\s+/g, '_')
    .replace(/\s+(?:dash|hyphen|minus)\s+/g, '-')
    .replace(/\s+plus\s+/g, '+')
    .replace(/\s+/g, '')
    .replace(/[.,;!?]+$/, '')
  return v
}

function spokenToUrl(value, field) {
  let v = ` ${String(value || '').trim()} `
  v = v
    .replace(/\s+(?:dot|period|point)\s+/gi, '.')
    .replace(/\s+(?:forward\s+)?slash\s+/gi, '/')
    .replace(/\s+colon\s+/gi, ':')
    .replace(/\s+(?:underscore|under\s+score)\s+/gi, '_')
    .replace(/\s+(?:dash|hyphen)\s+/gi, '-')
    .replace(/\s+/g, '')
    .replace(/[,;!?]+$/, '')
    .replace(/\.$/, '')
  if (!v) return v
  const host = v.replace(/^https?:\/\//i, '')
  if (!/[./]/.test(host)) {
    if (field === 'github') return `github.com/${host}`
    if (field === 'linkedin') return `linkedin.com/in/${host}`
  }
  return v.replace(/^(https?:\/\/)?([^/]+)/i, (_, scheme = '', domain) => `${scheme}${domain.toLowerCase()}`)
}

function titleCaseIfLower(value) {
  const v = String(value || '').trim()
  if (!v || v !== v.toLowerCase()) return v
  return v.replace(/\b([a-z])([a-z]*)/g, (_, first, rest) => first.toUpperCase() + rest)
}

function cleanSpokenValue(value) {
  return String(value || '')
    .trim()
    .replace(/^(?:to|as|is|with)\s+/i, '')
    .replace(/[\s,]+(?:please|thanks|thank you|okay|ok)$/i, '')
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    .replace(/[.!?]+$/, '')
    .trim()
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
/** Turns a spoken value into what belongs in the field, plus a warning when it still looks wrong. */
function normalizeProfileValue(field, value) {
  const cleaned = cleanSpokenValue(value)
  if (!cleaned) return { value: '' }
  if (field === 'email') {
    const email = spokenToEmail(cleaned)
    return EMAIL_RE.test(email) ? { value: email } : { value: email, warning: `“${email}” doesn’t look like a complete email address.` }
  }
  if (field === 'phone') {
    const phone = spokenToPhone(cleaned)
    const digits = phone.replace(/\D/g, '')
    if (digits.length >= 7 && digits.length <= 15) return { value: phone }
    return { value: phone || cleaned, warning: `I heard ${digits.length || 'no'} digits, which doesn’t look like a full phone number.` }
  }
  if (field === 'linkedin' || field === 'github' || field === 'portfolio') return { value: spokenToUrl(cleaned, field) }
  if (field === 'full_name') {
    const name = titleCaseIfLower(cleaned.replace(/^(?:mister|mr|miss|ms|mrs|doctor|dr)\.?\s+/i, ''))
    if (name.split(/\s+/).length > 6 || /\d/.test(name)) return { value: name, warning: `“${name}” doesn’t look like a name.` }
    return { value: name }
  }
  if (field === 'location') return { value: titleCaseIfLower(cleaned) }
  return { value: cleaned }
}

function resolveProfileField(label) {
  const key = normalizeVoiceText(label).replace(/-/g, ' ')
  if (key === 'this field') return null
  return PROFILE_ALIAS_TO_FIELD.get(key) || null
}

/**
 * Understands every profile voice command.
 *   { mode: 'set' | 'append' | 'remove' | 'clear' | 'query', field, value }
 * `field` is null for "this field" (the focused input). Returns null when the text is not a profile command.
 */
function parseProfileCommand(text, { onProfilePage = false } = {}) {
  const raw = String(text || '').replace(/[’]/g, "'").replace(/\s+/g, ' ').trim().replace(/[!?]+$/, '')
  if (!raw) return null
  const normalized = normalizeVoiceText(raw)
  if (/\bfilters?\b|\bjobs?\b|\bsearch\b|\bopenings?\b|\bvacanc/.test(normalized)) return null
  const mentionsProfile = /\b(?:my|profile|resume)\b/.test(normalized)
  for (const pattern of NAME_PATTERNS) {
    const m = raw.match(pattern)
    if (m) return { mode: 'set', field: 'full_name', value: cleanSpokenValue(m[1]) }
  }
  for (const pattern of LOCATION_PATTERNS) {
    const m = raw.match(pattern)
    if (m) return { mode: 'set', field: 'location', value: cleanSpokenValue(m[1]) }
  }
  for (const pattern of SKILL_PATTERNS) {
    const m = raw.match(pattern)
    if (m) return { mode: 'append', field: 'skills', value: cleanSpokenValue(m[1]) }
  }
  for (const [mode, order, pattern] of PROFILE_PATTERNS) {
    const m = raw.match(pattern)
    if (!m) continue
    const [label, value] = order === 'value-field' ? [m[2], m[1]] : [m[1], m[2]]
    const field = resolveProfileField(label)
    if (field === null && normalizeVoiceText(label) !== 'this field') continue
    // "add X to skills" / "remove X from skills" can't be a job search; "change location to Pune" can
    const unambiguous = mode === 'append' || mode === 'remove'
    if (field && SEARCH_OVERLAP_FIELDS.has(field) && !mentionsProfile && !onProfilePage && !unambiguous) continue
    if (mode === 'append' && field && !LIST_FIELDS.has(field)) {
      return { mode: 'set', field, value: cleanSpokenValue(value) }
    }
    if (mode === 'query' && field === null) continue
    return { mode, field, value: cleanSpokenValue(value) }
  }
  return null
}

/** Merges a list-style value ("Python, SQL") with an existing field value, skipping duplicates. */
function splitProfileList(value) {
  return String(value || '')
    .split(/\s*(?:,|;|\n|\s+and\s+|\s+&\s+|\s+plus\s+)\s*/i)
    .map((item) => item.trim().replace(/^(?:also|and)\s+/i, '').replace(/[.]+$/, ''))
    .filter(Boolean)
}
function appendProfileList(current, addition, field) {
  const separator = field === 'skills' ? ', ' : '\n'
  const items = field === 'skills' ? splitProfileList(current) : String(current || '').split('\n').map((s) => s.trim()).filter(Boolean)
  const additions = field === 'skills' ? splitProfileList(addition) : [String(addition || '').trim()].filter(Boolean)
  const known = new Set(items.map((item) => item.toLowerCase()))
  const added = additions.filter((item) => !known.has(item.toLowerCase()) && known.add(item.toLowerCase()))
  return { value: [...items, ...added].join(separator), added, duplicates: additions.filter((a) => !added.includes(a)) }
}
function removeFromProfileList(current, removal, field) {
  const separator = field === 'skills' ? ', ' : '\n'
  const items = field === 'skills' ? splitProfileList(current) : String(current || '').split('\n').map((s) => s.trim()).filter(Boolean)
  const targets = (field === 'skills' ? splitProfileList(removal) : [String(removal || '').trim()])
    .map((t) => normalizeVoiceText(t).replace(/^(?:the|a|an|my)\s+/, '').replace(/\s+(?:project|skill)$/, ''))
    .filter(Boolean)
  const removed = []
  const kept = items.filter((item) => {
    const norm = normalizeVoiceText(item)
    const hit = targets.some((t) => norm === t || (field !== 'skills' && norm.includes(t)))
    if (hit) removed.push(item)
    return !hit
  })
  return { value: kept.join(separator), removed }
}

// ------------------------------------------------------------------ conversation helpers (all pages)
const AFFIRM_RE = /^(?:yes|yeah|yea|yep|yup|ya|yah|sure|of course|absolutely|definitely|please do|go ahead|do it|why not|okay|ok|alright|all right|confirm|correct|right|that s right|that is right|sounds good|save it|save now|save|yes save it|yes please save)(?:\s+(?:please|sure|go ahead|do it|save it|thanks|thank you))*$/
const NEGATE_RE = /^(?:no|nope|nah|not now|not yet|later|maybe later|no thanks|no thank you|don t|do not|don t save|do not save|keep editing|continue editing|wait|hold on)(?:\s+(?:please|thanks|thank you|for now|it|yet))*$/
function isAffirmative(text) { return AFFIRM_RE.test(normalizeVoiceText(text)) }
function isNegative(text) { return NEGATE_RE.test(normalizeVoiceText(text)) }

const REPEAT_RE = /^(?:(?:can|could|would) you\s+)?(?:please\s+)?(?:repeat(?: that| it| again| what you said)?|say (?:that|it) again|come again|pardon(?: me)?|sorry what|what did you (?:just )?say|what was that|i didn t (?:get|understand|catch|hear)(?: that| it| you)?|i did not (?:get|understand|catch|hear)(?: that| it| you)?|one more time)(?:\s+please)?$/
function isRepeatRequest(text) { return REPEAT_RE.test(normalizeVoiceText(text)) }

/** 'slower' | 'faster' | 'normal' | null — "speak slowly", "talk a bit faster", "normal speed". */
function parseSpeechRateCommand(text) {
  const n = normalizeVoiceText(text)
  if (!/\b(?:speak|talk|read|say|go|voice|speed|pace|rate)\b|^(?:slower|faster|slow down|speed up)\b/.test(n)) return null
  if (/\b(?:normal|default|regular|usual|reset)\b.*\b(?:speed|pace|rate)\b|\b(?:speed|pace|rate)\b.*\b(?:normal|default|regular|usual)\b/.test(n)) return 'normal'
  if (/\b(?:slow(?:er|ly)?|slow down|too fast)\b/.test(n)) return 'slower'
  if (/\b(?:fast(?:er)?|quick(?:er|ly)?|speed up|too slow|hurry)\b/.test(n)) return 'faster'
  return null
}

const PAGE_QUESTION_RE = /^(?:what page am i on|what page is this|which page am i on|where am i|which page is open|what screen is this|which screen am i on|what am i looking at)$/
function isCurrentPageQuestion(text) { return PAGE_QUESTION_RE.test(normalizeVoiceText(text)) }

const ORDINAL_INDEX = { first: 0, second: 1, third: 2, fourth: 3, fifth: 4, sixth: 5, seventh: 6, eighth: 7, ninth: 8, tenth: 9, one: 0, two: 1, three: 2, four: 3, five: 4 }
/** "download my latest resume", "download resume 2", "share the resume for Nimbus" -> { index } | { query } | { ambiguous } */
function parseSavedResumeDownload(text) {
  const n = normalizeVoiceText(text)
  if (!/^(?:please )?(?:can you |could you )?(?:download|open|share|send|get|give me|export|save)\b/.test(n) || !/\b(?:resumes?|cv|pdf)\b/.test(n)) return null
  let m = n.match(/\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|latest|newest|most recent|recent|oldest)\b/)
  if (m) {
    const word = m[1]
    if (['last', 'latest', 'newest', 'most recent', 'recent'].includes(word)) return { index: 0, which: 'latest' }
    if (word === 'oldest') return { index: -1 }
    return { index: ORDINAL_INDEX[word] }
  }
  m = n.match(/\b(?:number|no|resume|cv|pdf)\s+(\d{1,2}|one|two|three|four|five)\b/) || n.match(/\b(\d{1,2})(?:st|nd|rd|th)?\b/)
  if (m) return { index: /^\d+$/.test(m[1]) ? Number(m[1]) - 1 : ORDINAL_INDEX[m[1]] }
  m = n.match(/\b(?:for|from|at|of)\s+(?:the\s+)?(.+?)(?:\s+(?:job|role|position|application))?$/)
  if (m && !/^(?:me|my)$/.test(m[1])) return { query: m[1] }
  // "open my resumes" / "show saved resumes" is navigation, not a download
  if (/^(?:please )?(?:open|get|give me)\b/.test(n) || /\bresumes\b/.test(n)) return null
  return { ambiguous: true }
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
      // applications are listed newest first, so "latest" / "last" (most recent) is the first item
      (ordinal === 'last' || ordinal === 'latest' ? 0 : Number(ordinal.replace(/^number /, '').replace(/(?:st|nd|rd|th)$/, '')) - 1)
    return { action: /\bstatus\b/.test(normalized) ? 'status' : 'details', index }
  }
  // "what is the status of my Nimbus application", "read the Quantiva Labs application"
  // the company is whatever sits between the *last* "my"/"the" and "application"
  const beforeApplication = normalized.split(/\s+(?:job\s+)?application\b/)
  const owned = beforeApplication.length > 1
    ? beforeApplication[0].match(/(?:^|\s)(?:my|the)\s+(?!.*\s(?:my|the)\s)([a-z0-9][a-z0-9 ]*)$/)
    : null
  if (owned && !/^(?:job|latest|last|recent|most recent|current|new|newest|previous|all|every|whole)$/.test(owned[1])) {
    return { action: /\bstatus\b/.test(normalized) ? 'status' : 'details', query: owned[1] }
  }
  if (/\bstatus\b/.test(normalized)) return { action: 'status' }
  if (/\b(?:latest|last|recent|most recent|newest)\s+(?:job\s+)?application\b/.test(normalized)) {
    return { action: /\bstatus\b/.test(normalized) ? 'status' : 'details', index: 0 }
  }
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

/** Back-compatible "set" parser: { field, value } with the value normalised for its field. */
function parseProfileUpdateRequest(text, { onProfilePage = true } = {}) {
  const legacy = String(text || '').match(PROFILE_UPDATE_RE)
  const command = parseProfileCommand(text, { onProfilePage })
  if (command && command.mode === 'set') {
    return { field: command.field, value: command.field ? normalizeProfileValue(command.field, command.value).value : command.value }
  }
  if (!legacy || command) return null
  const label = legacy[1].toLowerCase()
  const field = label === 'this field' ? null : PROFILE_FIELD_KEYS[label] || resolveProfileField(label) || label
  const value = (legacy[2] || '').trim().replace(/[.!?]+$/, '')
  return { field, value: field ? normalizeProfileValue(field, value).value : value }
}

const PROFILE_FIELD_NAMES = ['full_name', 'email', 'phone', 'location', 'linkedin', 'github', 'portfolio', 'education', 'skills', 'experience', 'projects']
function getProfileFieldKey(text) {
  const label = normalizeVoiceText(text)
    .replace(/^(?:(?:it s|its|it is|the|my|update|change|edit|set)\s+)+/, '')
    .replace(/\s+(?:field|please)$/, '')
  const field = PROFILE_FIELD_KEYS[label] || resolveProfileField(label) || label.replace(/ /g, '_')
  return PROFILE_FIELD_NAMES.includes(field) ? field : null
}

function getVoicePageAction(text, route = null) {
  if (parseInterviewCommand(text)?.action === 'start') return 'Interview'
  if (isApplicationsRequest(text)) return 'Applications'
  if (isProfileSaveRequest(text) || isProfileDiscardRequest(text) || isProfileReadRequest(text) || isProfileEditRequest(text) ||
      parseProfileCommand(text, { onProfilePage: route === 'Resume' })) return 'Resume'
  if (isSavedResumesRequest(text) || parseSavedResumeDownload(text)) return 'Saved'
  return null
}

function isJobSearchRequest(text) {
  const normalized = normalizeVoiceText(text)
  return JOB_SEARCH_REQUEST_RE.test(normalized) || JOB_SEARCH_FILTER_RE.test(normalized)
}

function getVoiceDestination(text) {
  const nav = parseNavigation(text)
  if (nav?.destination) return nav.destination
  const normalized = normalizeVoiceText(text)
  const destinations = [
    [/\b(?:saved resumes|my resumes|resume library|saved resume|resumes page|my cvs?|saved cvs?|my pdfs?)\b/, 'Saved'],
    [/\b(?:resume profile|my profile|profile|edit profile|profile page|my details|account details)\b/, 'Resume'],
    [/\b(?:applications|application history|applied jobs|my applications|applied|application status)\b/, 'Applications'],
    [/\b(?:find jobs|home(?: page| screen| tab)?|job search|search page|jobs page|main page|main screen|job list)\b/, 'Search'],
  ]
  const destination = destinations.find(([pattern]) => pattern.test(normalized))?.[1]
  if (!destination) return null
  if (/\b(?:go to|go back to|open|show|view|take me to|bring me to|switch to|navigate to|move to|jump to|visit|my|let me see|i want to see|go home|back to)\b/.test(normalized)) {
    return destination
  }
  // a bare page name ("profile", "applied jobs", "home") is a navigation request too
  if (/^(?:the )?(?:saved resumes|resumes|resume library|profile|resume profile|applications|applied|applied jobs|application history|home|home page|find jobs|job search)(?: page| tab| screen)?(?: please)?$/.test(normalized)) {
    return destination
  }
  return null
}

// ------------------------------------------------------------------ navigation ("open the profile section")
const PAGE_ALIASES = {
  Search: ['find jobs', 'find job', 'find', 'jobs', 'job', 'job search', 'search', 'search jobs', 'home', 'home page', 'main',
    'main page', 'job list', 'jobs list', 'job listings', 'listings', 'openings', 'all jobs', 'start', 'dashboard'],
  Applications: ['applied', 'applied jobs', 'applications', 'application', 'my applications', 'application history',
    'application status', 'job applications', 'applied list', 'jobs i applied', 'jobs i applied to', 'jobs i have applied'],
  Resume: ['profile', 'profiles', 'pro file', 'pro files', 'resume profile', 'resume', 'cv', 'account', 'my account',
    'account details', 'details', 'my details', 'personal details', 'personal info', 'personal information', 'info',
    'about me', 'bio', 'edit profile', 'settings', 'account settings', 'profile settings'],
  Saved: ['my resumes', 'resumes', 'saved resumes', 'saved resume', 'saved', 'resume library', 'downloads', 'download',
    'pdfs', 'pdf', 'documents', 'docs', 'files', 'saved files', 'saved cvs', 'cvs', 'my cvs', 'saved pdfs', 'library'],
  Interview: ['interview', 'interviews', 'mock interview', 'mock interviews', 'interview practice', 'practice interview',
    'practice', 'ai interview', 'ai interviewer', 'interview coach', 'interview page'],
}
const PAGE_LABELS = { Search: 'Find jobs', Applications: 'Applied', Resume: 'Profile', Saved: 'My resumes', Interview: 'Interview' }
const NAV_FILLER_RE = /^(?:(?:ok|okay|so|um|uh|hey|now|then|and|also|please|just|quickly|kindly|actually|can you|could you|would you|will you|can i|could i|i want to|i wanna|i need to|i would like to|i d like to|let s|lets|let me|help me)\s+)+/
const NAV_VERB_RE = /^(?:go back to|go to|go into|go in|go|get me to|get to|head to|head over to|back to|return to|open up|open|show me|show|take me to|take me|bring me to|bring me|bring up|pull up|switch to|switch over to|switch|change to|navigate to|navigate|move to|jump to|visit|view|display|launch|load|enter|access|check|check out|see|i want to see|let me see|look at|select|choose|pick|tap|click|click on|tap on|press)\s+/
const NAV_TAIL_RE = /\s+(?:section|page|tab|screen|area|menu|part|view|option|panel|one)(?:\s+(?:please|now|for me|right now))*$|\s+(?:please|now|for me|right now)$/

function stripNavigationWords(text) {
  let t = normalizeVoiceText(text).replace(NAV_FILLER_RE, '')
  const verb = NAV_VERB_RE.exec(`${t} `)
  if (verb) t = `${t} `.slice(verb[0].length).trim()
  t = t.replace(/^(?:(?:to|the|my|this|that|our|me|a|over|in|into|on)\s+)+/, '')
  let previous
  do { previous = t; t = t.replace(NAV_TAIL_RE, '').trim() } while (t !== previous)
  if (/^(?:section|page|tab|screen|area|menu|part|panel|one|place)$/.test(t)) t = ''
  return { target: t, hasVerb: Boolean(verb) }
}

function aliasMatch(target) {
  for (const [page, aliases] of Object.entries(PAGE_ALIASES)) {
    if (aliases.includes(target)) return page
  }
  // tolerate one misheard letter in longer words ("profle", "aplied", "resumes" vs "resume" is exact above)
  if (target.length >= 5) {
    for (const [page, aliases] of Object.entries(PAGE_ALIASES)) {
      if (aliases.some((alias) => alias.length >= 5 && alias.split(' ').length === target.split(' ').length && editDistanceAtMostOne(alias, target))) return page
    }
  }
  return null
}

/**
 * Understands page navigation said any way: "open the profile section", "take me to applied",
 * "my resumes page", "okay go to profile please", "profile". Returns
 *   { destination }            a page was named
 *   { ask: true }              "open this section" — a page was meant but not named
 *   null                       not a navigation request
 */
function parseNavigation(text) {
  const normalized = normalizeVoiceText(text)
  if (!normalized) return null
  const { target, hasVerb } = stripNavigationWords(normalized)
  const mentionsPlace = /\b(?:section|page|tab|screen|area|menu|panel)\b/.test(normalized)
  if (!target) return hasVerb || mentionsPlace ? { ask: true } : null
  const page = aliasMatch(target)
  if (!page) return null
  // a bare "jobs" / "search" / "find" is a job search, not navigation, unless phrased as a place
  if (page === 'Search' && !hasVerb && !mentionsPlace && !/^(?:home|home page|main page|find jobs|job search|dashboard)$/.test(target)) return null
  if (page === 'Search' && /^(?:find|jobs?|search)$/.test(target) && !mentionsPlace && !/^(?:go|open|take|back|switch|return)\b/.test(normalized.replace(NAV_FILLER_RE, ''))) return null
  return { destination: page }
}

/** "open profile and change my name to Ravi" -> { destination: 'Resume', remainder: 'change my name to Ravi' } */
function splitNavigationCommand(text) {
  const raw = String(text || '').trim()
  const parts = raw.split(/\s*(?:,\s*)?\b(?:and then|and also|then|and|after that|,)\s+/i)
  for (let i = 1; i < parts.length; i += 1) {
    const head = parts.slice(0, i).join(' and ')
    const nav = parseNavigation(head)
    if (nav?.destination) {
      const remainder = raw.slice(raw.toLowerCase().indexOf(parts[i].toLowerCase())).trim()
      if (remainder) return { destination: nav.destination, remainder }
    }
  }
  return null
}

// ------------------------------------------------------------------ speech-recognition accuracy
// Fixes for words recognisers often mishear in this app. Applied to whole words only.
const MISHEARD = [
  [/\b(?:this card|dis card|disc card|discord|disguard|dis guard)\b(?=[\s,]+(?:all|the|my|these|those|changes?|edits?|it|everything|draft)\b|[\s.!?]*$)/gi, 'discard'],
  [/\bpro\s+file(s?)\b/gi, 'profile$1'],
  [/\b(?:safe|sail|sale|shave)\b(?=\s+(?:my\s|the\s|it\b|profile|changes?|now\b|this\b))/gi, 'save'],
  [/\b(?:a plied|applide|applyed)\b/gi, 'applied'],
  [/\b(?:resumay|resumees|resumes's|resume's)\b/gi, 'resumes'],
  [/\b(?:get hub|git hub|guitar hub)\b/gi, 'GitHub'],
  [/\b(?:link din|linked in)\b/gi, 'LinkedIn'],
  [/\b(?:fine jobs|find jab|find jabs)\b/gi, 'find jobs'],
]
/** Repairs common mishearings of the app's own words, keeping everything else exactly as heard. */
function correctTranscript(text) {
  let fixed = String(text || '').trim()
  for (const [pattern, replacement] of MISHEARD) fixed = fixed.replace(pattern, replacement)
  return fixed
}

/** Words to bias the recogniser toward (Android 13+ / iOS contextual strings). */
const VOICE_CONTEXTUAL_STRINGS = [
  'discard changes', 'save my profile', 'undo', 'read my profile', 'update my name', 'change my name to',
  'my email is', 'my phone number is', 'add to my skills', 'remove from my skills', 'open profile', 'open Applied',
  'open My resumes', 'open Find jobs', 'go back', 'clear filters', 'read the list', 'show more', 'open the first job',
  'next job', 'previous job', 'apply for this job', 'what are the requirements', 'what are the responsibilities',
  'which skills are needed', 'recommend jobs for me', 'am I eligible', 'compare the first and second job',
  'remote', 'hybrid', 'on-site', 'internship', 'fresher', 'lakhs', 'LPA', 'LinkedIn', 'GitHub', 'portfolio',
  'resume', 'resumes', 'VoiceHire', 'repeat that', 'speak slower', 'speak faster', 'sign out',
]

/** Picks the recognition alternative that best fits an app command (recognisers rank by acoustics only). */
function chooseBestTranscript(alternatives, { route = null } = {}) {
  const options = (alternatives || [])
    .map((alt, index) => ({ text: String(alt?.transcript || '').trim(), confidence: Number(alt?.confidence) || 0, index }))
    .filter((alt) => alt.text)
  if (!options.length) return ''
  const score = (alt) => {
    const text = correctTranscript(alt.text)
    let s = alt.index === 0 ? 0.5 : 0 // the recogniser's own first choice wins ties
    s += Math.max(0, Math.min(1, alt.confidence))
    if (isProfileDiscardRequest(text) || isProfileSaveRequest(text) || isAffirmative(text) || isNegative(text)) s += 2
    if (parseNavigation(text)?.destination || getVoicePageAction(text, route)) s += 2
    if (parseProfileCommand(text, { onProfilePage: route === 'Resume' })) s += 2
    if (isJobSearchRequest(text) || isRepeatRequest(text) || parseApplicationsVoiceCommand(text)) s += 1
    return s
  }
  return correctTranscript(options.reduce((best, alt) => (score(alt) > score(best) ? alt : best)).text)
}

// ------------------------------------------------------------------ live information & privacy
const SENSITIVE_RE = /\b(?:pass ?words?|passcodes?|otp|one time password|cvv|atm pin|bank pin|pin number|upi pin|card numbers?|credit card|debit card|aadh?aa?r|pan (?:card|number)|bank account|account numbers?|api keys?|secret keys?|access tokens?|security (?:code|question))\b/
/** "what is my password" and other requests for secrets: never answered. */
function isSensitiveRequest(text) {
  return SENSITIVE_RE.test(normalizeVoiceText(text))
}

/**
 * Weather, time, date and news questions -> { kind: 'weather', city } | { kind: 'time' } | { kind: 'date' } |
 * { kind: 'news', topic } | null
 */
function parseInfoRequest(text) {
  const n = normalizeVoiceText(text).replace(/^(?:(?:hey|ok|okay|so|um|please|can you|could you|tell me|do you know)\s+)+/, '')
  if (/\b(?:weather|temperature|forecast|how (?:hot|cold|humid) is it|is it (?:going to )?(?:rain|raining|sunny|hot|cold)|will it rain|umbrella)\b/.test(n)) {
    const place = n.match(/\b(?:in|at|for|of)\s+([a-z][a-z ]{1,40}?)(?:\s+(?:today|now|right now|tomorrow|this (?:morning|evening|week)|please))*$/)
    const city = place && !/^(?:my (?:area|city|location|place)|here|this (?:area|city|place)|the (?:area|city)|today|now)$/.test(place[1]) ? place[1] : null
    return { kind: 'weather', city }
  }
  if (/^(?:what(?: s| is)? the time|what time is it|time (?:now|please)|current time|what s the time now)\b/.test(n)) return { kind: 'time' }
  if (/^(?:what(?: s| is)? (?:the |today s )?date|what day is (?:it|today)|which day is (?:it|today)|today s date)\b/.test(n)) return { kind: 'date' }
  const news = n.match(/\b(?:news|headlines?|updates)\b/)
  if (news && (/\b(?:latest|recent|today s|top|current|new|any|what s|what is|tell|read|give|show|news about|news on)\b|^(?:news|headlines)/.test(n)
      || /^[a-z ]{1,30}\s+(?:news|headlines)$/.test(n))) {
    const topic = (n.match(/\b(?:news|headlines?|updates)\s+(?:about|on|in|of|for|regarding)\s+(.+)$/) ||
      n.match(/\b(?:latest|recent|top|current|new|today s)\s+(.+?)\s+(?:news|headlines?|updates)\b/) ||
      n.match(/^(.+?)\s+(?:news|headlines?)$/))?.[1]
    const clean = (topic || '')
      .replace(/^(?:(?:the|some|any|latest|recent|top|current|new|today s|me|tell me)\s+)+/, '')
      .replace(/^(?:the|some|any|latest|recent|top|current|new)$/, '')
      .replace(/\s+(?:today|now|please)$/, '')
      .trim()
    return { kind: 'news', topic: clean || 'AI' }
  }
  return null
}

// ------------------------------------------------------------------ mock interview
/**
 * Interview page voice controls -> { action: 'start', role?, thisJob? } | { action: 'next' | 'repeat' | 'skip' |
 * 'end' | 'submit' } | null. Anything else said during a question is the answer.
 */
function parseInterviewCommand(text) {
  const n = normalizeVoiceText(text).replace(/^(?:(?:ok|okay|so|please|can you|could you|i want to|i d like to|let s|lets)\s+)+/, '')
  const start = n.match(/^(?:start|begin|take|do|give me|conduct|run|practice|practise)\s+(?:a\s+|an\s+|the\s+|my\s+)?(?:mock\s+|practice\s+|ai\s+)?interview(?:\s+(?:for|as)\s+(?:a\s+|an\s+|the\s+)?(.+?))?(?:\s+please)?$/) ||
    n.match(/^(?:mock|practice) interview(?:\s+(?:for|as)\s+(?:a\s+|an\s+|the\s+)?(.+?))?$/)
  if (start) {
    const target = (start[1] || '').trim()
    if (/^(?:this|that|the current|current|selected|open)(?:\s+(?:job|role|one|position))?$/.test(target)) return { action: 'start', thisJob: true }
    return { action: 'start', role: target ? target.replace(/\s+(?:role|job|position)$/, '') : '' }
  }
  if (/^(?:next|next question|go on|move on|continue|ask (?:me )?the next(?: one| question)?|next one)(?:\s+please)?$/.test(n)) return { action: 'next' }
  if (/^(?:repeat|repeat (?:the |that )?question|say (?:the )?question again|what was the question|can you repeat(?: the question)?)(?:\s+please)?$/.test(n)) return { action: 'repeat' }
  if (/^(?:skip|skip (?:this|it|this question|the question)|pass|i don t know|i do not know|no idea)(?:\s+please)?$/.test(n)) return { action: 'skip' }
  if (/^(?:end|stop|finish|quit|exit|end|close)\s+(?:the\s+)?(?:mock\s+)?(?:interview|session|practice)(?:\s+please)?$|^(?:end it|i m done|i am done|that s enough)$/.test(n)) return { action: 'end' }
  if (/^(?:that s (?:my|it|all)|that is (?:my answer|it|all)|done|submit(?: my answer)?|i m finished|i am finished|finished|over)(?:\s+(?:answer|please))?$/.test(n)) return { action: 'submit' }
  return null
}

// ------------------------------------------------------------------ text-to-speech formatting
// Speech engines read "7036493674" as an amount ("seven hundred three crore…"). Identifiers must be read
// digit by digit; money must stay an amount. toSpeech() rewrites only what is spoken, never what is shown.
const MONEY_AFTER = /^\s*(?:lakhs?|lacs?|lakh|lac|lpa|crores?|cr\b|k\b|thousand|hundred|rupees?|rs\b|inr|per\s+(?:month|annum|year|hour)|a\s+month|\/\s*(?:month|year|annum)|percent|%)/i
const MONEY_BEFORE = /(?:₹|rs\.?|inr|rupees?|salary(?:\s+of)?|stipend(?:\s+of)?|pay(?:s|ing)?|ctc(?:\s+of)?|package(?:\s+of)?)\s*$/i
const CODE_BEFORE = /\b(?:pin\s*code|pincode|pin|zip(?:\s*code)?|postal\s+code|otp|code|id|number|no\.?|reference|ref)\s*(?:is|:|#)?\s*$/i

const DIGIT_NAMES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
/** "500100" -> "five zero zero one zero zero". Words, not "5 0 0", because voices read a lone 0 as "oh". */
function spellDigits(digits) {
  return String(digits).replace(/\D/g, '').split('').map((d) => DIGIT_NAMES[Number(d)]).join(' ')
}

function speakPhone(raw) {
  const plus = /^\s*\+/.test(raw)
  const digits = raw.replace(/\D/g, '')
  const groups = []
  let rest = digits
  if (digits.length > 10) { // country code first: "+91 98765 43210" -> "plus 9 1, 9 8 7 6 5, 4 3 2 1 0"
    groups.push(rest.slice(0, digits.length - 10))
    rest = rest.slice(digits.length - 10)
  }
  if (rest.length === 10) groups.push(rest.slice(0, 5), rest.slice(5))
  else for (let i = 0; i < rest.length; i += 4) groups.push(rest.slice(i, i + 4))
  return `${plus ? 'plus ' : ''}${groups.map(spellDigits).join(', ')}`
}

function speakEmail(email) {
  const [local, domain] = email.split('@')
  const say = (part) => part
    .replace(/\./g, ' dot ')
    .replace(/_/g, ' underscore ')
    .replace(/-/g, ' dash ')
    .replace(/\+/g, ' plus ')
    .replace(/\d{2,}/g, (d) => ` ${spellDigits(d)} `)
  return `${say(local)} at ${say(domain)}`.replace(/\s+/g, ' ').trim()
}

const EMAIL_IN_TEXT = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g
const URL_IN_TEXT = /(?<![\w@.])(?:https?:\/\/)?(?:www\.)?[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:com|in|co|org|net|dev|io|me|app|ai|info|tech|edu|gov|us|uk)(?:\/[^\s,;!?)]*)?(?![\w@])/g // lowercase ending: "ASP.NET" is not a link
const PHONE_IN_TEXT = /(?<![\w.])\+?\d(?:[\d\s-]*\d)?(?![\w.]*\d)/g

/** Formats text for the speech engine: phone numbers and codes digit by digit, emails and links spelled out. */
function toSpeech(text) {
  let out = String(text || '')
  out = out.replace(EMAIL_IN_TEXT, (email) => speakEmail(email))
  out = out.replace(URL_IN_TEXT, (match) => {
    const end = match.match(/\.+$/)?.[0] || '' // the sentence's full stop is not part of the link
    return match.slice(0, match.length - end.length)
      .replace(/^https?:\/\//i, '')
      .replace(/\/+$/, '')
      .replace(/\./g, ' dot ')
      .replace(/\//g, ' slash ')
      .replace(/_/g, ' underscore ')
      .replace(/-/g, ' dash ')
      .replace(/\s+/g, ' ')
      .trim() + end
  })
  // Indian comma grouping without a money word ("Telangana 5,00,100") is a PIN code, not "five lakh one hundred"
  out = out.replace(/(?<![\w.,])\d{1,2}(?:,\d{2})+,\d{3}(?![\w,]*\d)/g, (match, offset, whole) => {
    const digits = match.replace(/\D/g, '')
    const before = whole.slice(Math.max(0, offset - 24), offset)
    const after = whole.slice(offset + match.length, offset + match.length + 24)
    if (digits.length !== 6 || MONEY_AFTER.test(after) || MONEY_BEFORE.test(before)) return match
    return spellDigits(digits)
  })
  out = out.replace(PHONE_IN_TEXT, (match, offset, whole) => {
    const before = whole.slice(Math.max(0, offset - 24), offset)
    const after = whole.slice(offset + match.length, offset + match.length + 24)
    const digits = match.replace(/\D/g, '')
    const trailingSpace = /\s$/.test(match) ? ' ' : ''
    if (MONEY_AFTER.test(after) || MONEY_BEFORE.test(before)) return match // salary / stipend: keep the amount
    if (digits.length >= 7 && digits.length <= 15) return speakPhone(match.trim()) + trailingSpace
    if (digits.length >= 4 && CODE_BEFORE.test(before) && !/^(?:19|20)\d\d$/.test(digits)) return spellDigits(digits) + trailingSpace
    // a 6-digit number that isn't money is an Indian PIN code ("Hyderabad 500100", "500 100", "500-100")
    if (/^[1-9]\d{5}$/.test(digits) && /^\d{6}$|^\d{3}[\s-]+\d{3}$/.test(match.trim())) return spellDigits(digits) + trailingSpace
    return match
  })
  return out
}

function getVoiceBackDestination(history, current) {
  const index = Array.isArray(history) ? history.lastIndexOf(current) : -1
  if (index > 0) return history[index - 1]
  return current && current !== 'Search' ? 'Search' : null
}

module.exports = {
  isSensitiveRequest,
  parseInfoRequest,
  parseInterviewCommand,
  spellDigits,
  toSpeech,
  PAGE_LABELS,
  VOICE_CONTEXTUAL_STRINGS,
  chooseBestTranscript,
  correctTranscript,
  isExpectedReply,
  parseNavigation,
  splitNavigationCommand,
  appendProfileList,
  isAffirmative,
  isCurrentPageQuestion,
  isNegative,
  isRepeatRequest,
  normalizeProfileValue,
  parseProfileCommand,
  parseSavedResumeDownload,
  parseSpeechRateCommand,
  removeFromProfileList,
  spokenToEmail,
  spokenToPhone,
  spokenToUrl,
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
