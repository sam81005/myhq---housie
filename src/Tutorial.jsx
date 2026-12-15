import { useEffect, useMemo, useRef, useState } from 'react'
import { PRIZE_INFO, nickname, prizeNumbers, validTicket } from '../lib/game.js'
import { Ball, Confetti, Ticket } from './ui.jsx'

// A sample ticket that follows the real rules (5 per row, columns 1–9, 10–19 … 80–90).
const T = [
  4, 0, 23, 0, 41, 0, 62, 0, 85,
  0, 12, 0, 35, 0, 50, 0, 77, 90,
  7, 19, 28, 0, 0, 56, 69, 0, 0,
]
if (!validTicket(T)) console.warn('tutorial ticket breaks the rules')

/**
 * The "video": a list of scenes, each with a duration. Each scene says what to show; the
 * numbers called so far build up as the video plays.
 */
const SCENES = [
  { ms: 4500, title: 'How to play Housie', say: 'It takes one minute. Here’s a sample game.', show: 'intro' },
  { ms: 6000, title: 'This is your ticket', say: '15 numbers between 1 and 90, in 3 rows of 5. Everyone gets a different ticket.', show: 'ticket' },
  { ms: 5000, title: 'The host calls numbers', say: 'One at a time, at random. 23 is on your ticket, so it gets marked. The app marks it for you.', call: 23 },
  { ms: 4000, title: 'Not on your ticket?', say: '8 isn’t on this ticket, so nothing happens. Just wait for the next number.', call: 8 },
  { ms: 2600, title: 'Keep listening…', say: '62. Marked!', call: 62 },
  { ms: 2600, title: 'Keep listening…', say: '12. Marked!', call: 12 },
  { ms: 2600, title: 'Keep listening…', say: '33. Not on this ticket.', call: 33 },
  { ms: 2600, title: 'Keep listening…', say: '41. Marked! That’s 4 numbers.', call: 41 },
  { ms: 4200, title: 'Five numbers!', say: '4 is called. You now have 5 marked numbers: that’s Early Five.', call: 4, glow: 'early5' },
  { ms: 5200, title: 'Claim it!', say: 'A pop-up tells you the moment you have a prize. Tap Claim before anyone else does.', call: null, glow: 'early5', popup: 'ready' },
  { ms: 5200, title: 'The host checks your ticket', say: 'If it’s right, everyone sees you win. 🎉', popup: 'winner' },
  { ms: 3200, title: 'The prizes', say: 'Early Five: any 5 numbers on your ticket.', glow: 'early5', prizes: true },
  { ms: 3200, title: 'The prizes', say: 'Top Line: all 5 numbers in the top row.', glow: 'top', prizes: true },
  { ms: 3200, title: 'The prizes', say: 'Middle Line: all 5 in the middle row.', glow: 'middle', prizes: true },
  { ms: 3200, title: 'The prizes', say: 'Bottom Line: all 5 in the bottom row.', glow: 'bottom', prizes: true },
  { ms: 3600, title: 'The prizes', say: 'Four Corners: the first and last numbers of the top and bottom rows.', glow: 'corners', prizes: true },
  { ms: 3600, title: 'The big one', say: 'Full House: all 15 numbers. Usually the last prize of the game.', glow: 'full', prizes: true },
  { ms: 6500, title: 'Good to know', say: 'rules', show: 'rules' },
  { ms: 5000, title: 'Ready?', say: 'Type your name and the room code from your host. Good luck!', show: 'outro' },
]
const TOTAL = SCENES.reduce((a, s) => a + s.ms, 0)

