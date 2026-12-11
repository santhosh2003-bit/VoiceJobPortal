import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { storeGet, storeSet } from '../lib/api'

export const ttsSupported =
  typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window

/** Make text sound right when read aloud (symbols, acronyms, ranges). */
export function toSpeakable(text = '') {
  return text
    .replace(/UI\/UX/gi, 'U I, U X')
    .replace(/\bui ux\b/gi, 'U I, U X')
    .replace(/CI\/CD/gi, 'C I, C D')
    .replace(/\bASP\.NET\b/g, 'A S P dot net')
    .replace(/\.NET\b/g, 'dot net')
    .replace(/\bC#/g, 'C sharp')
    .replace(/\b(\w+)\.js\b/gi, '$1 J S')
    .replace(/\bqa\b/gi, 'Q A')
    .replace(/\bhr\b/gi, 'H R')
    .replace(/\bbi\b/gi, 'B I')
    .replace(/\bdevops\b/gi, 'dev ops')
    .replace(/(\d)\s*-\s*(\d)/g, '$1 to $2')
    .replace(/₹/g, '')
    .replace(/\bLPA\b/g, 'lakhs per annum')
    .replace(/\//g, ' ')
}

/** Chrome stops long utterances after ~15 s, so speak sentence-sized chunks. */
function chunk(text, max = 170) {
  const sentences = text.split(/(?<=[^\d\s][.!?])\s+/)
  const out = []
  let current = ''
  for (const s of sentences) {
    if (current && (current + ' ' + s).length > max) {
      out.push(current)
      current = s
    } else current = current ? `${current} ${s}` : s
  }
  if (current.trim()) out.push(current)
  return out
}

function score(voice) {
  const lang = (voice.lang || '').toLowerCase()
  let s = lang === 'en-in' ? 40 : lang.startsWith('en-gb') || lang.startsWith('en-us') ? 20 : 10
  if (/natural|neural|online|premium|enhanced/i.test(voice.name)) s += 45
  if (/google/i.test(voice.name)) s += 15
  if (voice.default) s += 5
  return s
}

export function useSpeechSynthesis({ pulseRef } = {}) {
  const [voices, setVoices] = useState([])
  const [voiceURI, setVoiceURI] = useState(() => storeGet('voicehire_voice') || '')
  const [rate, setRate] = useState(() => Number(storeGet('voicehire_rate')) || 0.95)
  const runRef = useRef(0)

  useEffect(() => {
    if (!ttsSupported) return undefined
    const synth = window.speechSynthesis
    const load = () =>
      setVoices(
        synth
          .getVoices()
          .filter((v) => /^en/i.test(v.lang))
          .sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name)),
      )
    load()
    synth.addEventListener?.('voiceschanged', load)
    return () => {
      synth.removeEventListener?.('voiceschanged', load)
      synth.cancel()
    }
  }, [])

  const voice = useMemo(
    () => voices.find((v) => v.voiceURI === voiceURI) || voices[0] || null,
    [voices, voiceURI],
  )
  const selectedVoiceURI = voices.some((v) => v.voiceURI === voiceURI) ? voiceURI : ''

  const cancel = useCallback(() => {
    runRef.current += 1
    if (ttsSupported) window.speechSynthesis.cancel()
  }, [])

  /** Speaks [{section, text}] in order. Resolves true when finished, false when interrupted. */
  const speak = useCallback(
    (segments, { onSegment } = {}) =>
      new Promise((resolve) => {
        if (!ttsSupported || !segments?.length) return resolve(true)
        const synth = window.speechSynthesis
        const run = ++runRef.current
        synth.cancel()
        const parts = []
        segments.forEach((seg) =>
          chunk(toSpeakable(seg.text)).forEach((text, i) => parts.push({ text, section: seg.section ?? null, first: i === 0 })),
        )
        let i = 0
        const bump = (amount) => {
          if (pulseRef) pulseRef.current = Math.min(1.6, (pulseRef.current || 0) + amount)
        }
        const next = () => {
          if (run !== runRef.current) return resolve(false)
          if (i >= parts.length) return resolve(true)
          const part = parts[i++]
          if (part.first) onSegment?.(part.section)
          const u = new SpeechSynthesisUtterance(part.text)
          if (voice) {
            u.voice = voice
            u.lang = voice.lang
          } else u.lang = 'en-IN'
          u.rate = rate
          u.onstart = () => bump(0.8)
          u.onboundary = () => bump(0.5)
          u.onend = next
          u.onerror = (e) => (e.error === 'interrupted' || e.error === 'canceled' ? resolve(false) : next())
          synth.speak(u)
        }
        // Chrome sometimes drops an utterance queued in the same tick as cancel().
        setTimeout(next, 60)
      }),
    [voice, rate, pulseRef],
  )

  const chooseVoice = useCallback((uri) => {
    setVoiceURI(uri)
    storeSet('voicehire_voice', uri || null)
  }, [])
  const chooseRate = useCallback((r) => {
    setRate(r)
    storeSet('voicehire_rate', String(r))
  }, [])
  const preview = useCallback(
    () =>
      speak([
        {
          section: null,
          text: 'Hello, and welcome to VoiceHire. I can help you find relevant roles, compare opportunities, and manage your applications. Tell me the position, location, or skills you have in mind.',
        },
      ]),
    [speak],
  )

  return {
    supported: ttsSupported,
    voices,
    voice,
    selectedVoiceURI,
    chooseVoice,
    rate,
    chooseRate,
    speak,
    preview,
    cancel,
  }
}
