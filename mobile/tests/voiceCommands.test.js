const assert = require('node:assert/strict')
const { describe, it } = require('node:test')
const { classifyAssistantSpeechResult, getProfileFieldKey, getVoiceBackDestination, getVoiceDestination, getVoicePageAction, isClearFiltersRequest, isJobSearchRequest, isLikelyAssistantEcho, isProfileDiscardRequest, isProfileEditRequest, isProfileReadRequest, isProfileSaveRequest, parseApplicationsVoiceCommand, parseProfileUpdateRequest } = require('../src/voiceCommands')
const { createVoiceCommandDeduper, createVoiceTurnGate, VOICE_STATE } = require('../src/voiceState')

describe('voice page command routing', () => {
  it('uses the canonical voice states and rejects stale turns', () => {
    assert.deepEqual(Object.values(VOICE_STATE), [
      'IDLE', 'LISTENING', 'PROCESSING', 'SPEAKING', 'INTERRUPTED', 'ERROR',
    ])
    const turns = createVoiceTurnGate()
    const first = turns.begin()
    const latest = turns.begin()
    assert.equal(turns.isCurrent(first), false)
    assert.equal(turns.isCurrent(latest), true)
    turns.invalidate()
    assert.equal(turns.isCurrent(latest), false)
  })

  it('deduplicates repeated final voice commands without blocking later repetition', () => {
    const deduper = createVoiceCommandDeduper(1500)
    assert.equal(deduper.accept('Show remote jobs', 1000), true)
    assert.equal(deduper.accept('show remote jobs!', 1800), false)
    assert.equal(deduper.accept('show remote jobs', 3000), true)
    deduper.reset()
    assert.equal(deduper.accept('show remote jobs', 3100), true)
  })

  for (const [command, page] of [
    ['read my applications', 'Applications'],
    ['tell me about my applied jobs', 'Applications'],
    ['save my profile', 'Resume'],
    ['read my profile', 'Resume'],
    ['update my full name to Ada Lovelace', 'Resume'],
    ['update my profile', 'Resume'],
    ['update my profile skills with TypeScript', 'Resume'],
    ['could you update my profile', 'Resume'],
    ['I would like to update my profile', 'Resume'],
    ['how many applications do I have', 'Applications'],
    ['refresh my applications', 'Applications'],
    ['what is the status of my first application', 'Applications'],
    ['show my saved resumes', 'Saved'],
    ['download the first saved resume', 'Saved'],
  ]) {
    it(`routes "${command}" to the page that can perform the action`, () => {
      assert.equal(getVoicePageAction(command), page)
    })
  }

  it('backs through visited tabs before falling back to Find jobs', () => {
    assert.equal(getVoiceBackDestination(['Search', 'Applications', 'Resume'], 'Resume'), 'Applications')
    assert.equal(getVoiceBackDestination(['Search'], 'Search'), null)
    assert.equal(getVoiceBackDestination([], 'Saved'), 'Search')
  })

  for (const [command, page] of [
    ['go to Applied', 'Applications'],
    ['open Profile', 'Resume'],
    ['show My resumes', 'Saved'],
    ['open Find jobs', 'Search'],
  ]) {
    it(`recognizes the "${command}" page label`, () => {
      assert.equal(getVoiceDestination(command), page)
    })
  }

  it('does not mistake a job search request for page navigation', () => {
    assert.equal(getVoicePageAction('find developer jobs'), null)
    assert.equal(getVoiceDestination('find developer jobs'), null)
  })

  it('recognizes requests to clear all job search filters', () => {
    for (const command of ['clear filter', 'clear filters', 'clear my search filters', 'remove all the filters', 'reset search', 'show all jobs']) {
      assert.equal(isClearFiltersRequest(command), true, command)
    }
    assert.equal(isClearFiltersRequest('remove the location filter'), false)
  })

  it('distinguishes job searches from unrelated app requests', () => {
    assert.equal(isJobSearchRequest('not development jobs'), true)
    assert.equal(isJobSearchRequest('how do I update my profile'), false)
    assert.equal(isJobSearchRequest('what experience do I have'), false)
    assert.equal(isJobSearchRequest('only remote ones'), true)
    assert.equal(isProfileReadRequest('read my profile'), true)
  })

  it('maps profile field aliases and keeps the spoken value', () => {
    assert.deepEqual(parseProfileUpdateRequest('change my name to Ada Lovelace'), {
      field: 'full_name',
      value: 'Ada Lovelace',
    })
    assert.deepEqual(parseProfileUpdateRequest('I want to change my skills to Python and SQL'), {
      field: 'skills',
      value: 'Python and SQL',
    })
    assert.deepEqual(parseProfileUpdateRequest('update my profile skills with TypeScript'), {
      field: 'skills',
      value: 'TypeScript',
    })
    assert.deepEqual(parseProfileUpdateRequest('could you update my email address to ada@example.com'), {
      field: 'email',
      value: 'ada@example.com',
    })
  })

  it('asks for a missing profile value and resolves the currently focused field', () => {
    assert.deepEqual(parseProfileUpdateRequest('update my email address'), {
      field: 'email',
      value: '',
    })
    assert.deepEqual(parseProfileUpdateRequest('change this field to ada@example.com'), {
      field: null,
      value: 'ada@example.com',
    })
    assert.equal(getProfileFieldKey('skills'), 'skills')
    assert.equal(getProfileFieldKey('phone number'), 'phone')
    assert.equal(getProfileFieldKey('favorite color'), null)
  })

  it('parses application list, refresh, count, and selected status requests', () => {
    assert.deepEqual(parseApplicationsVoiceCommand('read my applications'), { action: 'list' })
    assert.deepEqual(parseApplicationsVoiceCommand('refresh my applications'), { action: 'refresh' })
    assert.deepEqual(parseApplicationsVoiceCommand('how many applications do I have'), { action: 'count' })
    assert.deepEqual(parseApplicationsVoiceCommand('what is the status of my first application'), { action: 'status', index: 0 })
    assert.deepEqual(parseApplicationsVoiceCommand('read my application for Data Analyst'), {
      action: 'details',
      query: 'data analyst',
    })
    assert.deepEqual(parseApplicationsVoiceCommand('what is the status of my application at Contoso'), {
      action: 'status',
      query: 'contoso',
    })
  })

  it('recognizes explicit profile save and discard commands', () => {
    assert.equal(isProfileSaveRequest('save my profile'), true)
    assert.equal(isProfileSaveRequest('save it'), true)
    assert.equal(isProfileEditRequest('could you update my profile'), true)
    assert.equal(isProfileDiscardRequest('discard changes'), true)
    assert.equal(isProfileDiscardRequest('cancel profile changes'), true)
  })

  it('filters assistant playback even when the TTS cursor estimate is off', () => {
    const spoken = 'I can help you find jobs and update your resume profile. You can also open Profile.'
    assert.equal(isLikelyAssistantEcho('help you find jobs', spoken, 15), true)
    assert.equal(isLikelyAssistantEcho('open Profile', spoken, 15), false)
    assert.equal(isLikelyAssistantEcho('open Profile', spoken, 76), true)
    assert.equal(isLikelyAssistantEcho('find jobs and update your resume', spoken, 500), true)
    assert.equal(isLikelyAssistantEcho('find me a remote engineering role', spoken, 500), false)
  })

  it('dry-runs assistant echo, partial input, user interruption, and real user input', () => {
    const cases = [
      {
        transcript: 'find jobs and update your resume',
        spokenText: 'I can help you find jobs and update your resume profile.',
        speechCursor: 500,
        isFinal: true,
        isInterruption: false,
        expected: 'echo',
      },
      {
        transcript: 'show me remote engineering roles',
        spokenText: 'I have updated your profile successfully.',
        speechCursor: 100,
        isFinal: false,
        isInterruption: false,
        expected: 'partial',
      },
      {
        transcript: 'show me remote engineering roles in Pune',
        spokenText: 'I have updated your profile successfully.',
        speechCursor: 100,
        isFinal: true,
        isInterruption: false,
        expected: 'user',
      },
      {
        transcript: 'stop talking',
        spokenText: 'I can help you find jobs and update your resume profile.',
        speechCursor: 100,
        isFinal: true,
        isInterruption: true,
        expected: 'interrupt',
      },
      {
        transcript: 'open Profile',
        spokenText: '',
        recentSpeechText: 'I can help you find jobs and update your resume profile. You can also open Profile.',
        recentSpeechCursor: 88,
        recentSpeechEndedAt: 10000,
        now: 11000,
        isFinal: true,
        isInterruption: false,
        expected: 'echo',
      },
      {
        transcript: 'open Profile',
        spokenText: '',
        recentSpeechText: 'I can help you find jobs and update your resume profile. You can also open Profile.',
        recentSpeechCursor: 88,
        recentSpeechEndedAt: 10000,
        now: 13000,
        isFinal: true,
        isInterruption: false,
        expected: 'user',
      },
      {
        transcript: 'I can help you find jobs',
        spokenText: '',
        recentSpeechText: 'I can help you find jobs and update your resume profile. You can also open Profile.',
        recentSpeechCursor: 88,
        recentSpeechEndedAt: 10000,
        now: 11000,
        isFinal: true,
        isInterruption: false,
        expected: 'echo',
      },
    ]

    for (const testCase of cases) {
      assert.equal(classifyAssistantSpeechResult(testCase), testCase.expected, testCase.transcript)
    }
  })
})
