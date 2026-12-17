import { useEffect, useRef, useState } from 'react'
import { canPlace } from '../lib/wingo.js'
import { Chip, Confetti, Grid, Podium, TimerBar, speak } from './ui.jsx'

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
  { ms: 5500, title: 'This is your grid', say: 'Everyone gets the same 6 × 6 grid. The grey numbers are fixed: they’re already in and can’t move.' },
  { ms: 7000, title: 'The one rule', say: 'Each row must go up from left to right →, and each column from top to bottom ↓. Diagonals don’t matter.', show: 'arrows' },
  { ms: 5500, title: 'A new number every 12 seconds', say: 'Everyone gets the same number at the same time. Where can 30 go? Work it out yourself: there are no hints.', hand: 30 },
  { ms: 4800, title: 'Tap a box', say: 'Tap an empty box to place it. Once it’s in, it stays.', put: [15, 30], finger: 15 },
  { ms: 5200, title: 'Wrong box?', say: '6 can’t go there: 9 is on its left, and rows must go up. The box just shakes, so try another before time runs out.', hand: 6, bad: 3, finger: 3 },
  { ms: 4200, title: 'Try another box', say: 'Left of 9 works: 6 is smaller than 9, and its column is fine too.', put: [1, 6], finger: 1 },
  { ms: 5600, title: 'Watch the timer', say: 'Don’t like a number? Tap Skip. If time runs out before you place it, it’s gone and the next one comes.', show: 'timer' },
  { ms: 2000, title: 'Keep going…', say: '2 goes top-left.', put: [0, 2], finger: 0 },
  { ms: 2000, title: 'Keep going…', say: '14 fits after 9.', put: [3, 14], finger: 3 },
  { ms: 2000, title: 'Keep going…', say: '18 next.', put: [4, 18], finger: 4 },
  { ms: 5200, title: 'A full row: +50, and Early Bird +20', say: '23 finishes the top row: 2, 6, 9, 14, 18, 23. A full row is 50 points, and it came within the first 10 numbers, so that’s 20 more.', put: [5, 23], finger: 5, cheer: true, pts: 70 },
  { ms: 2000, title: 'Keep going…', say: '12 goes under 7.', put: [12, 12], finger: 12 },
  { ms: 2000, title: 'Keep going…', say: '17 next.', put: [18, 17], finger: 18 },
  { ms: 2000, title: 'Keep going…', say: '24 next.', put: [24, 24], finger: 24 },
  { ms: 4600, title: 'A full column: +50', say: '31 finishes the first column. Columns count the same: that’s 120 points now.', put: [30, 31], finger: 30, cheer: true, pts: 50 },
  { ms: 6000, title: 'Nothing fits?', say: '4 is too small for every empty box, because the top row and first column are full. Nobody tells you: spot it, and skip it.', hand: 4, noFit: true },
  { ms: 7500, title: 'Scoring', say: 'score', show: 'score' },
  { ms: 8500, title: 'Two power-ups', say: 'powers', show: 'powers' },
  { ms: 7500, title: 'Bonus points', say: 'bonus', show: 'bonus' },
  { ms: 5500, title: 'The last 5 numbers', say: 'The leaderboard hides for the last 5 numbers, so nobody knows who’s winning until the end.', show: 'hidden' },
  { ms: 7500, title: 'And the winners are…', say: 'podium', show: 'podium' },
  { ms: 5000, title: 'Ready?', say: 'Type your name and the room code from your host. Good luck!', show: 'outro' },
]
const TOTAL = SCENES.reduce((a, s) => a + s.ms, 0)

// Build the grid for each scene, and check the sample follows the rules.
const GRIDS = []
const POINTS = []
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
    POINTS.push((POINTS.at(-1) || 0) + (s.pts || 0))
  }
}

