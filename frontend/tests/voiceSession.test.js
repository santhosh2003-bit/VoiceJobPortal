import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createVoiceTurnGate, VOICE_STATE } from '../src/lib/voiceSession.js'

describe('voice turn state', () => {
  it('exposes the complete canonical state set', () => {
    assert.deepEqual(Object.values(VOICE_STATE), [
      'IDLE', 'LISTENING', 'PROCESSING', 'SPEAKING', 'INTERRUPTED', 'ERROR',
    ])
  })

  it('accepts only the latest turn and invalidates work when stopped', () => {
    const turns = createVoiceTurnGate()
    const first = turns.begin()
    const second = turns.begin()
    assert.equal(turns.isCurrent(first), false)
    assert.equal(turns.isCurrent(second), true)
    turns.invalidate()
    assert.equal(turns.isCurrent(second), false)
  })
})
