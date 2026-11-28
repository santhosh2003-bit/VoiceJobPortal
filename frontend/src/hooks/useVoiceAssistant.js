import { useCallback, useEffect, useRef, useState } from 'react'
import { api, storeGet, storeSet } from '../lib/api'
import { startRecording } from '../lib/recorder'
import { useMicLevel } from './useMicLevel'
import { useSpeechSynthesis } from './useSpeechSynthesis'

const Recognition = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null
export const browserSttSupported = Boolean(Recognition)
const canRecord = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia)

const BLOCKED = 'Microphone access is blocked. Allow the microphone from the address bar, then tap the orb again.'
const ERRORS = {
  'not-allowed': BLOCKED,
  'service-not-allowed': BLOCKED,
  'audio-capture': 'No microphone was found. Connect one, or type your question below.',
  network: 'Browser speech recognition needs an internet connection. You can type your question below.',
  'language-not-supported': 'This browser cannot recognise the selected language. Try English (India) or English (US).',
}
const NOTHING_HEARD = "I didn't hear anything. Tap the orb and try again."

export const START_SUGGESTIONS = [
  'Data analyst jobs in Hyderabad',
  'Remote React developer jobs',
  'Python jobs above 10 lakhs',
  'Internships for freshers',
]

/**
 * Voice loop: listen -> speech-to-text -> /api/assistant -> speak the answer.
 *
 * Speech-to-text engines:
 *   wispr   - records WAV in the browser, our backend sends it to Wispr Flow
 *   browser - the Web Speech API built into Chrome / Edge (fallback)
 *
 * status: idle | listening | thinking | speaking   (busy: transcribing | searching)
 */
