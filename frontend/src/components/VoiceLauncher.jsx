import { AnimatePresence, motion } from 'framer-motion'
import { Mic } from 'lucide-react'
import VoiceOrb from './VoiceOrb'

const LABEL = {
  idle: 'Tap and say a job filter',
  listening: 'Listening... tap when done',
  thinking: 'Working on it...',
  speaking: 'Speaking... tap to interrupt',
}

/** Big orb in the hero filter area. */
export default function VoiceLauncher({ va, size = 230 }) {
  return (
    <div className="flex flex-col items-center">
      <motion.button
        type="button"
        whileHover={{ scale: 1.04 }}
        whileTap={{ scale: 0.96 }}
        onClick={va.toggle}
        className="relative rounded-full focus:outline-none focus-visible:ring-4 focus-visible:ring-violet-400/50"
        aria-label="Search jobs by voice"
      >
        <VoiceOrb status={va.status} levelRef={va.levelRef} pulseRef={va.pulseRef} size={size} />
        <AnimatePresence>
          {va.status === 'idle' && (
            <motion.span
              initial={{ opacity: 0, scale: 0.5 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.5 }}
              className="pointer-events-none absolute inset-0 grid place-items-center"
            >
              <span className="grid h-16 w-16 place-items-center rounded-full bg-white/15 backdrop-blur-sm">
                <Mic className="h-8 w-8 text-white drop-shadow-lg" />
              </span>
            </motion.span>
          )}
        </AnimatePresence>
      </motion.button>
      <motion.div
        key={va.status}
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        className="mt-1 rounded-full border border-white/15 bg-white/10 px-4 py-1.5 text-sm font-semibold text-white backdrop-blur"
      >
        {LABEL[va.status]}
      </motion.div>
      <p className="mt-2 text-xs text-slate-400">
        Speech recognition: {va.engine === 'wispr' ? 'Wispr Flow' : 'browser (Chrome / Edge)'}
      </p>
    </div>
  )
}

/** Small floating orb shown while the assistant panel is closed. */
export function FloatingMic({ va }) {
  return (
    <motion.button
      type="button"
      initial={{ scale: 0, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      exit={{ scale: 0, opacity: 0 }}
      whileHover={{ scale: 1.08 }}
      whileTap={{ scale: 0.94 }}
      onClick={va.listen}
      className="fixed bottom-5 right-5 z-40 grid h-[76px] w-[76px] place-items-center rounded-full bg-slate-950 shadow-2xl shadow-violet-700/40 ring-1 ring-white/10"
      aria-label="Open voice assistant"
      title="Ask by voice (Alt + V)"
    >
      <VoiceOrb status={va.status} levelRef={va.levelRef} pulseRef={va.pulseRef} size={76} />
      <Mic className="pointer-events-none absolute h-6 w-6 text-white drop-shadow" />
    </motion.button>
  )
}
