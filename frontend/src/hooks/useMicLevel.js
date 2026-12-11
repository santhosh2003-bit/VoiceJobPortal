import { useCallback, useEffect, useRef } from 'react'

/**
 * Reads the microphone loudness (0..1) into `levelRef` while listening,
 * so the orb can react to the user's voice. Purely visual: if the browser
 * refuses, the orb falls back to its own animation.
 */
export function useMicLevel(levelRef) {
  const state = useRef({ stream: null, ctx: null, raf: 0, wanted: false })

  const stop = useCallback(() => {
    const s = state.current
    s.wanted = false
    cancelAnimationFrame(s.raf)
    s.stream?.getTracks().forEach((t) => t.stop())
    s.stream = null
    s.ctx?.close().catch(() => {})
    s.ctx = null
    levelRef.current = 0
  }, [levelRef])

  const start = useCallback(async () => {
    const s = state.current
    if (s.wanted) return
    s.wanted = true
    if (!navigator.mediaDevices?.getUserMedia) return
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      })
      if (!s.wanted) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext
      const ctx = new AudioCtx()
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 1024
      analyser.smoothingTimeConstant = 0.5
      ctx.createMediaStreamSource(stream).connect(analyser)
      const data = new Uint8Array(analyser.fftSize)
      s.stream = stream
      s.ctx = ctx
      const tick = () => {
        analyser.getByteTimeDomainData(data)
        let sum = 0
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128
          sum += v * v
        }
        const target = Math.min(1, Math.sqrt(sum / data.length) * 5)
        levelRef.current += (target - levelRef.current) * 0.35
        s.raf = requestAnimationFrame(tick)
      }
      tick()
    } catch {
      /* permission denied or no device: keep the synthetic animation */
    }
  }, [levelRef])

  useEffect(() => stop, [stop])
  return { start, stop }
}
