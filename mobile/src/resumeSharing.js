function getReadableResumeError(error, fallback) {
  const raw = typeof error === 'string' ? error : error?.message
  const message = typeof raw === 'string' ? raw.trim() : ''
  if (!message || /^(undefined|null)$/i.test(message)) return fallback
  return message
}

async function shareResumePdf(blob, filename, share) {
  try {
    if (!blob || typeof blob.arrayBuffer !== 'function' || !blob.size) {
      throw new Error('The downloaded resume PDF is empty or unreadable.')
    }
    await share(blob, filename)
    return null
  } catch (error) {
    return getReadableResumeError(
      error,
      'The PDF was generated, but this device could not open or share it.',
    )
  }
}

module.exports = { getReadableResumeError, shareResumePdf }
