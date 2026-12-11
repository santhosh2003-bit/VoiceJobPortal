import { useEffect, useRef } from 'react'

// three colours per state; the orb blends smoothly between them
const PALETTES = {
  idle: [[99, 102, 241], [168, 85, 247], [56, 189, 248]],
  listening: [[34, 211, 238], [59, 130, 246], [16, 185, 129]],
  thinking: [[245, 158, 11], [236, 72, 153], [139, 92, 246]],
  speaking: [[236, 72, 153], [139, 92, 246], [56, 189, 248]],
}
const rgba = (c, a) => `rgba(${c[0] | 0}, ${c[1] | 0}, ${c[2] | 0}, ${a})`

/**
 * Animated voice orb drawn on a canvas.
 * levelRef: live microphone loudness (0..1) | pulseRef: bumps on every spoken word
 * demo: fakes audio so the orb can be shown without a microphone (login page)
 */
export default function VoiceOrb({ status = 'idle', levelRef, pulseRef, size = 200, demo = false, className = '' }) {
  const canvasRef = useRef(null)
  const statusRef = useRef(status)
  statusRef.current = status

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas.getContext('2d')
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = size * dpr
    canvas.height = size * dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    const colors = PALETTES.idle.map((c) => [...c])
    const cx = size / 2
    const cy = size / 2
    const R = size * 0.27
    let energy = 0.3
    let phase = 0
    let last = performance.now()
    let raf = 0

    const frame = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const t = now / 1000
      const st = statusRef.current
      const target = PALETTES[st] || PALETTES.idle
      const blend = Math.min(1, dt * 4)
      for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) colors[i][k] += (target[i][k] - colors[i][k]) * blend

      let level = levelRef?.current ?? 0
      let pulse = pulseRef?.current ?? 0
      if (pulseRef) pulseRef.current = pulse * Math.pow(0.04, dt)
      if (demo) {
        level = st === 'listening' ? (Math.sin(t * 7) * 0.5 + 0.5) * (Math.sin(t * 2.3) * 0.5 + 0.5) * 0.7 : 0
        pulse = st === 'speaking' ? Math.sin(t * 9) * 0.5 + 0.5 : 0
      }
      // speech synthesis does not expose audio, so add a syllable-like rhythm while speaking
      const syllables = st === 'speaking' ? (Math.sin(t * 10.5) * 0.5 + 0.5) * (Math.sin(t * 3.1) * 0.5 + 0.5) * 0.5 : 0
      const targetEnergy =
        st === 'listening' ? 0.35 + level * 1.4
          : st === 'thinking' ? 0.55
            : st === 'speaking' ? 0.45 + Math.min(1, pulse) * 0.5 + syllables
              : 0.22 + Math.sin(t * 1.6) * 0.06
      energy += (targetEnergy - energy) * Math.min(1, dt * 8)
      phase += dt * (st === 'thinking' ? 2.6 : 1.1) * (reduceMotion ? 0.3 : 1) * (1 + energy * 0.8)

      ctx.clearRect(0, 0, size, size)

      // soft ambient glow
      const glow = ctx.createRadialGradient(cx, cy, R * 0.3, cx, cy, size * 0.5)
      glow.addColorStop(0, rgba(colors[0], 0.35 + energy * 0.25))
      glow.addColorStop(0.6, rgba(colors[1], 0.12))
      glow.addColorStop(1, rgba(colors[1], 0))
      ctx.fillStyle = glow
      ctx.fillRect(0, 0, size, size)

      const active = st === 'listening' || st === 'speaking'
      if (active) {
        // expanding ripples
        for (let i = 0; i < 3; i++) {
          const p = (t * 0.55 + i / 3) % 1
          ctx.beginPath()
          ctx.arc(cx, cy, R * (1.05 + p * 0.75), 0, Math.PI * 2)
          ctx.strokeStyle = rgba(colors[i], (1 - p) * 0.45 * Math.min(1, 0.35 + energy))
          ctx.lineWidth = 1.5
          ctx.stroke()
        }
        // radial equaliser bars
        const bars = 64
        const amp = st === 'listening' ? level : Math.min(1, pulse * 0.7 + syllables)
        ctx.lineCap = 'round'
        ctx.lineWidth = Math.max(1.5, size / 140)
        for (let i = 0; i < bars; i++) {
          const a = (i / bars) * Math.PI * 2
          const wobble = Math.sin(a * 5 + t * 7) * 0.5 + 0.5
          const len = R * (0.05 + amp * 0.34 * (0.35 + 0.65 * wobble))
          const r0 = R * 1.12
          ctx.beginPath()
          ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0)
          ctx.lineTo(cx + Math.cos(a) * (r0 + len), cy + Math.sin(a) * (r0 + len))
          ctx.strokeStyle = rgba(colors[i % 3], 0.75)
          ctx.stroke()
        }
      }

      // three morphing blobs, additively blended
      ctx.globalCompositeOperation = 'lighter'
      for (let b = 0; b < 3; b++) {
        ctx.beginPath()
        const steps = 90
        const ox = Math.cos(phase * 0.7 + b * 2.1) * R * 0.07 * energy
        const oy = Math.sin(phase * 0.9 + b * 1.7) * R * 0.07 * energy
        for (let i = 0; i <= steps; i++) {
          const a = (i / steps) * Math.PI * 2
          const n =
            Math.sin(a * 3 + phase * (1.3 + b * 0.35) + b * 2.1) * 0.5 +
            Math.sin(a * 5 - phase * (0.9 + b * 0.25) + b) * 0.3 +
            Math.sin(a * 2 + phase * 0.6 + b * 4) * 0.2
          const r = R * (0.9 + b * 0.05) * (1 + n * 0.13 * (0.45 + energy))
          const x = cx + ox + Math.cos(a) * r
          const y = cy + oy + Math.sin(a) * r
          if (i) ctx.lineTo(x, y)
          else ctx.moveTo(x, y)
        }
        ctx.closePath()
        const g = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.4, R * 0.05, cx, cy, R * 1.25)
        g.addColorStop(0, rgba(colors[b], 0.95))
        g.addColorStop(1, rgba(colors[(b + 1) % 3], 0.12))
        ctx.fillStyle = g
        ctx.globalAlpha = 0.62
        ctx.fill()
      }
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'source-over'

      // glossy highlight
      const hl = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.38, 0, cx - R * 0.1, cy - R * 0.1, R * 1.05)
      hl.addColorStop(0, 'rgba(255,255,255,0.65)')
      hl.addColorStop(0.3, 'rgba(255,255,255,0.12)')
      hl.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = hl
      ctx.beginPath()
      ctx.arc(cx, cy, R * 0.98, 0, Math.PI * 2)
      ctx.fill()

      // orbiting arcs while the backend is thinking
      if (st === 'thinking') {
        ctx.lineCap = 'round'
        ctx.lineWidth = Math.max(2, size / 70)
        for (let i = 0; i < 3; i++) {
          const s = t * (2.2 + i * 0.6) + i * 2.1
          ctx.beginPath()
          ctx.arc(cx, cy, R * (1.22 + i * 0.09), s, s + 1.2 + Math.sin(t * 2 + i) * 0.4)
          ctx.strokeStyle = rgba(colors[i], 0.85)
          ctx.stroke()
        }
      }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [size, demo, levelRef, pulseRef])

  return <canvas ref={canvasRef} style={{ width: size, height: size }} className={className} aria-hidden="true" />
}
