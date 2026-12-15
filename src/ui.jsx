import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { clock } from '../lib/wingo.js'
import { canPlace, lines, numColor } from '../lib/wingo.js'

export function Chip({ n, size = 56, className = '', style, ...rest }) {
  return (
    <span className={`chip ${className}`} style={{ '--chip': numColor(n), ...(size ? { width: size, height: size, fontSize: size * 0.46 } : {}), ...style }} {...rest}>
      {n}
    </span>
  )
}

/**
 * A Wingo grid. cells: 25 numbers (0 = empty). start: the shared starting grid (shown as fixed).
 * hand: the number being placed, so boxes where it can go light up. mine: the box holding the
 * current number (it can still move). bad: a box to shake red. finger: a box to point at (tutorial).
 */
export function Grid({ cells, start, hand, mine = -1, bad = -1, finger = -1, onCell, onCellDown, small, glow, testid = 'grid' }) {
  const done = lines(cells)
  const ok = hand ? cells.map((_, i) => canPlace(cells, i, hand)) : []
  return (
    <div className={`wgrid ${small ? 'small' : ''}`} data-testid={testid} role="grid" aria-label="Your grid">
      {cells.map((v, i) => {
        const r = Math.floor(i / 5)
        const c = i % 5
        const inLine = done.rows[r] || done.cols[c]
        const cls = [
          'cell',
          v ? 'filled' : 'empty',
          start?.[i] ? 'fixed' : '',
          i === mine ? 'mine' : '',
          hand && !v ? (ok[i] ? 'can' : 'cannot') : '',
          inLine ? 'line' : '',
          i === bad ? 'bad shake' : '',
          glow?.includes(i) ? 'glow' : '',
        ].join(' ')
        return (
          <button
            key={i}
            type="button"
            className={cls}
            data-cell={i}
            data-testid={`cell-${i}`}
            onClick={onCell ? () => onCell(i) : undefined}
            onPointerDown={onCellDown ? (e) => onCellDown(e, i) : undefined}
            disabled={!onCell && !onCellDown}
            aria-label={v ? `Box ${i + 1}: ${v}` : `Box ${i + 1}: empty`}
            style={v ? { '--chip': numColor(v) } : undefined}
          >
            {v ? <span>{v}</span> : null}
            {i === finger && <i className="finger" aria-hidden>👆</i>}
          </button>
        )
      })}
    </div>
  )
}

/** The numbers dealt so far, newest last. */
export function Dealt({ calls, max = 40 }) {
  const shown = calls.slice(-max)
  return (
    <div className="dealt" data-testid="dealt">
      {shown.map((n, i) => <Chip key={`${n}-${i}`} n={n} size={30} className={i === shown.length - 1 ? 'last' : ''} />)}
    </div>
  )
}

