const assert = require('node:assert/strict')
const { describe, it } = require('node:test')
const { getReadableResumeError, shareResumePdf } = require('../src/resumeSharing')

describe('resume PDF handoff', () => {
  it('replaces missing and undefined native error messages with a useful fallback', () => {
    const fallback = 'Could not open the generated PDF.'
    assert.equal(getReadableResumeError(new Error('undefined'), fallback), fallback)
    assert.equal(getReadableResumeError({ message: undefined }, fallback), fallback)
    assert.equal(getReadableResumeError('Share cancelled', fallback), 'Share cancelled')
  })

  it('reports a local share failure without throwing away the generated PDF flow', async () => {
    const blob = { size: 12, arrayBuffer: async () => new ArrayBuffer(12) }
    const warning = await shareResumePdf(blob, 'resume.pdf', async () => {
      throw new Error('undefined')
    })
    assert.equal(warning, 'The PDF was generated, but this device could not open or share it.')
  })

  it('returns no warning when the PDF is shared successfully', async () => {
    const blob = { size: 12, arrayBuffer: async () => new ArrayBuffer(12) }
    const warning = await shareResumePdf(blob, 'resume.pdf', async () => {})
    assert.equal(warning, null)
  })
})