export default function Tutorial({ onClose, big }) {
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(true)
  const [voice, setVoice] = useState(false)
  const last = useRef(performance.now())

  useEffect(() => {
    if (!playing) return
    last.current = performance.now()
    const id = setInterval(() => {
      const now = performance.now()
      setT((x) => Math.min(TOTAL, x + (now - last.current)))
      last.current = now
    }, 100)
    return () => clearInterval(id)
  }, [playing])
  useEffect(() => { if (t >= TOTAL) setPlaying(false) }, [t])
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onClose?.(); if (e.key === ' ') { e.preventDefault(); setPlaying((p) => !p) } }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [onClose])

  // Which scene are we in, and what has been called so far?
  let acc = 0
  let idx = 0
  for (; idx < SCENES.length - 1; idx++) { if (t < acc + SCENES[idx].ms) break; acc += SCENES[idx].ms }
  const scene = SCENES[idx]
  const sceneT = t - acc
  const calls = useMemo(() => SCENES.slice(0, idx + 1).map((s) => s.call).filter(Boolean), [idx])
  const called = useMemo(() => new Set(calls), [calls])
  const marks = useMemo(() => new Set(T.filter((n) => n && called.has(n))), [called])
  const lastCall = scene.call || null
  const glowSet = scene.glow ? new Set(prizeNumbers(T, scene.glow)) : null
  const showMarks = scene.prizes ? new Set(prizeNumbers(T, scene.glow)) : marks

  // Read the captions aloud when the viewer turns the voice on.
  useEffect(() => {
    if (!voice || !playing || !('speechSynthesis' in window)) return
    const text = scene.say === 'rules' ? 'Claim only when your prize is complete. A wrong claim can’t be retried. The first correct claim wins. One prize per player.' : scene.say.replace(/🎉/g, '')
    speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(text)
    u.rate = 1.02
    speechSynthesis.speak(u)
  }, [idx, voice, playing]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { try { speechSynthesis.cancel() } catch { /* none */ } }, [])

  const restart = () => { setT(0); setPlaying(true) }
  const jump = (dir) => {
    let a = 0
    const starts = SCENES.map((s) => { const x = a; a += s.ms; return x })
    const target = Math.max(0, Math.min(SCENES.length - 1, idx + dir))
    setT(starts[target] + 1)
  }

  return (
    <div className={`tut ${big ? 'big' : ''}`} role="dialog" aria-modal="true" aria-label="How to play Housie" data-testid="tutorial">
      <div className="tut-frame">
        <div className="tut-head">
          <span className="pill">▶ How to play · sample game</span>
          <span className="grow" />
          <button className="btn sm ghost" onClick={() => setVoice((v) => !v)} title="Read the captions aloud">{voice ? '🔊 Voice on' : '🔈 Voice'}</button>
          {onClose && <button className="btn sm" onClick={onClose} data-testid="tutorial-close">✕ Close</button>}
        </div>

        <div className="tut-stage" key={idx}>
          <h2 className="tut-title">{scene.title}</h2>

          {scene.show === 'intro' && (
            <div className="col center tut-pop" style={{ alignItems: 'center' }}>
              <div style={{ fontSize: big ? '9rem' : '5rem' }}>🎟️</div>
              <div className="row" style={{ justifyContent: 'center' }}>{[23, 62, 41, 4, 85].map((n, i) => <Ball key={n} n={n} size={big ? 70 : 44} className="roll-in" style={{ animationDelay: `${i * 0.15}s` }} />)}</div>
            </div>
          )}

          {scene.show === 'rules' && (
            <ul className="tut-rules">
              <li>✋ <b>Claim only when it’s complete.</b> A wrong claim can’t be retried for that prize.</li>
              <li>⚡ <b>First correct claim wins.</b> Complete it on the same number as someone else? You share it.</li>
              <li>🏆 <b>One prize per player,</b> so more people win.</li>
              <li>📱 <b>Keep this page open.</b> Lost your phone? The host can move you to a new one.</li>
            </ul>
          )}

          {scene.show === 'outro' && (
            <div className="col center tut-pop" style={{ alignItems: 'center' }}>
              <div style={{ fontSize: big ? '8rem' : '4.5rem' }}>🎉</div>
              <div className="tut-say">{scene.say}</div>
              <button className="btn primary big" onClick={onClose || restart}>{onClose ? 'Got it, let’s play' : 'Watch again'}</button>
            </div>
          )}

          {!['intro', 'rules', 'outro'].includes(scene.show) && (
            <>
              <div className="tut-callrow">
                {lastCall ? (
                  <>
                    <Ball key={`b${idx}`} n={lastCall} size={big ? 120 : 72} className="roll-in" />
                    <div>
                      <div className="tiny muted" style={{ fontWeight: 800, textTransform: 'uppercase' }}>Number called</div>
                      <div style={{ fontSize: big ? '3.4rem' : '2rem', fontWeight: 900, lineHeight: 1 }}>{lastCall}</div>
                      <div className="small muted">{nickname(lastCall)}</div>
                    </div>
                  </>
                ) : scene.prizes ? (
                  <div className="row wrap" style={{ gap: 6 }}>
                    {['early5', 'top', 'middle', 'bottom', 'corners', 'full'].map((p) => (
                      <span key={p} className="pill" style={p === scene.glow ? { background: PRIZE_INFO[p].color, color: '#fff', borderColor: 'transparent', transform: 'scale(1.08)' } : { opacity: 0.6 }}>{PRIZE_INFO[p].emoji} {PRIZE_INFO[p].name}</span>
                    ))}
                  </div>
                ) : (
                  <div className="muted small">Called so far: {calls.join(', ') || 'none yet'}</div>
                )}
              </div>
              <div className={`tut-ticket ${glowSet ? 'glowing' : ''}`}>
                <Ticket ticket={T} called={scene.prizes ? new Set(prizeNumbers(T, scene.glow)) : called} marks={showMarks} targets={scene.prizes ? glowSet : undefined} />
                {scene.show === 'ticket' && <div className="tut-arrow">👆 your ticket</div>}
              </div>
              {scene.say && <div className="tut-say">{scene.say}</div>}
            </>
          )}

          {scene.popup === 'ready' && (
            <div className="tut-popup tut-pop">
              <div style={{ fontSize: '2.4rem' }}>🎉</div>
              <b style={{ fontSize: '1.2rem' }}>You’ve got Early Five!</b>
              <button className={`btn big ${sceneT > 2600 ? 'tut-press' : ''}`} style={{ background: PRIZE_INFO.early5.color, color: '#fff' }}>⚡ Claim Early Five</button>
              {sceneT > 2200 && <span className="tut-finger">👆</span>}
            </div>
          )}
          {scene.popup === 'winner' && (
            <div className="tut-winner tut-pop">
              <Confetti count={60} />
              <div style={{ fontSize: big ? '7rem' : '4rem' }}>⚡</div>
              <div style={{ fontWeight: 800, letterSpacing: '0.15em', textTransform: 'uppercase' }}>Early Five</div>
              <div style={{ fontSize: big ? '4rem' : '2.4rem', fontWeight: 900 }}>Priya wins!</div>
              <div className="small" style={{ opacity: 0.85 }}>The host checked the ticket and announced it on every screen.</div>
            </div>
          )}
        </div>

        <div className="tut-controls">
          <button className="btn sm" onClick={() => jump(-1)} aria-label="Previous step">⏮</button>
          <button className="btn sm primary" onClick={() => (t >= TOTAL ? restart() : setPlaying((p) => !p))} data-testid="tutorial-play">{t >= TOTAL ? '↻ Replay' : playing ? '❚❚ Pause' : '▶ Play'}</button>
          <button className="btn sm" onClick={() => jump(1)} aria-label="Next step">⏭</button>
          <div className="tut-bar" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setT(((e.clientX - r.left) / r.width) * TOTAL) }}>
            <div style={{ width: `${(100 * t) / TOTAL}%` }} />
          </div>
          <span className="tiny muted mono">{fmt(t)} / {fmt(TOTAL)}</span>
        </div>
      </div>
    </div>
  )
}

const fmt = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
