const assert = require('node:assert/strict')
const { describe, it } = require('node:test')
const {
  appendProfileList, getProfileFieldKey, getVoiceDestination, getVoicePageAction, isAffirmative, isCurrentPageQuestion,
  isNegative, isRepeatRequest, normalizeProfileValue, parseApplicationsVoiceCommand, parseProfileCommand,
  parseSavedResumeDownload, parseSpeechRateCommand, removeFromProfileList, spokenToEmail, spokenToPhone, spokenToUrl,
} = require('../src/voiceCommands')

const parsed = (text, options) => {
  const command = parseProfileCommand(text, options)
  if (!command) return null
  const value = command.field ? normalizeProfileValue(command.field, command.value).value : command.value
  return { mode: command.mode, field: command.field, value }
}

describe('profile voice commands', () => {
  for (const [text, expected] of [
    // name changes, every common phrasing
    ['change my name to ravi kumar', { mode: 'set', field: 'full_name', value: 'Ravi Kumar' }],
    ['My name is Ravi Kumar', { mode: 'set', field: 'full_name', value: 'Ravi Kumar' }],
    ['call me Ravi', { mode: 'set', field: 'full_name', value: 'Ravi' }],
    ['rename me to Ravi Teja', { mode: 'set', field: 'full_name', value: 'Ravi Teja' }],
    ['set name as priya sharma', { mode: 'set', field: 'full_name', value: 'Priya Sharma' }],
    ['please change the full name to Ada Lovelace.', { mode: 'set', field: 'full_name', value: 'Ada Lovelace' }],
    ['can you update my name', { mode: 'set', field: 'full_name', value: '' }],
    // spoken contact details are converted
    ['my email is ravi dot kumar at gmail dot com', { mode: 'set', field: 'email', value: 'ravi.kumar@gmail.com' }],
    ['change my e-mail id to Ravi@Gmail.com', { mode: 'set', field: 'email', value: 'ravi@gmail.com' }],
    ['my phone number is nine eight seven six five four three two one zero', { mode: 'set', field: 'phone', value: '9876543210' }],
    ['change my mobile number to plus 91 98765 43210', { mode: 'set', field: 'phone', value: '+919876543210' }],
    ['update my linkedin to linkedin dot com slash in slash ravi', { mode: 'set', field: 'linkedin', value: 'linkedin.com/in/ravi' }],
    ['my github is ravikumar', { mode: 'set', field: 'github', value: 'github.com/ravikumar' }],
    // list fields
    ['add Docker to my skills', { mode: 'append', field: 'skills', value: 'Docker' }],
    ['add docker and kubernetes to skills', { mode: 'append', field: 'skills', value: 'docker and kubernetes' }],
    ['add a skill AWS', { mode: 'append', field: 'skills', value: 'AWS' }],
    ['I also know TypeScript', { mode: 'append', field: 'skills', value: 'TypeScript' }],
    ['remove Java from my skills', { mode: 'remove', field: 'skills', value: 'Java' }],
    ['clear my projects', { mode: 'clear', field: 'projects', value: '' }],
    // reading one field
    ['what is my phone number', { mode: 'query', field: 'phone', value: '' }],
    ["what's my email", { mode: 'query', field: 'email', value: '' }],
    ['read my skills', { mode: 'query', field: 'skills', value: '' }],
    // location
    ['I live in Hyderabad', { mode: 'set', field: 'location', value: 'Hyderabad' }],
    ['change my location to bangalore', { mode: 'set', field: 'location', value: 'Bangalore' }],
  ]) {
    it(`understands "${text}"`, () => {
      assert.deepEqual(parsed(text), expected)
      assert.equal(getVoicePageAction(text, 'Search'), 'Resume')
    })
  }

  for (const text of [
    'change location to Pune', 'remove location filter', 'show me python jobs', 'what are the skills',
    'what is the location', 'add remote jobs', 'my experience is 3 years show me jobs', 'clear skills',
  ]) {
    it(`leaves the job-search command "${text}" alone on Find jobs`, () => {
      assert.equal(parseProfileCommand(text), null)
      assert.notEqual(getVoicePageAction(text, 'Search'), 'Resume')
    })
  }

  it('allows short field edits while the Profile page is open', () => {
    assert.deepEqual(parsed('change location to Pune', { onProfilePage: true }), { mode: 'set', field: 'location', value: 'Pune' })
    assert.equal(getVoicePageAction('clear skills', 'Resume'), 'Resume')
  })

  it('normalises spoken values and flags values that look wrong', () => {
    assert.equal(spokenToEmail('ravi underscore k at yahoo dot co dot in'), 'ravi_k@yahoo.co.in')
    assert.equal(spokenToPhone('double nine eight triple seven six five four three'), '9987776543')
    assert.equal(spokenToUrl('ravi dot dev', 'portfolio'), 'ravi.dev')
    assert.ok(normalizeProfileValue('email', 'ravi at gmail').warning)
    assert.ok(normalizeProfileValue('phone', 'nine eight').warning)
    assert.equal(normalizeProfileValue('full_name', 'Ada Lovelace').warning, undefined)
  })

  it('adds and removes list items without duplicates', () => {
    assert.deepEqual(appendProfileList('Python, SQL', 'docker and python', 'skills'),
      { value: 'Python, SQL, docker', added: ['docker'], duplicates: ['python'] })
    assert.deepEqual(removeFromProfileList('Python, SQL, Java', 'java', 'skills'), { value: 'Python, SQL', removed: ['Java'] })
    assert.deepEqual(removeFromProfileList('Chat App - realtime chat\nPortfolio site', 'the chat app', 'projects'),
      { value: 'Portfolio site', removed: ['Chat App - realtime chat'] })
  })

  it('resolves spoken field names', () => {
    assert.equal(getProfileFieldKey('mobile number'), 'phone')
    assert.equal(getProfileFieldKey('my e-mail'), 'email')
    assert.equal(getProfileFieldKey('work experience'), 'experience')
    assert.equal(getProfileFieldKey('name'), 'full_name')
  })
})

