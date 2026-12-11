const assert = require('node:assert/strict')
const { describe, it } = require('node:test')
const {
  chooseBestTranscript, classifyAssistantSpeechResult, correctTranscript, getVoiceDestination, isProfileDiscardRequest,
  parseNavigation, splitNavigationCommand,
} = require('../src/voiceCommands')

describe('discard changes', () => {
  for (const text of ['discard', 'discard changes', 'discard the changes', 'discard all changes', 'please discard my changes',
    'discard it', 'okay discard everything', 'throw away my changes', 'undo all changes', 'cancel my changes',
    'revert my edits', 'restore the saved version', 'scrap the draft', 'discard all the unsaved changes']) {
    it(`accepts "${text}"`, () => assert.equal(isProfileDiscardRequest(text), true))
  }
  for (const text of ['forget it', 'cancel it', 'clear everything', 'reset it', 'cancel', 'undo', 'clear filters',
    'never mind', 'delete my projects', 'remove the location filter']) {
    it(`does not treat "${text}" as discard`, () => assert.equal(isProfileDiscardRequest(text), false))
  }
  it('repairs how recognisers mishear discard', () => {
    assert.equal(correctTranscript('this card changes'), 'discard changes')
    assert.equal(isProfileDiscardRequest(correctTranscript('this card all the changes')), true)
    assert.equal(correctTranscript('my e mail is Ravi@Gmail.com'), 'my e mail is Ravi@Gmail.com')
  })
})

describe('replies right after a prompt are not dropped as echo', () => {
  const spoken = 'I set your skills to Python. Should I save it now? Say yes to save, no to keep editing, or “discard changes”.'
  const classify = (transcript) => classifyAssistantSpeechResult({
    transcript, spokenText: '', recentSpeechText: spoken, recentSpeechCursor: spoken.length,
    recentSpeechEndedAt: 1000, now: 2000, isFinal: true, isInterruption: false,
  })
  for (const reply of ['discard changes', 'yes', 'no', 'save', 'yes please', 'discard all changes']) {
    it(`"${reply}" is the user`, () => assert.equal(classify(reply), 'user'))
  }
  it('a run of the prompt itself is still echo', () => {
    assert.equal(classify('say yes to save no to keep editing'), 'echo')
    assert.equal(classify('keep editing or discard changes'), 'echo')
  })
})

describe('navigation said any way', () => {
  for (const [text, page] of [
    ['open the profile section', 'Resume'], ['okay open the profile section', 'Resume'], ['open my resume', 'Resume'],
    ['open profiles', 'Resume'], ['open my account', 'Resume'], ['can you open the profle', 'Resume'],
    ['take me to my profile please', 'Resume'], ['profile section', 'Resume'], ['open the saved section', 'Saved'],
    ['switch to my resumes tab', 'Saved'], ['open the applied section', 'Applications'], ['go to aplied', 'Applications'],
    ['open jobs section', 'Search'], ['back to find jobs', 'Search'], ['go home', 'Search'], ['jobs page', 'Search'],
  ]) {
    it(`"${text}" opens ${page}`, () => assert.equal(getVoiceDestination(text), page))
  }
  for (const text of ['show me python jobs', 'find developer jobs', 'jobs', 'search', 'python', 'open the first job',
    'open it', 'open that', 'open requirements section', 'show jobs in hyderabad']) {
    it(`"${text}" is not navigation`, () => assert.equal(parseNavigation(text)?.destination ?? null, null))
  }
  it('asks which section for "open this section"', () => {
    for (const text of ['Okay, open this section', 'choose this section', 'go to that tab']) assert.deepEqual(parseNavigation(text), { ask: true })
  })
  it('splits "open X and do Y"', () => {
    assert.deepEqual(splitNavigationCommand('open profile and change my name to Ravi'), { destination: 'Resume', remainder: 'change my name to Ravi' })
    assert.deepEqual(splitNavigationCommand('okay open profile then read my skills'), { destination: 'Resume', remainder: 'read my skills' })
    assert.deepEqual(splitNavigationCommand('go to applied and read my applications'), { destination: 'Applications', remainder: 'read my applications' })
    assert.equal(splitNavigationCommand('change my name and email'), null)
  })
  it('picks the recognition alternative that is a real command', () => {
    assert.equal(chooseBestTranscript([{ transcript: 'this card changes', confidence: 0.8 }, { transcript: 'discard changes', confidence: 0.6 }]), 'discard changes')
    assert.equal(chooseBestTranscript([{ transcript: 'open the pro file', confidence: 0.7 }]), 'open the profile')
    assert.equal(chooseBestTranscript([{ transcript: 'show me python jobs', confidence: 0.9 }, { transcript: 'show me pie than jobs', confidence: 0.3 }]), 'show me python jobs')
  })
})
