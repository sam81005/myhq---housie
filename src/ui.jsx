import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ballColor, speakText } from '../lib/game.js'

export function Ball({ n, size = 48, className = '', style }) {
  return (
    <span className={`ball ${className}`} style={{ '--ball': ballColor(n), width: size, height: size, fontSize: size * 0.45, ...style }}>
      {n}
    </span>
  )
}

/** A Housie ticket on paper: 3 rows × 9 columns. Called numbers glow; marked ones get a dauber stamp. */
export function Ticket({ ticket, called, marks, onTap, targets, small }) {
  return (
    <div className={`ticket ${small ? 'small' : ''}`} role="grid" aria-label="Ticket" data-testid="ticket">
      <div className="grid">
        {ticket.map((n, i) =>
          n === 0 ? <span key={i} className="blank" aria-hidden /> : (
            <button
              key={i}
              type="button"
              data-num={n}
              className={`num ${called.has(n) && !marks?.has(n) ? 'called' : ''} ${targets?.has(n) && !called.has(n) ? 'target' : ''}`}
              aria-pressed={!!marks?.has(n)}
              onClick={() => onTap?.(n)}
              disabled={!onTap}
            >
              {marks?.has(n) && <i className="stamp" style={{ background: ballColor(n) }} aria-hidden />}
              <span>{n}</span>
            </button>
          ),
        )}
      </div>
    </div>
  )
}

export function Board({ calls, testid, fill }) {
  const called = useMemo(() => new Set(calls), [calls])
  const last = calls[calls.length - 1]
  return (
    <div className={`board ${fill ? 'fill' : ''}`} data-testid={testid}>
      {Array.from({ length: 90 }, (_, i) => i + 1).map((n) => (
        <span key={n} className={called.has(n) ? (n === last ? 'last' : 'on') : ''}>{n}</span>
      ))}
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

/** Reads numbers aloud with the browser's voice (works after one tap on the page). */
export function speak(n) {
  try {
    if (!('speechSynthesis' in window)) return
    speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(speakText(n))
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
      <span className="display" style={{ fontWeight: 700 }}>Housie</span>
    </div>
  )
}

export function Spinner({ label = 'Loading…' }) {
  return <div className="page center muted" style={{ paddingTop: '30vh' }}>{label}</div>
}