export function Modal({ children, onClose, wide, testid }) {
  useEffect(() => {
    if (!onClose) return
    const k = (e) => e.key === 'Escape' && onClose()
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" data-testid={testid}>{children}</div>
    </div>
  )
}

/** Yes / no pop-up. */
export function Confirm({ icon, title, children, yes = 'Yes', no = 'Cancel', danger, onYes, onNo, busy }) {
  return (
    <Modal onClose={onNo} testid="confirm">
      {icon && <div className="icon">{icon}</div>}
      <h2>{title}</h2>
      {children && <div className="muted center">{children}</div>}
      <div className="actions">
        <button className="btn ghost" onClick={onNo} disabled={busy}>{no}</button>
        <button className={`btn ${danger ? 'bad' : 'primary'}`} onClick={onYes} disabled={busy} data-testid="confirm-yes">{busy ? 'Working…' : yes}</button>
      </div>
    </Modal>
  )
}

/** Toast pop-ups at the top of the screen. */
export function useToasts() {
  const [items, setItems] = useState([])
  const push = useCallback((text, kind = '', icon = '', ms = 3800) => {
    const id = Math.random().toString(36).slice(2)
    setItems((a) => [...a.slice(-3), { id, text, kind, icon }])
    setTimeout(() => setItems((a) => a.filter((t) => t.id !== id)), ms)
  }, [])
  const view = (
    <div className="toasts" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`} role="status" data-testid="toast">
          {t.icon && <span className="t-icon">{t.icon}</span>}
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  )
  return [push, view]
}

const COLORS = ['#ffc629', '#ff5a7a', '#7c6cff', '#1fd1c1', '#3ba9ff', '#84dc4a', '#ff4fd8']
export function Confetti({ count = 80 }) {
  const bits = useMemo(() => Array.from({ length: count }, (_, i) => ({
    left: Math.random() * 100,
    delay: Math.random() * 1.2,
    dur: 2.4 + Math.random() * 2.2,
    color: COLORS[i % COLORS.length],
    rot: Math.random() * 360,
  })), [count])
  return (
    <div className="confetti" aria-hidden>
      {bits.map((b, i) => <i key={i} style={{ left: `${b.left}%`, background: b.color, animationDuration: `${b.dur}s`, animationDelay: `${b.delay}s`, transform: `rotate(${b.rot}deg)` }} />)}
    </div>
  )
}

export function CopyLink({ label, url, testid }) {
  const [done, setDone] = useState(false)
  return (
    <div className="col" style={{ gap: 4 }}>
      <span className="tiny muted" style={{ fontWeight: 700 }}>{label}</span>
      <div className="linkbox">
        <code data-testid={testid}>{url}</code>
        <button className="btn sm" onClick={async () => { try { await navigator.clipboard.writeText(url) } catch { /* old browser */ } setDone(true); setTimeout(() => setDone(false), 1500) }}>{done ? 'Copied ✓' : 'Copy'}</button>
        <a className="btn sm ghost" href={url} target="_blank" rel="noreferrer">Open</a>
      </div>
    </div>
  )
}

export function CopyButton({ label, url, testid }) {
  const [done, setDone] = useState(false)
  return (
    <button className="btn sm" data-testid={testid} title={url} onClick={async () => { try { await navigator.clipboard.writeText(url) } catch { /* old browser */ } setDone(true); setTimeout(() => setDone(false), 1500) }}>
      {done ? 'Copied ✓' : `🔗 ${label}`}
    </button>
  )
}

/** Reads a number (or any text) aloud with the browser's voice (works after one tap on the page). */
export function speak(n) {
  try {
    if (!('speechSynthesis' in window)) return
    speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(typeof n === 'number' ? `Number ${n}` : String(n))
    const voice = speechSynthesis.getVoices().find((v) => /en[-_]IN/i.test(v.lang)) || speechSynthesis.getVoices().find((v) => /^en/i.test(v.lang))
    if (voice) u.voice = voice
    u.rate = 0.92
    speechSynthesis.speak(u)
  } catch { /* no voice */ }
}

let audio
/** A short ding. kind: 'call' | 'win' | 'bad' */
export function ding(kind = 'call') {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)()
    const notes = kind === 'win' ? [523, 659, 784, 1047] : kind === 'bad' ? [330, 247] : [880]
    notes.forEach((f, i) => {
      const o = audio.createOscillator()
      const g = audio.createGain()
      o.frequency.value = f
      o.type = 'sine'
      const t = audio.currentTime + i * 0.12
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25)
      o.connect(g).connect(audio.destination)
      o.start(t)
      o.stop(t + 0.3)
    })
  } catch { /* no audio */ }
}

export function buzz(ms = 60) { try { navigator.vibrate?.(ms) } catch { /* no vibration */ } }

/** Runs fn when value changes (not on first render). */
export function useChange(value, fn) {
  const prev = useRef(value)
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; prev.current = value; return }
    if (prev.current !== value) { const old = prev.current; prev.current = value; fn(value, old) }
  }) // eslint-disable-line react-hooks/exhaustive-deps
}

export function Logo() {
  return (
    <div className="brandbar">
      <img src="/logo.svg" alt="myHQ" onError={(e) => { e.currentTarget.style.display = 'none' }} />
      <span className="display" style={{ fontWeight: 700 }}>Wingo</span>
    </div>
  )
}

export function Spinner({ label = 'Loading…' }) {
  return <div className="page center muted" style={{ paddingTop: '30vh' }}>{label}</div>
}

// ---------- shared timer ----------
// Server time minus this phone's time. Answers can be up to a second old (shared through the CDN),
// which only ever makes the gap look smaller, so we keep the largest gap seen recently.
let skews = []
export function noteServerTime(now) {
  if (!now) return
  skews = [...skews.slice(-14), now - Date.now()]
}
export const serverNow = () => Date.now() + (skews.length ? Math.max(...skews) : 0)

/** Re-renders every `ms` and returns the shared clock for the room. */
export function useClock(room, ms = 200) {
  const [, setT] = useState(0)
  useEffect(() => { const t = setInterval(() => setT((x) => x + 1), ms); return () => clearInterval(t) }, [ms])
  useEffect(() => { noteServerTime(room?.now) }, [room?.now])
  return clock(room?.timing, serverNow())
}

export function TimerBar({ left, per, paused }) {
  const pct = per ? Math.max(0, Math.min(100, (left / per) * 100)) : 0
  const urgent = left < 4000 && !paused
  return (
    <div className={`timerbar ${urgent ? 'urgent' : ''}`} aria-label={`${Math.ceil(left / 1000)} seconds left`}>
      <div style={{ width: `${pct}%` }} />
    </div>
  )
}
