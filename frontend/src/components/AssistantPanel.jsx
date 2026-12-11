import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertCircle, AudioLines, Mic, Send, Settings2, Sparkles, Volume2, X } from 'lucide-react'
import VoiceOrb from './VoiceOrb'
import { cn, filterChips, isDetected } from '../lib/format'

const STATUS_TEXT = {
  idle: 'Tap the orb and speak',
  listening: 'Listening... tap the orb when you finish',
  speaking: 'Speaking... tap the orb to interrupt',
}
const LANGS = [
  ['en-IN', 'English (India)'],
  ['en-US', 'English (US)'],
  ['en-GB', 'English (UK)'],
]

function Toggle({ checked, onChange, label, hint }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 py-1.5">
      <span>
        <span className="block text-sm font-medium text-slate-100">{label}</span>
        {hint && <span className="block text-xs text-slate-400">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cn('relative h-6 w-11 shrink-0 rounded-full transition', checked ? 'bg-violet-500' : 'bg-slate-600')}
      >
        <span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all', checked ? 'left-[22px]' : 'left-0.5')} />
      </button>
    </label>
  )
}

function Settings({ va }) {
  const darkSelect = 'select border-white/10 bg-slate-900 text-slate-100 focus:ring-violet-500/30'
  return (
    <motion.div
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      className="relative overflow-hidden border-b border-white/10 bg-slate-900/80"
    >
      <div className="space-y-3 p-4">
        <div>
          <span className="field-label text-slate-400">Speech-to-text engine</span>
          <select
            className={darkSelect}
            value={va.engine}
            onChange={(e) => va.setEngine(e.target.value === 'wispr' ? 'auto' : 'browser')}
          >
            <option value="wispr" disabled={!va.wisprAvailable}>
              Wispr Flow{va.wisprAvailable ? '' : ' (add WISPR_API_KEY on the server)'}
            </option>
            <option value="browser" disabled={!va.browserSttSupported}>
              Browser speech recognition{va.browserSttSupported ? '' : ' (Chrome / Edge only)'}
            </option>
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <span className="field-label text-slate-400">I speak</span>
            <select className={darkSelect} value={va.lang} onChange={(e) => va.setLang(e.target.value)}>
              {LANGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div>
            <span className="field-label text-slate-400">Speaking pace</span>
            <select className={darkSelect} value={va.tts.rate} onChange={(e) => va.tts.chooseRate(Number(e.target.value))}>
              {[[0.85, 'Relaxed'], [0.95, 'Professional'], [1, 'Natural'], [1.15, 'Brisk'], [1.3, 'Fast']].map(([r, label]) => (
                <option key={r} value={r}>{label}</option>
              ))}
            </select>
          </div>
        </div>
        {va.tts.supported && (
          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="field-label mb-0 text-slate-400">Spoken voice</span>
              <button
                type="button"
                onClick={() => va.tts.preview()}
                disabled={!va.tts.voice}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-violet-200 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
                aria-label="Preview selected voice"
              >
                <Volume2 className="h-3.5 w-3.5" /> Preview
              </button>
            </div>
            {va.tts.voices.length > 0 ? (
              <>
                <select
                  className={darkSelect}
                  value={va.tts.selectedVoiceURI}
                  onChange={(e) => va.tts.chooseVoice(e.target.value)}
                  aria-label="Choose assistant voice"
                >
                  <option value="">Recommended voice</option>
                  {va.tts.voices.map((v) => (
                    <option key={v.voiceURI} value={v.voiceURI}>{v.name} — {v.lang}</option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-slate-400">Choose from English voices installed in your browser or device.</p>
              </>
            ) : (
              <p className="text-xs text-slate-400" role="status">No English voices are available yet. Check your browser or device voice settings.</p>
            )}
          </div>
        )}
        <Toggle checked={va.handsFree} onChange={va.setHandsFree} label="Hands-free conversation" hint="Listen again automatically after each answer" />
        <Toggle checked={va.voiceReplies} onChange={va.setVoiceReplies} label="Speak replies" hint="Read answers and job details aloud" />
      </div>
    </motion.div>
  )
}

function Message({ m }) {
  if (m.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-2xl rounded-br-md bg-gradient-to-br from-indigo-500 to-violet-600 px-3.5 py-2.5 text-sm text-white shadow-lg shadow-violet-900/30">
          <p>{m.text}</p>
          {m.voice && (
            <p className="mt-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-indigo-100/80">
              <Mic className="h-3 w-3" /> via {m.via || 'voice'}
            </p>
          )}
        </div>
      </div>
    )
  }
  const chips = m.filters ? filterChips(m.filters).filter((c) => isDetected(c, m.detected)) : []
  return (
    <div className="flex gap-2">
      <span className="mt-1 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-gradient-to-br from-fuchsia-500 to-indigo-500">
        <Sparkles className="h-3.5 w-3.5 text-white" />
      </span>
      <div className="max-w-[85%] rounded-2xl rounded-tl-md border border-white/10 bg-white/[0.06] px-3.5 py-2.5 text-sm leading-relaxed text-slate-100">
        <p>{m.text}</p>
        {chips.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {chips.map((c) => (
              <span key={c.id} className="chip border border-violet-400/30 bg-violet-500/15 text-violet-100">
                <span className="text-violet-300/80">{c.label}:</span> {c.value}
              </span>
            ))}
          </div>
        )}
        {m.total != null && (
          <p className="mt-2 text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
            {m.total} job{m.total === 1 ? '' : 's'} on screen
            {m.relaxed?.length ? ` - widened: ${m.relaxed.join(', ')}` : ''}
          </p>
        )}
      </div>
    </div>
  )
}

export default function AssistantPanel({ va, isDesktop }) {
  const [text, setText] = useState('')
  const [showSettings, setShowSettings] = useState(false)
  const listRef = useRef(null)

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
  }, [va.messages.length])

  const statusText = va.status === 'thinking'
    ? (va.busy === 'transcribing' ? 'Transcribing with Wispr Flow...' : 'Finding the best matches...')
    : STATUS_TEXT[va.status]

  const submit = (e) => {
    e.preventDefault()
    if (!text.trim()) return
    va.ask(text)
    setText('')
  }

  const motionProps = isDesktop
    ? { initial: { x: 420, opacity: 0 }, animate: { x: 0, opacity: 1 }, exit: { x: 420, opacity: 0 } }
    : { initial: { y: '100%' }, animate: { y: 0 }, exit: { y: '100%' } }

  return (
    <AnimatePresence>
      {va.open && (
        <motion.aside
          key="assistant"
          {...motionProps}
          transition={{ type: 'spring', damping: 32, stiffness: 280 }}
          className="fixed inset-x-0 bottom-0 z-50 flex h-[80vh] flex-col overflow-hidden rounded-t-3xl border-t border-white/10 bg-slate-950 text-slate-100 shadow-2xl
            lg:inset-x-auto lg:right-0 lg:top-16 lg:h-auto lg:w-[400px] lg:rounded-none lg:border-l lg:border-t-0"
          aria-label="Voice assistant"
        >
          <div className="pointer-events-none absolute -top-28 left-1/2 h-72 w-72 -translate-x-1/2 rounded-full bg-violet-600/30 blur-3xl" />

          <header className="relative flex items-center justify-between border-b border-white/10 px-4 py-3">
            <div className="flex items-center gap-2">
              <AudioLines className="h-5 w-5 text-violet-300" />
              <div>
                <h2 className="text-sm font-bold">Voice job assistant</h2>
                <p className="max-w-[245px] truncate text-[11px] text-slate-400" title={`Listening with ${va.engine === 'wispr' ? 'Wispr Flow' : 'browser'}; speaking with ${va.tts.voice?.name || 'recommended voice'}`}>
                  Listening with {va.engine === 'wispr' ? 'Wispr Flow' : 'browser'} · Speaking with {va.tts.voice?.name || 'recommended voice'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setShowSettings((s) => !s)}
                className={cn('rounded-lg p-2 transition hover:bg-white/10', showSettings && 'bg-white/10 text-violet-200')}
                aria-label="Voice settings"
                aria-expanded={showSettings}
              >
                <Settings2 className="h-4 w-4" />
              </button>
              <button type="button" onClick={va.close} className="rounded-lg p-2 transition hover:bg-white/10" aria-label="Close assistant">
                <X className="h-4 w-4" />
              </button>
            </div>
          </header>

          <AnimatePresence>{showSettings && <Settings va={va} />}</AnimatePresence>

          <div className="relative flex flex-col items-center px-4 pb-2 pt-3">
            <button
              type="button"
              onClick={va.toggle}
              className="relative rounded-full focus:outline-none focus-visible:ring-4 focus-visible:ring-violet-500/40"
              aria-label={va.status === 'listening' ? 'Finish speaking' : 'Start speaking'}
            >
              <VoiceOrb status={va.status} levelRef={va.levelRef} pulseRef={va.pulseRef} size={isDesktop ? 190 : 150} />
              <AnimatePresence>
                {va.status === 'idle' && (
                  <motion.span
                    initial={{ opacity: 0, scale: 0.6 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.6 }}
                    className="pointer-events-none absolute inset-0 grid place-items-center"
                  >
                    <Mic className="h-8 w-8 text-white drop-shadow-lg" />
                  </motion.span>
                )}
              </AnimatePresence>
            </button>
            <p className="mt-1 text-xs font-semibold uppercase tracking-wider text-violet-200/80" aria-live="polite">{statusText}</p>
            <div className="mt-2 min-h-[2.75rem] w-full text-center">
              <AnimatePresence mode="wait">
                {va.interim ? (
                  <motion.p key="interim" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="text-base font-medium text-white">
                    "{va.interim}"
                  </motion.p>
                ) : va.error ? (
                  <motion.p key="error" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-start justify-center gap-1.5 text-sm text-rose-300">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {va.error}
                  </motion.p>
                ) : va.hint ? (
                  <motion.p key="hint" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-sm text-amber-200">{va.hint}</motion.p>
                ) : va.status === 'listening' && va.engine === 'wispr' ? (
                  <motion.p key="rec" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-sm text-slate-400">
                    Recording... I stop automatically when you pause.
                  </motion.p>
                ) : null}
              </AnimatePresence>
            </div>
          </div>

          <div ref={listRef} className="scroll-thin relative flex-1 space-y-3 overflow-y-auto px-4 py-3">
            {va.messages.length === 0 && (
              <div className="rounded-2xl border border-dashed border-white/10 p-4 text-sm text-slate-400">
                <p className="font-semibold text-slate-200">Try saying</p>
                <ul className="mt-2 space-y-1">
                  <li>"Show me data analyst jobs in Hyderabad with 2 years experience"</li>
                  <li>"Remote Python jobs paying above 10 lakhs"</li>
                  <li>then "open the first job", "what are the requirements?", "apply"</li>
                </ul>
              </div>
            )}
            {va.messages.map((m) => <Message key={m.id} m={m} />)}
          </div>

          <div className="relative border-t border-white/10 p-3">
            <div className="mb-2 flex flex-wrap gap-1.5">
              {va.suggestions.slice(0, 4).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => va.ask(s)}
                  className="shrink-0 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-slate-200 transition hover:border-violet-400/50 hover:bg-violet-500/15"
                >
                  {s}
                </button>
              ))}
            </div>
            <form onSubmit={submit} className="flex items-center gap-2">
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Or type: remote React jobs in Pune..."
                className="flex-1 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white outline-none placeholder:text-slate-500 focus:border-violet-400/60"
                aria-label="Type a message to the assistant"
              />
              <button
                type="submit"
                disabled={!text.trim() || va.status === 'thinking'}
                className="grid h-10 w-10 place-items-center rounded-xl bg-violet-600 text-white transition hover:bg-violet-500 disabled:opacity-40"
                aria-label="Send"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  )
}
