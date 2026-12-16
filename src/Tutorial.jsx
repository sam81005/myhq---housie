import { useEffect, useRef, useState } from 'react'
import { PLACES, canPlace, lines } from '../lib/wingo.js'
import { Chip, Confetti, Grid, TimerBar, speak } from './ui.jsx'

// A sample game. The starting grid has one fixed number in every row and column, like the real game.
const START = [
  0, 0, 9, 0, 0, 0,
  7, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 36, 0,
  0, 26, 0, 0, 0, 0,
  0, 0, 0, 48, 0, 0,
  0, 0, 0, 0, 0, 74,
]

/**
 * The "video": scenes with durations. put = [box, number] placed in that scene (it stays for later scenes),
 * hand = the number being dealt, finger = a box to point at, bad = a box that refuses the number.
 */
const SCENES = [
  { ms: 4200, title: 'How to play Wingo', say: 'It takes one minute. Here’s a sample game.', show: 'intro' },
  { ms: 6000, title: 'This is your grid', say: 'Everyone gets the same 6 × 6 grid. The 📌 numbers are already in.' },
  { ms: 7000, title: 'The one rule', say: 'Each row must go up from left to right →, and each column from top to bottom ↓. Diagonals don’t matter.', show: 'arrows' },
  { ms: 5500, title: 'Numbers come one at a time', say: 'Everyone gets the same number at the same time. The green boxes show where 30 can go.', hand: 30 },
  { ms: 4800, title: 'Drag it into a box', say: 'Drag it, or tap a green box. You can still move it until its time is up.', put: [15, 30], finger: 15 },
  { ms: 5200, title: 'Wrong box?', say: '6 can’t go there: 9 is on its left, and rows must go up.', hand: 6, bad: 3, finger: 3 },
  { ms: 4400, title: 'Try another box', say: 'Left of 9 works: 6 is smaller than 9, and its column is fine too.', put: [1, 6], finger: 1 },
  { ms: 5200, title: 'Watch the timer', say: 'Each number has a few seconds. When time’s up, it’s locked in and the next number comes.', show: 'timer' },
  { ms: 2200, title: 'Keep going…', say: '2 goes top-left.', put: [0, 2], finger: 0 },
  { ms: 2200, title: 'Keep going…', say: '14 fits after 9.', put: [3, 14], finger: 3 },
  { ms: 2200, title: 'Keep going…', say: '18 next.', put: [4, 18], finger: 4 },
  { ms: 4800, title: 'A full row! +1 point', say: '23 finishes the top row: 2, 6, 9, 14, 18, 23. Every full row is 1 point.', put: [5, 23], finger: 5, cheer: true },
  { ms: 2100, title: 'Keep going…', say: '12 goes under 7.', put: [12, 12], finger: 12 },
  { ms: 2100, title: 'Keep going…', say: '17 next.', put: [18, 17], finger: 18 },
  { ms: 2100, title: 'Keep going…', say: '24 next.', put: [24, 24], finger: 24 },
  { ms: 4800, title: 'A full column! +1 point', say: '31 finishes the first column. Columns count too: that’s 2 points.', put: [30, 31], finger: 30, cheer: true },
  { ms: 5600, title: 'No box fits?', say: '4 is too small for every empty box, because the top row and first column are already full. No green box means it’s skipped. That’s fine.', hand: 4, noFit: true },
  { ms: 6000, title: 'Lightning round ⚡', say: 'The last 5 numbers come twice as fast, with a ticking clock. Stay sharp!', show: 'timer', fast: true },
  { ms: 7000, title: 'When time runs out', say: 'podium', show: 'podium' },
  { ms: 6500, title: 'Good to know', say: 'rules', show: 'rules' },
  { ms: 5000, title: 'Ready?', say: 'Type your name and the room code from your host. Good luck!', show: 'outro' },
]
const TOTAL = SCENES.reduce((a, s) => a + s.ms, 0)

// Build the grid for each scene, and check the sample follows the rules.
const GRIDS = []
{
  let g = START.slice()
  for (const s of SCENES) {
    if (s.put) {
      if (!canPlace(g, s.put[0], s.put[1])) console.warn('tutorial move breaks the rules', s.put)
      g = g.slice(); g[s.put[0]] = s.put[1]
    }
    if (s.bad != null && canPlace(g, s.bad, s.hand)) console.warn('tutorial "wrong box" is actually allowed')
    if (s.noFit && g.some((_, i) => canPlace(g, i, s.hand))) console.warn('tutorial "no box fits" number fits')
    GRIDS.push(g)
  }
}

