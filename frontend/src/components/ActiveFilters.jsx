import { AnimatePresence, motion } from 'framer-motion'
import { AudioLines, X } from 'lucide-react'
import { cn, filterChips, isDetected } from '../lib/format'

/** Removable chips for every active filter; the ones the voice assistant just detected glow violet. */
export default function ActiveFilters({ filters, voiceKeys, onRemove, onClear }) {
  const chips = filterChips(filters)
  if (!chips.length) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Active filters</span>
      <AnimatePresence initial={false}>
        {chips.map((chip) => {
          const voice = isDetected(chip, voiceKeys)
          return (
            <motion.button
              layout
              key={chip.id}
              type="button"
              initial={{ opacity: 0, scale: 0.6 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.6 }}
              transition={{ type: 'spring', damping: 18, stiffness: 300 }}
              onClick={() => onRemove(chip)}
              className={cn(
                'chip border transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700',
                voice ? 'border-violet-300 bg-violet-50 text-violet-800 shadow-sm shadow-violet-200' : 'border-slate-200 bg-white text-slate-700',
              )}
              title="Remove filter"
            >
              {voice && <AudioLines className="h-3 w-3 text-violet-500" />}
              <span className="text-slate-400">{chip.label}:</span>
              {chip.value}
              <X className="h-3 w-3 opacity-60" />
            </motion.button>
          )
        })}
      </AnimatePresence>
      <button type="button" onClick={onClear} className="text-xs font-semibold text-indigo-600 hover:underline">
        Clear all
      </button>
    </div>
  )
}
