import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { clock } from '../lib/wingo.js'
import { SIZE, lines, numColor } from '../lib/wingo.js'

export function Chip({ n, size = 56, className = '', style, ...rest }) {
  return (
    <span className={`chip ${className}`} style={{ '--chip': numColor(n), ...(size ? { width: size, height: size, fontSize: size * 0.46 } : {}), ...style }} {...rest}>
      {n}
    </span>
  )
}

/**
 * A Wingo grid. cells: 36 numbers (0 = empty). start: the shared starting grid (shown as fixed).
 * Empty boxes all look the same: there are no hints about where a number fits.
 * scored: { rows, cols } already scored (gold). mine: the box that just got a number. bad: a box to shake.
 * pick: boxes that can be chosen right now (Empty Cell). finger: a box to point at (tutorial).
 */
export function Grid({ cells, start, scored, mine = -1, bad = -1, finger = -1, pick, onCell, small, glow, testid = 'grid' }) {
  const done = scored ? null : lines(cells)
  return (
    <div className={`wgrid ${small ? 'small' : ''} ${pick ? 'picking' : ''}`} data-testid={testid} role="grid" aria-label="Your grid" style={{ '--size': SIZE }}>
      {cells.map((v, i) => {
        const r = Math.floor(i / SIZE)
        const c = i % SIZE
        const inLine = scored ? scored.rows.includes(r) || scored.cols.includes(c) : done.rows[r] || done.cols[c]
        const cls = [
          'cell',
          v ? 'filled' : 'empty',
          start?.[i] ? 'fixed' : v ? 'own' : '',
          i === mine ? 'mine' : '',
          inLine ? 'line' : '',
          i === bad ? 'bad shake' : '',
          pick?.includes(i) ? 'pick' : '',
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
            disabled={!onCell}
            aria-label={v ? `Box ${i + 1}: ${v}${start?.[i] ? ' (fixed)' : ''}` : `Box ${i + 1}: empty`}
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

// Picks the most natural English voice this device has: Edge's "Natural" voices, Apple's Premium/Enhanced
// voices and Google's voices sound far better than the default robot. Novelty voices are skipped.
const NOVELTY = /albert|bad news|bahh|bells|boing|bubbles|cellos|deranged|fred|good news|hysterical|jester|junior|kathy|organ|ralph|superstar|trinoids|whisper|wobble|zarvox|compact|eloquence|grandma|grandpa|reed|rocko|sandy|shelley|flo/i
function voiceScore(v) {
  const n = v.name
  let s = 0
  if (NOVELTY.test(n)) return -1000
  if (/natural|neural/i.test(n)) s += 100
  if (/premium/i.test(n)) s += 90
  if (/enhanced/i.test(n)) s += 70
  if (/google/i.test(n)) s += 60
  if (/samantha|ava|allison|serena|daniel|karen|moira|tessa|zoe|evan|nathan|aaron|rishi|veena|neerja|prabhat/i.test(n)) s += 35
  if (/en[-_]IN/i.test(v.lang)) s += 20
  else if (/en[-_](GB|US|AU)/i.test(v.lang)) s += 10
  if (!v.localService) s += 5
  return s
}
let best = null
function bestVoice() {
  if (best) return best
  const vs = speechSynthesis.getVoices().filter((v) => /^en/i.test(v.lang))
  if (!vs.length) return null
  best = vs.sort((a, b) => voiceScore(b) - voiceScore(a))[0]
  return best
}
try { speechSynthesis.addEventListener?.('voiceschanged', () => { best = null }) } catch { /* no speech */ }

/** Reads a number (or any text) aloud in the most natural voice this device has (works after one tap on the page). */
export function speak(n, { rate = 0.95 } = {}) {
  try {
    if (!('speechSynthesis' in window)) return
    speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(typeof n === 'number' ? `Number ${n}.` : String(n))
    const voice = bestVoice()
    if (voice) { u.voice = voice; u.lang = voice.lang }
    u.rate = rate
    u.pitch = 1.02
    speechSynthesis.speak(u)
  } catch { /* no voice */ }
}

let audio
/** A short ding. kind: 'call' | 'win' | 'bad' */
export function ding(kind = 'call') {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)()
    const notes = kind === 'win' ? [523, 659, 784, 1047] : kind === 'bad' ? [330, 247] : kind === 'tick' ? [1400] : kind === 'zap' ? [440, 880, 1320, 1760] : [880]
    notes.forEach((f, i) => {
      const o = audio.createOscillator()
      const g = audio.createGain()
      o.frequency.value = f
      const t = audio.currentTime + i * (kind === 'zap' ? 0.07 : 0.12)
      const len = kind === 'tick' ? 0.06 : 0.25
      o.type = kind === 'tick' ? 'square' : kind === 'zap' ? 'sawtooth' : 'sine'
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(kind === 'tick' ? 0.12 : 0.25, t + 0.01)
      g.gain.exponentialRampToValueAtTime(0.0001, t + len)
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

/** Loading screen. If it takes long (or the connection is down), it says so and offers Try again / Reload. */
export function Spinner({ label = 'Loading…', offline, error, onRetry }) {
  const [slow, setSlow] = useState(false)
  useEffect(() => { const t = setTimeout(() => setSlow(true), 6000); return () => clearTimeout(t) }, [])
  const stuck = slow || offline
  return (
    <div className="page center col" style={{ paddingTop: '28vh', alignItems: 'center' }} data-testid="spinner">
      <div className="muted">{stuck ? 'Can’t reach the game right now. Retrying on its own…' : label}</div>
      {stuck && error && <div className="tiny muted">{error}</div>}
      {stuck && (
        <div className="row" style={{ justifyContent: 'center' }}>
          {onRetry && <button className="btn sm" onClick={onRetry} data-testid="retry">Try again</button>}
          <button className="btn sm ghost" onClick={() => location.reload()}>Reload page</button>
        </div>
      )}
    </div>
  )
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

export function TimerBar({ left, per, paused, lightning }) {
  const pct = per ? Math.max(0, Math.min(100, (left / per) * 100)) : 0
  const urgent = left < 4000 && !paused
  return (
    <div className={`timerbar ${urgent ? 'urgent' : ''} ${lightning ? 'zap' : ''}`} aria-label={`${Math.ceil(left / 1000)} seconds left`}>
      <div style={{ width: `${pct}%` }} />
    </div>
  )
}

/** Ticks in the last 3 seconds of each lightning number, plus a zap when the lightning round starts. */
export function useLightningSounds(ck, on = true) {
  const sec = ck.over || ck.paused ? 0 : Math.ceil(ck.left / 1000)
  useChange(sec, (x) => { if (on && ck.lightning && x > 0 && x <= 3) ding('tick') })
  useChange(ck.lightning, (z) => { if (on && z && !ck.over) ding('zap') })
}

/**
 * The room's live pop-up ("Priya used Double Trouble and earned 260 points!"). The server picks at most one
 * every ~17 s; this shows it for about 3.5 s, once.
 */
export function useFeatured(room, showMs = 3600) {
  const seen = useRef(new Set())
  const [item, setItem] = useState(null)
  const f = room?.feat
  useEffect(() => {
    if (!f?.text) return
    const key = `${f.at}:${f.text}`
    if (seen.current.has(key)) return
    seen.current.add(key)
    const age = serverNow() - f.at
    if (age > showMs) return
    setItem({ key, text: f.text })
    const t = setTimeout(() => setItem((x) => (x?.key === key ? null : x)), showMs - Math.max(0, age))
    return () => clearTimeout(t)
  }, [f?.at, f?.text]) // eslint-disable-line react-hooks/exhaustive-deps
  return item
}

/** Counts a number up smoothly to its new value. */
export function useCountUp(value, ms = 700) {
  const [shown, setShown] = useState(value || 0)
  const from = useRef(value || 0)
  useEffect(() => {
    const start = performance.now()
    const a = from.current
    const b = value || 0
    if (a === b) return
    let raf
    const step = (t) => {
      const k = Math.min(1, (t - start) / ms)
      const v = Math.round(a + (b - a) * (1 - (1 - k) ** 3))
      setShown(v)
      from.current = v
      if (k < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [value, ms])
  return shown
}

/** The current leader, for "takes the lead" pop-ups (null when nobody has points). */
export const leaderOf = (room) => {
  const top = room?.table?.filter((r) => r.place === 1 && r.points > 0) || []
  return top.length === 1 ? top[0] : null
}

/** Reveals the podium 3rd, then 2nd, then 1st. Returns how many places are showing (0–3). */
export function useReveal(on, stepMs = 1400) {
  const [k, setK] = useState(0)
  useEffect(() => {
    if (!on) { setK(0); return }
    setK(0)
    const ts = [1, 2, 3].map((i) => setTimeout(() => setK(i), i * stepMs))
    return () => ts.forEach(clearTimeout)
  }, [on, stepMs])
  return k
}

export function Podium({ rows, shown, unit = 'pts' }) {
  const by = Object.fromEntries((rows || []).filter((r) => r.place && r.place <= 3).map((r) => [r.place, r]))
  const order = [2, 1, 3]
  return (
    <div className="podium" data-testid="podium">
      {order.map((pl) => {
        const r = by[pl]
        const visible = shown >= 4 - pl
        return (
          <div key={pl} className={`step p${pl} ${visible ? 'in' : ''}`} data-testid={`podium-${pl}`}>
            <div className="who">{visible && r ? <><strong>{r.name}</strong><span className="small">{r.points} {unit}</span></> : <span className="muted">?</span>}</div>
            <div className="block">{pl === 1 ? '🥇' : pl === 2 ? '🥈' : '🥉'}<span>{pl === 1 ? '1st' : pl === 2 ? '2nd' : '3rd'}</span></div>
          </div>
        )
      })}
    </div>
  )
}