describe('global voice helpers', () => {
  it('recognises confirmations, refusals, repeat and page questions', () => {
    for (const text of ['yes', 'yeah sure', 'go ahead', 'ok save it', 'yes please']) assert.equal(isAffirmative(text), true, text)
    for (const text of ['no', 'not now', 'no thanks', 'keep editing']) assert.equal(isNegative(text), true, text)
    for (const text of ['repeat that', 'say that again', 'sorry what', 'can you repeat', "I didn't catch that"]) assert.equal(isRepeatRequest(text), true, text)
    assert.equal(isCurrentPageQuestion('which screen am I on'), true)
  })

  it('changes the speaking speed', () => {
    assert.equal(parseSpeechRateCommand('speak slowly'), 'slower')
    assert.equal(parseSpeechRateCommand('slow down'), 'slower')
    assert.equal(parseSpeechRateCommand('talk faster please'), 'faster')
    assert.equal(parseSpeechRateCommand('normal speed'), 'normal')
    assert.equal(parseSpeechRateCommand('what jobs are there'), null)
  })

  it('navigates with bare page names', () => {
    assert.equal(getVoiceDestination('profile'), 'Resume')
    assert.equal(getVoiceDestination('applied jobs'), 'Applications')
    assert.equal(getVoiceDestination('go home'), 'Search')
    assert.equal(getVoiceDestination('python'), null)
  })

  it('downloads saved resumes by recency, number or company', () => {
    assert.deepEqual(parseSavedResumeDownload('download my latest resume'), { index: 0, which: 'latest' })
    assert.deepEqual(parseSavedResumeDownload('download resume 2'), { index: 1 })
    assert.deepEqual(parseSavedResumeDownload('download the resume for Nimbus Analytics'), { query: 'nimbus analytics' })
    assert.deepEqual(parseSavedResumeDownload('download resume'), { ambiguous: true })
    assert.equal(parseSavedResumeDownload('open my resumes'), null)
    assert.equal(getVoiceDestination('open my resumes'), 'Saved')
  })

  it('finds applications by company and treats latest as most recent', () => {
    assert.deepEqual(parseApplicationsVoiceCommand('what is the status of my Nimbus application'), { action: 'status', query: 'nimbus' })
    assert.deepEqual(parseApplicationsVoiceCommand('read my latest application'), { action: 'details', index: 0 })
    assert.deepEqual(parseApplicationsVoiceCommand('read my applications'), { action: 'list' })
  })
})

describe('speech formatting', () => {
  const { toSpeech } = require('../src/voiceCommands')
  for (const [text, spoken] of [
    ['Your phone is 7036493674.', 'Your phone is seven zero three six four, nine three six seven four.'],
    ['Your phone is +91 70364 93674.', 'Your phone is plus nine one, seven zero three six four, nine three six seven four.'],
    ['Phone: 703-649-3674.', 'Phone: seven zero three six four, nine three six seven four.'],
    ['Email: ravi.kumar123@gmail.com.', 'Email: ravi dot kumar one two three at gmail dot com.'],
    ['Your LinkedIn URL is linkedin.com/in/ravi-kumar.', 'Your LinkedIn URL is linkedin dot com slash in slash ravi dash kumar.'],
    ['Pin code 500032. Graduated in 2022.', 'Pin code five zero zero zero three two. Graduated in 2022.'],
    ['Your OTP is 4821.', 'Your OTP is four eight two one.'],
    ['Location: Hyderabad 500100.', 'Location: Hyderabad five zero zero one zero zero.'],
    ['Location: Dulapally, Hyderabad, Telangana 500 100.', 'Location: Dulapally, Hyderabad, Telangana five zero zero one zero zero.'],
    ['Location: Dulapally, Hyderabad, Telangana 500-100.', 'Location: Dulapally, Hyderabad, Telangana five zero zero one zero zero.'],
    ['Location: Dulapally, Hyderabad, Telangana 5,00,100.', 'Location: Dulapally, Hyderabad, Telangana five zero zero one zero zero.'],
    ['Gachibowli, Hyderabad, Telangana 500032', 'Gachibowli, Hyderabad, Telangana five zero zero zero three two'],
  ]) {
    it(`reads "${text}" as identifiers`, () => assert.equal(toSpeech(text), spoken))
  }
  for (const text of [
    'This role offers 6 to 10 lakhs per annum.', 'a stipend of about 17 to 25 thousand rupees a month',
    'Salary 1200000 per annum', 'paying 1500000 rupees', 'Salary 500000 per annum', 'Graduated in 2020.', 'a salary of 5,00,000 rupees', 'CTC of 5,00,000', 'I found 17 jobs in Hyderabad.',
    'Job 1. 4.5 to 8 lakhs per annum, 2 to 5 years of experience.', 'Skills: Node.js, ASP.NET, C#', 'Number 3: Python Developer',
  ]) {
    it(`keeps amounts and counts in "${text}"`, () => assert.equal(toSpeech(text), text))
  }
})