const SPOKEN = {
  podium: 'When the timer runs out, most points wins the Full House, first place. Then second and third. Tied on points? Whoever got there first is ahead, so be quick.',
  rules: 'Everyone gets the same numbers. One point per full row or column, twelve at most. Fill the whole grid and the game ends after that number. Keep this page open.',
}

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

  let acc = 0
  let idx = 0
  for (; idx < SCENES.length - 1; idx++) { if (t < acc + SCENES[idx].ms) break; acc += SCENES[idx].ms }
  const scene = SCENES[idx]
  const sceneT = t - acc
  const cells = GRIDS[idx]
  const points = lines(cells).count

  useEffect(() => {
    if (!voice || !playing || !('speechSynthesis' in window)) return
    speak((SPOKEN[scene.say] || `${scene.title}. ${scene.say}`).replace(/[→↓📌🏠🥈🥉]/g, ''), { rate: 1 })
  }, [idx, voice, playing]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { try { speechSynthesis.cancel() } catch { /* none */ } }, [])

  const restart = () => { setT(0); setPlaying(true) }
  const jump = (dir) => {
    let a = 0
    const starts = SCENES.map((s) => { const x = a; a += s.ms; return x })
    setT(starts[Math.max(0, Math.min(SCENES.length - 1, idx + dir))] + 1)
  }
  const gridShown = !['intro', 'podium', 'rules', 'outro'].includes(scene.show)

  return (
    <div className={`tut ${big ? 'big' : ''}`} role="dialog" aria-modal="true" aria-label="How to play Wingo" data-testid="tutorial">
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
              <div style={{ fontSize: big ? '9rem' : '5rem' }}>🧩</div>
              <div className="row" style={{ justifyContent: 'center' }}>{[2, 14, 30, 48, 74].map((n, i) => <Chip key={n} n={n} size={big ? 70 : 44} className="roll-in" style={{ animationDelay: `${i * 0.15}s` }} />)}</div>
            </div>
          )}

          {gridShown && (
            <>
              <div className="tut-callrow">
                {scene.hand ? (
                  <>
                    <Chip key={`h${idx}`} n={scene.hand} size={big ? 110 : 66} className="hand pop" />
                    <div className="small" style={{ fontWeight: 700 }}>{scene.noFit ? 'No green box: it’s skipped.' : 'Your number'}</div>
                  </>
                ) : scene.show === 'timer' ? (
                  <div className="col grow" style={{ gap: 6, maxWidth: 340 }}>
                    <div className="row between small"><b>{scene.fast ? '⚡ Number 37 of 40' : 'Number 3 of 40'}</b><span className="mono">{scene.fast ? Math.max(0, 6 - Math.floor(sceneT / 900)) : Math.max(0, 12 - Math.floor(sceneT / 420))} s</span></div>
                    <TimerBar left={scene.fast ? Math.max(0, 6000 - sceneT * 1.1) : Math.max(0, 12000 - sceneT * 2.4)} per={scene.fast ? 6000 : 12000} lightning={scene.fast} />
                  </div>
                ) : (
                  <div className="row" style={{ gap: 8 }}>
                    <span className="pill good">⭐ {points} {points === 1 ? 'point' : 'points'}</span>
                    {scene.show === 'arrows' && <span className="pill">Rows → · Columns ↓</span>}
                  </div>
                )}
              </div>
              <div className={`tut-grid ${scene.show === 'arrows' ? 'arrows' : ''}`}>
                <Grid cells={cells} start={START} hand={scene.hand} bad={scene.bad ?? -1} finger={sceneT > 600 ? scene.finger ?? -1 : -1} testid="tut-grid" />
              </div>
              {scene.cheer && sceneT > 500 && <Confetti count={40} />}
              <div className="tut-say">{scene.say}</div>
            </>
          )}

          {scene.show === 'podium' && (
            <div className="col tut-pop" style={{ gap: 10 }}>
              {[[1, 'Priya', 8], [2, 'Arjun', 7], [3, 'Sneha', 7]].map(([pl, name, pts], i) => (
                <div key={pl} className="row" style={{ background: 'rgb(255 255 255 / 0.06)', border: `2px solid ${PLACES[pl].color}`, borderRadius: 16, padding: '10px 14px', animation: `drop 0.4s ${i * 0.5}s both`, fontSize: big ? '1.7rem' : '1.05rem' }}>
                  <span>{PLACES[pl].emoji}</span><b className="grow">{PLACES[pl].name}</b><span>{name}</span><span className="pill">{pts} pts</span>
                </div>
              ))}
              <div className="tut-say">Most points wins the 🏠 Full House. Then 🥈 2nd and 🥉 3rd. Tied on points? Whoever got there first is ahead, so be quick. (Arjun reached 7 points before Sneha.)</div>
            </div>
          )}

          {scene.show === 'rules' && (
            <ul className="tut-rules">
              <li>👯 <b>Same numbers for everyone,</b> in the same order. Your choices make the difference.</li>
              <li>⭐ <b>1 point per full row or column,</b> 12 at most.</li>
              <li>🏆 <b>Fill the whole grid</b> and the game ends after that number.</li>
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
