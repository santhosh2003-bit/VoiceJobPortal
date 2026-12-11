export const VOICE_STATE = Object.freeze({
  IDLE: 'IDLE',
  LISTENING: 'LISTENING',
  PROCESSING: 'PROCESSING',
  SPEAKING: 'SPEAKING',
  INTERRUPTED: 'INTERRUPTED',
  ERROR: 'ERROR',
})

export function createVoiceTurnGate() {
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
