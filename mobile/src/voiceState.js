const VOICE_STATE = Object.freeze({
  IDLE: 'IDLE',
  LISTENING: 'LISTENING',
  PROCESSING: 'PROCESSING',
  SPEAKING: 'SPEAKING',
  INTERRUPTED: 'INTERRUPTED',
  ERROR: 'ERROR',
})

function createVoiceTurnGate() {
  let latestTurn = 0
  return {
    begin() {
      latestTurn += 1
      return latestTurn
    },
    isCurrent(turn) {
      return turn === latestTurn
    },
    invalidate() {
      latestTurn += 1
    },
  }
}

function createVoiceCommandDeduper(windowMs = 1500) {
  let lastText = ''
  let lastAt = 0
  return {
    accept(text, now = Date.now()) {
      const normalized = String(text || '').toLowerCase().replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim()
      if (!normalized) return false
      if (normalized === lastText && now - lastAt >= 0 && now - lastAt <= windowMs) return false
      lastText = normalized
      lastAt = now
      return true
    },
    reset() {
      lastText = ''
      lastAt = 0
    },
  }
}

module.exports = { VOICE_STATE, createVoiceCommandDeduper, createVoiceTurnGate }