const SPOKEN = {
  score: 'A full row or column is 50 points. Finish a row and a column with the same number, and it’s 130. Each line counts once.',
  powers: 'You get two power-ups. Double Trouble, once a game: switch it on before you place a number, and that move scores double. Empty Cell, twice a game: clear one of your own numbers to make room.',
  bonus: 'Bonuses: Early Bird, 20 points for a line in the first 10 numbers. Hat-trick, 30 for three lines. Mastermind, 50 for five lines. Untouched, 30 for three lines or more without using Empty Cell.',
  podium: 'When the timer runs out, the winners are revealed: third, then second, then first. Most points wins. Tied? More lines wins, then whoever got there first.',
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
  const points = POINTS[idx]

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
  const gridShown = !['intro', 'podium', 'score', 'powers', 'bonus', 'hidden', 'outro'].includes(scene.show)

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
                    <div className="small" style={{ fontWeight: 700 }}>{scene.noFit ? 'Fits nowhere: tap Skip.' : 'Your number'}</div>
                  </>
                ) : scene.show === 'timer' ? (
                  <div className="col grow" style={{ gap: 6, maxWidth: 340 }}>
                    <div className="row between small"><b>{scene.fast ? '⚡ Number 37 of 40' : 'Number 3 of 40'}</b><span className="mono">{scene.fast ? Math.max(0, 6 - Math.floor(sceneT / 900)) : Math.max(0, 12 - Math.floor(sceneT / 420))} s</span></div>
                    <TimerBar left={scene.fast ? Math.max(0, 6000 - sceneT * 1.1) : Math.max(0, 12000 - sceneT * 2.4)} per={scene.fast ? 6000 : 12000} lightning={scene.fast} />
                  </div>
                ) : (
                  <div className="row" style={{ gap: 8 }}>
                    <span className="pill score">⭐ {points}</span>
                    {scene.show === 'arrows' && <span className="pill">Rows → · Columns ↓</span>}
                  </div>
                )}
              </div>
              <div className={`tut-grid ${scene.show === 'arrows' ? 'arrows' : ''}`}>
                <Grid cells={cells} start={START} bad={sceneT > 900 ? scene.bad ?? -1 : -1} finger={sceneT > 600 ? scene.finger ?? -1 : -1} testid="tut-grid" />
              </div>
              {scene.cheer && sceneT > 500 && <Confetti count={40} />}
              <div className="tut-say">{scene.say}</div>
            </>
          )}

          {scene.show === 'score' && (
            <ul className="tut-rules">
              <li>➖ <b>Full row:</b> 50 points</li>
              <li>➕ <b>Full column:</b> 50 points</li>
              <li>💥 <b>Row and column with one number:</b> 50 + 50 + 30 = 130</li>
              <li>🔁 Each line scores once. Placing or skipping a number scores nothing.</li>
            </ul>
          )}

          {scene.show === 'powers' && (
            <ul className="tut-rules">
              <li>⚡ <b>Double Trouble (once a game):</b> switch it on before you place a number. That move scores double: a row is 100, a row + column 260.</li>
              <li>🧽 <b>Empty Cell (twice a game):</b> clear one of your own numbers to make room. Not fixed numbers, and not numbers in a line that already scored.</li>
              <li>⏭️ <b>Skip</b> as often as you like.</li>
            </ul>
          )}

          {scene.show === 'bonus' && (
            <ul className="tut-rules">
              <li>🐦 <b>Early Bird +20:</b> a line in the first 10 numbers</li>
              <li>🎩 <b>Hat-trick +30:</b> 3 lines</li>
              <li>🧠 <b>Mastermind +50:</b> 5 lines</li>
              <li>🛡️ <b>Untouched +30:</b> 3 lines or more without using Empty Cell</li>
            </ul>
          )}

          {scene.show === 'hidden' && (
            <div className="col center tut-pop" style={{ alignItems: 'center', gap: 10 }}>
              <div style={{ fontSize: big ? '8rem' : '4.5rem' }}>🙈</div>
              <div className="tut-say">{scene.say}</div>
            </div>
          )}

          {scene.show === 'podium' && (
            <div className="col tut-pop" style={{ gap: 10 }}>
              <Podium rows={[{ id: 'a', name: 'Priya', points: 640, place: 1 }, { id: 'b', name: 'Arjun', points: 530, place: 2 }, { id: 'c', name: 'Sneha', points: 480, place: 3 }]} shown={Math.min(3, Math.floor(sceneT / 1600))} />
              <div className="tut-say">Third, then second, then first. Most points wins. Tied? More lines wins, then whoever got there first.</div>
            </div>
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