export function useVoiceAssistant({ getContext, onResponse, onSegment, onResumeCommand, onJobFeedback }) {
  const [open, setOpen] = useState(false)
  const [status, setStatusState] = useState('idle')
  const [busy, setBusy] = useState('searching')
  const [interim, setInterim] = useState('')
  const [messages, setMessages] = useState([])
  const [error, setError] = useState('')
  const [hint, setHint] = useState('')
  const [suggestions, setSuggestions] = useState(START_SUGGESTIONS)
  const [handsFree, setHandsFreeState] = useState(() => storeGet('voicehire_handsfree') !== 'off')
  const [voiceReplies, setVoiceRepliesState] = useState(() => storeGet('voicehire_voice_replies') !== 'off')
  const [lang, setLangState] = useState(() => storeGet('voicehire_lang') || 'en-IN')
  const [wisprAvailable, setWisprAvailable] = useState(false)
  const [enginePref, setEnginePref] = useState(() => storeGet('voicehire_engine') || 'auto')

  const engine = enginePref === 'browser' || !wisprAvailable || !canRecord ? 'browser' : 'wispr'

  const levelRef = useRef(0)
  const pulseRef = useRef(0)
  const mic = useMicLevel(levelRef)
  const tts = useSpeechSynthesis({ pulseRef })

  const statusRef = useRef('idle')
  const recRef = useRef(null) // browser SpeechRecognition session
  const captureRef = useRef(null) // Wispr Flow recording session
  const listenRef = useRef(null)
  const idRef = useRef(0)
  const callbacks = useRef({})
  callbacks.current = { getContext, onResponse, onSegment, onResumeCommand, onJobFeedback }
  const settings = useRef({})
  settings.current = { handsFree, voiceReplies, lang, engine }

  useEffect(() => {
    api.voiceConfig()
      .then((cfg) => setWisprAvailable(Boolean(cfg.wispr_available)))
      .catch(() => setWisprAvailable(false))
  }, [])

  const setStatus = useCallback((s) => {
    statusRef.current = s
    setStatusState(s)
  }, [])
  const push = useCallback((m) => setMessages((list) => [...list.slice(-40), { id: ++idRef.current, at: Date.now(), ...m }]), [])

  /** Stop any microphone session without processing what was recorded. */
  const cancelCapture = useCallback(() => {
    const rec = recRef.current
    recRef.current = null
    try {
      rec?.abort()
    } catch {
      /* already stopped */
    }
    const cap = captureRef.current
    captureRef.current = null
    cap?.rec?.cancel()
    mic.stop()
  }, [mic])

  const ask = useCallback(
    async (text, { fromVoice = false, silent = false, via = null } = {}) => {
      const clean = (text || '').trim()
      if (!clean) return
      tts.cancel()
      setOpen(true)
      setError('')
      setHint('')
      setInterim('')
      if (!silent) push({ role: 'user', text: clean, voice: fromVoice, via })
      setBusy('searching')
      setStatus('thinking')

      const ctx = callbacks.current.getContext() || {}
      const yes = /^(yes|yeah|yep|sure|okay|ok|do it|create (my )?(resume|cv)|generate (my )?(resume|cv))\b/i.test(clean)
      const no = /^(no|nope|skip|apply without|not now)\b/i.test(clean)
      const useSaved = /\b(use|choose|select|apply with)\b.*\b(saved|existing|latest|previous)\b.*\b(resume|pdf|cv)\b|\b(use|choose|select)\s+(my\s+)?(latest|saved)\s+(resume|pdf|cv)\b/i.test(clean)
      if (ctx.resume_offer_job_id && (yes || no || useSaved) && callbacks.current.onResumeCommand) {
        let reply
        try {
          reply = await callbacks.current.onResumeCommand(ctx.resume_offer_job_id, useSaved ? 'saved' : yes ? 'generate' : 'skip')
        } catch (e) {
          reply = e.message || 'I could not finish that application.'
        }
        push({ role: 'bot', text: reply })
        if (settings.current.voiceReplies && tts.supported) {
          setStatus('speaking')
          await tts.speak([{ section: null, text: reply }], { onSegment: (s) => callbacks.current.onSegment?.(s) })
          callbacks.current.onSegment?.(null)
        }
        setStatus('idle')
        return
      }

      const negativeFeedback = /^(?:not for me|not a good fit|not interested(?: in this job)?|bad fit|poor fit|don't recommend this job|do not recommend this job|i dislike this job|this is not a good fit)\b/i.test(clean)
      const positiveFeedback = !negativeFeedback && /^(?:good fit|this is (?:a )?good fit|mark (?:this job )?as a good fit|i like this job|(?:it )?looks like a fit|i'm interested in this job)\b/i.test(clean)
      if (ctx.current_job_id && (positiveFeedback || negativeFeedback) && callbacks.current.onJobFeedback) {
        let reply
        try {
          reply = await callbacks.current.onJobFeedback(ctx.current_job_id, positiveFeedback ? 1 : -1)
        } catch (e) {
          reply = e.message || 'I could not save that job feedback.'
        }
        push({ role: 'bot', text: reply })
        if (settings.current.voiceReplies && tts.supported) {
          setStatus('speaking')
          await tts.speak([{ section: null, text: reply }], { onSegment: (s) => callbacks.current.onSegment?.(s) })
          callbacks.current.onSegment?.(null)
        }
        setStatus('idle')
        return
      }

      let res
      try {
        res = await api.assistant({ text: clean, ...ctx, voice: fromVoice })
      } catch (e) {
        setStatus('idle')
        setError(e.message)
        return
      }
      callbacks.current.onResponse?.(res)
      push({
        role: 'bot', text: res.reply, intent: res.intent, filters: res.filters, detected: res.detected,
        total: res.total, relaxed: res.relaxed, jobTitle: res.job?.title,
      })
      if (res.suggestions?.length) setSuggestions(res.suggestions)
      if (res.intent === 'stop') {
        setStatus('idle')
        return
      }

      let finished = true
      if (settings.current.voiceReplies && tts.supported) {
        setStatus('speaking')
        finished = await tts.speak(res.segments, { onSegment: (s) => callbacks.current.onSegment?.(s) })
        callbacks.current.onSegment?.(null)
      }
      if (statusRef.current === 'speaking' || statusRef.current === 'thinking') setStatus('idle')
      if (finished && fromVoice && res.expect_reply && settings.current.handsFree) listenRef.current?.()
    },
    [push, setStatus, tts],
  )

  // ---------------------------------------------------------------- Wispr Flow
  const finishWispr = useCallback(
    async (session) => {
      if (captureRef.current !== session) return
      if (!session.rec) {
        session.pending = true // recorder still starting; finish right after
        return
      }
      captureRef.current = null
      const { wavBase64, hadSpeech } = session.rec.stop()
      if (!hadSpeech) {
        setStatus('idle')
        setHint(NOTHING_HEARD)
        return
      }
      setBusy('transcribing')
      setStatus('thinking')
      try {
        const result = await api.transcribe(wavBase64, settings.current.lang)
        if (!result.text) {
          setStatus('idle')
          setHint("I couldn't make out any words. Please try again.")
          return
        }
        setInterim(result.text)
        ask(result.text, { fromVoice: true, via: 'Wispr Flow' })
      } catch (e) {
        setStatus('idle')
        setError(`${e.message} You can switch to the browser engine in voice settings.`)
      }
    },
    [ask, setStatus],
  )

  const listenWispr = useCallback(async () => {
    const session = { rec: null, pending: false }
    captureRef.current = session
    setStatus('listening')
    try {
      session.rec = await startRecording({
        levelRef,
        onSpeechStart: () => setHint(''),
        onAutoStop: () => finishWispr(session),
      })
    } catch (e) {
      if (captureRef.current === session) {
        captureRef.current = null
        setStatus('idle')
        setError(e?.name === 'NotAllowedError' ? BLOCKED : 'Could not start the microphone. Please try again.')
      }
      return
    }
    if (captureRef.current !== session) {
      session.rec.cancel() // cancelled while the microphone was starting
      return
    }
    if (session.pending) finishWispr(session)
  }, [finishWispr, setStatus])

  // ---------------------------------------------------------------- browser engine
  const listenBrowser = useCallback(() => {
    if (!Recognition) {
      setError('Voice input in this browser needs Wispr Flow on the server, or Google Chrome / Microsoft Edge. You can type your question below.')
      return
    }
    const rec = new Recognition()
    rec.lang = settings.current.lang
    rec.interimResults = true
    rec.continuous = false
    rec.maxAlternatives = 1
    let finalText = ''
    let lastInterim = ''

    rec.onstart = () => {
      if (recRef.current !== rec) return
      setStatus('listening')
      mic.start()
    }
    rec.onresult = (e) => {
      let partial = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]
        if (r.isFinal) finalText += `${r[0].transcript} `
        else partial += r[0].transcript
      }
      lastInterim = partial
      setInterim(`${finalText}${partial}`.trim())
    }
    rec.onerror = (e) => {
      if (e.error === 'no-speech') setHint(NOTHING_HEARD)
      else if (ERRORS[e.error]) setError(ERRORS[e.error])
    }
    rec.onend = () => {
      if (recRef.current !== rec) return // replaced by a newer session
      recRef.current = null
      mic.stop()
      const heard = (finalText || lastInterim).trim()
      if (heard) ask(heard, { fromVoice: true, via: 'Browser' })
      else {
        if (statusRef.current === 'listening') setStatus('idle')
        setInterim('')
      }
    }

    recRef.current = rec
    try {
      rec.start()
      setStatus('listening')
    } catch {
      recRef.current = null
      setStatus('idle')
      setError('Could not start the microphone. Please try again.')
    }
  }, [ask, mic, setStatus])

  const listen = useCallback(() => {
    setOpen(true)
    tts.cancel()
    cancelCapture()
    setError('')
    setHint('')
    setInterim('')
    if (settings.current.engine === 'wispr') listenWispr()
    else listenBrowser()
  }, [cancelCapture, listenBrowser, listenWispr, tts])
  listenRef.current = listen

  /** Orb button: start talking / finish talking / interrupt the bot and talk. */
  const toggle = useCallback(() => {
    const s = statusRef.current
    if (s === 'listening') {
      if (captureRef.current) finishWispr(captureRef.current)
      else recRef.current?.stop()
      return
    }
    if (s === 'thinking') return
    listen()
  }, [finishWispr, listen])

  const stopAll = useCallback(() => {
    cancelCapture()
    tts.cancel()
    setInterim('')
    callbacks.current.onSegment?.(null)
    setStatus('idle')
  }, [cancelCapture, setStatus, tts])

  const close = useCallback(() => {
    stopAll()
    setOpen(false)
  }, [stopAll])

  useEffect(() => () => {
    try {
      recRef.current?.abort()
    } catch {
      /* ignore */
    }
    captureRef.current?.rec?.cancel()
  }, [])

  const setHandsFree = (v) => {
    setHandsFreeState(v)
    storeSet('voicehire_handsfree', v ? 'on' : 'off')
  }
  const setVoiceReplies = (v) => {
    setVoiceRepliesState(v)
    storeSet('voicehire_voice_replies', v ? 'on' : 'off')
    if (!v) tts.cancel()
  }
  const setLang = (v) => {
    setLangState(v)
    storeSet('voicehire_lang', v)
  }
  const setEngine = (v) => {
    setEnginePref(v)
    storeSet('voicehire_engine', v)
  }

  return {
    open, setOpen, close, status, busy, interim, messages, error, hint, suggestions,
    listen, toggle, ask, stopAll, levelRef, pulseRef, tts,
    engine, enginePref, setEngine, wisprAvailable, browserSttSupported,
    handsFree, setHandsFree, voiceReplies, setVoiceReplies, lang, setLang,
  }
}
