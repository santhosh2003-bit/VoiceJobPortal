/**
 * Microphone recorder for Wispr Flow.
 *
 * Wispr Flow expects base64 16 kHz mono 16-bit PCM WAV, but browsers record
 * webm by default. So we tap raw samples with an AudioWorklet, detect when the
 * user stops talking, then downsample and encode the WAV ourselves.
 */

const WORKLET_SOURCE = `
class PcmTap extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0]
    if (channel) this.port.postMessage(channel.slice(0))
    return true
  }
}
registerProcessor('pcm-tap', PcmTap)
`

export function downsample(input, inRate, outRate = 16000) {
  if (inRate === outRate) return input
  const ratio = inRate / outRate
  const out = new Float32Array(Math.floor(input.length / ratio))
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio)
    const end = Math.min(input.length, Math.floor((i + 1) * ratio))
    let sum = 0
    for (let j = start; j < end; j++) sum += input[j]
    out[i] = end > start ? sum / (end - start) : input[start] || 0
  }
  return out
}

export function encodeWav(samples, sampleRate = 16000) {
  const buffer = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buffer)
  const text = (offset, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i))
  }
  text(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM chunk size
  view.setUint16(20, 1, true) // PCM format
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true) // byte rate
  view.setUint16(32, 2, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  text(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  let offset = 44
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return buffer
}

export function toBase64(buffer) {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

/**
 * Starts recording. Resolves to { stop(), cancel() } once the microphone is live.
 * onAutoStop(reason) fires when the user goes quiet ('silence'), never speaks
 * ('no-speech') or talks too long ('max'); the caller then calls stop().
 */
export async function startRecording({
  levelRef, onSpeechStart, onAutoStop, silenceMs = 1300, noSpeechMs = 7000, maxMs = 20000,
} = {}) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  })
  const AudioCtx = window.AudioContext || window.webkitAudioContext
  const ctx = new AudioCtx()
  if (ctx.state === 'suspended') await ctx.resume()
  const source = ctx.createMediaStreamSource(stream)
  const mute = ctx.createGain()
  mute.gain.value = 0

  const chunks = []
  let length = 0
  const startedAt = performance.now()
  let speechAt = 0
  let lastVoiceAt = 0
  let noiseFloor = 0.008
  let finished = false

  const onChunk = (data) => {
    if (finished) return
    chunks.push(data)
    length += data.length
    let sum = 0
    for (let i = 0; i < data.length; i++) sum += data[i] * data[i]
    const rms = Math.sqrt(sum / data.length)
    if (levelRef) levelRef.current += (Math.min(1, rms * 5) - levelRef.current) * 0.35

    const now = performance.now()
    if (!speechAt && now - startedAt < 400) noiseFloor = Math.max(0.004, noiseFloor * 0.9 + rms * 0.1)
    if (rms > Math.max(0.02, noiseFloor * 3)) {
      lastVoiceAt = now
      if (!speechAt) {
        speechAt = now
        onSpeechStart?.()
      }
    }
    let reason = null
    if (speechAt && now - lastVoiceAt > silenceMs) reason = 'silence'
    else if (!speechAt && now - startedAt > noSpeechMs) reason = 'no-speech'
    else if (now - startedAt > maxMs) reason = 'max'
    if (reason) {
      finished = true
      onAutoStop?.(reason)
    }
  }

  let node
  if (ctx.audioWorklet && window.AudioWorkletNode) {
    const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'application/javascript' }))
    try {
      await ctx.audioWorklet.addModule(url)
    } finally {
      URL.revokeObjectURL(url)
    }
    node = new AudioWorkletNode(ctx, 'pcm-tap')
    node.port.onmessage = (e) => onChunk(e.data)
  } else {
    node = ctx.createScriptProcessor(4096, 1, 1)
    node.onaudioprocess = (e) => onChunk(new Float32Array(e.inputBuffer.getChannelData(0)))
  }
  source.connect(node)
  node.connect(mute)
  mute.connect(ctx.destination) // keeps the graph running without echoing the mic

  const inputRate = ctx.sampleRate
  const cleanup = () => {
    finished = true
    try {
      source.disconnect()
      node.disconnect()
      mute.disconnect()
    } catch {
      /* already disconnected */
    }
    stream.getTracks().forEach((t) => t.stop())
    ctx.close().catch(() => {})
    if (levelRef) levelRef.current = 0
  }

  return {
    stop() {
      cleanup()
      const pcm = new Float32Array(length)
      let offset = 0
      for (const c of chunks) {
        pcm.set(c, offset)
        offset += c.length
      }
      // keep a little audio before the first word, drop the long silence before it
      const lead = speechAt ? Math.max(0, Math.floor(((speechAt - startedAt) / 1000 - 0.35) * inputRate)) : 0
      const samples = downsample(pcm.subarray(lead), inputRate, 16000)
      return {
        wavBase64: toBase64(encodeWav(samples, 16000)),
        durationMs: Math.round((samples.length / 16000) * 1000),
        hadSpeech: Boolean(speechAt),
      }
    },
    cancel: cleanup,
  }
}
