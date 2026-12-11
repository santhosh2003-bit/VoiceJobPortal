const assert = require('node:assert/strict')
const { describe, it } = require('node:test')
const { geocodeCity, timeSpeech, weatherSpeech } = require('../src/info')
const { getVoiceDestination, getVoicePageAction, isSensitiveRequest, parseInfoRequest, parseInterviewCommand } = require('../src/voiceCommands')

describe('live information', () => {
  for (const [text, expected] of [
    ['What is the weather today?', { kind: 'weather', city: null }],
    ['whats the weather like in pune', { kind: 'weather', city: 'pune' }],
    ['will it rain today', { kind: 'weather', city: null }],
    ['temperature in my area', { kind: 'weather', city: null }],
    ['what time is it', { kind: 'time' }],
    ["what is today's date", { kind: 'date' }],
    ['what day is it', { kind: 'date' }],
    ['latest AI news', { kind: 'news', topic: 'ai' }],
    ['any news', { kind: 'news', topic: 'AI' }],
    ['tell me tech news', { kind: 'news', topic: 'tech' }],
    ['what is the latest news about cricket', { kind: 'news', topic: 'cricket' }],
  ]) {
    it(`understands "${text}"`, () => assert.deepEqual(parseInfoRequest(text), expected))
  }
  for (const text of ['show me python jobs', 'find jobs in hyderabad', 'what is the salary', 'open the first job']) {
    it(`leaves "${text}" alone`, () => assert.equal(parseInfoRequest(text), null))
  }

  it('speaks the weather with numbers and advice', () => {
    const data = {
      current: { temperature_2m: 29.3, apparent_temperature: 33.1, relative_humidity_2m: 70, wind_speed_10m: 9.6, weather_code: 3 },
      daily: { temperature_2m_max: [31.2], temperature_2m_min: [21.4], precipitation_probability_max: [65] },
    }
    assert.equal(weatherSpeech(data, 'Hyderabad'),
      "Right now in Hyderabad it's 29 degrees Celsius with overcast skies, and it feels like 33. Humidity is 70 percent "
      + "and the wind is 10 kilometres per hour. Today's high is 31 and the low is 21 degrees. There's a 65 percent chance of rain, so carry an umbrella.")
    assert.match(weatherSpeech({}), /could not get the weather/)
  })

  it('reads the phone clock', () => {
    const now = new Date(2026, 11, 6, 15, 45)
    assert.equal(timeSpeech('date', now), 'Today is Sunday, 6 December 2026.')
    assert.match(timeSpeech('time', now), /^It's 3:45 PM\.$/)
  })

  it('finds a city, preferring India', async () => {
    const fakeFetch = async () => ({ ok: true, json: async () => ({ results: [
      { name: 'Hyderabad', admin1: 'Sindh', country_code: 'PK', latitude: 25.4, longitude: 68.4 },
      { name: 'Hyderabad', admin1: 'Telangana', country_code: 'IN', latitude: 17.38, longitude: 78.46 },
    ] }) })
    assert.deepEqual(await geocodeCity('Hyderabad', fakeFetch), { latitude: 17.38, longitude: 78.46, name: 'Hyderabad, Telangana' })
  })
})

describe('privacy', () => {
  for (const text of ['what is my password', 'tell me my OTP', 'read my card number', 'what is my aadhaar number', 'show my bank account']) {
    it(`never reads out "${text}"`, () => assert.equal(isSensitiveRequest(text), true))
  }
  for (const text of ['what is my phone number', 'read my profile', 'what is my email']) {
    it(`still reads profile: "${text}"`, () => assert.equal(isSensitiveRequest(text), false))
  }
})

describe('mock interview voice commands', () => {
  for (const [text, expected] of [
    ['start a mock interview', { action: 'start', role: '' }],
    ['start mock interview for data analyst', { action: 'start', role: 'data analyst' }],
    ['take a mock interview for this job', { action: 'start', thisJob: true }],
    ['mock interview for react developer role', { action: 'start', role: 'react developer' }],
    ['next question', { action: 'next' }],
    ['repeat the question', { action: 'repeat' }],
    ['skip', { action: 'skip' }],
    ["I don't know", { action: 'skip' }],
    ['end the interview', { action: 'end' }],
    ["that's my answer", { action: 'submit' }],
  ]) {
    it(`understands "${text}"`, () => assert.deepEqual(parseInterviewCommand(text), expected))
  }
  it('treats anything else as the answer', () => {
    assert.equal(parseInterviewCommand('I used SQL joins to build a sales dashboard'), null)
  })
  it('opens the Interview page from anywhere', () => {
    assert.equal(getVoicePageAction('start a mock interview for data analyst', 'Search'), 'Interview')
    assert.equal(getVoiceDestination('open interview'), 'Interview')
    assert.equal(getVoiceDestination('go to the mock interview page'), 'Interview')
  })
})
