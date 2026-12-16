import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { clock } from '../lib/wingo.js'
import { SIZE, canPlace, lines, numColor } from '../lib/wingo.js'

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
    <div className={`wgrid ${small ? 'small' : ''}`} data-testid={testid} role="grid" aria-label="Your grid" style={{ '--size': SIZE }}>
      {cells.map((v, i) => {
        const r = Math.floor(i / SIZE)
        const c = i % SIZE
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
 * Shout-outs: watches the leaderboard and returns the moves that just finished a row or column,
 * newest first, each { key, name, what, lines }. Nothing is announced for moves made before the page opened.
 */
export function useShoutouts(room, keepMs = 6000) {
  const seen = useRef(null)
  const [items, setItems] = useState([])
  useEffect(() => {
    const table = room?.table
    if (!table) return
    if (!seen.current || seen.current.round !== room.round) {
      seen.current = { round: room.round, at: Object.fromEntries(table.map((r) => [r.id, r.at || 0])) }
      return
    }
    const fresh = table.filter((r) => (r.at || 0) > (seen.current.at[r.id] || 0) && r.gain > 0 && r.what)
    for (const r of table) seen.current.at[r.id] = Math.max(seen.current.at[r.id] || 0, r.at || 0)
    if (!fresh.length) return
    const add = fresh.sort((a, b) => b.at - a.at).map((r) => ({ key: `${r.id}-${r.at}`, name: r.name, what: r.what, lines: r.lines, born: Date.now() }))
    setItems((a) => [...add, ...a].slice(0, 12))
  }, [room?.table, room?.round])
  useEffect(() => {
    const t = setInterval(() => setItems((a) => (a.some((x) => Date.now() - x.born > keepMs) ? a.filter((x) => Date.now() - x.born <= keepMs) : a)), 1000)
    return () => clearInterval(t)
  }, [keepMs])
  return items
}

/** The current leader, for "takes the lead" pop-ups (null when nobody has points). */
export const leaderOf = (room) => {
  const top = room?.table?.filter((r) => r.place === 1 && r.lines > 0) || []
  return top.length === 1 ? top[0] : null
}
