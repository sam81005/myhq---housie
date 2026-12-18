import { useEffect, useMemo, useRef, useState } from 'react'
import { ACHIEVEMENTS, HIDE_LAST, LIGHTNING, POWER, canPlace, inScoredLine } from '../../lib/wingo.js'
import { load, navigate, playerKey, post, save, useRoom } from '../api.js'
import { Chip, Confetti, Grid, Logo, Modal, Podium, Spinner, TimerBar, buzz, ding, noteServerTime, useChange, useClock, useCountUp, useFeatured, useLightningSounds, useReveal, useToasts } from '../ui.jsx'
import Tutorial from '../Tutorial.jsx'

const PING_MS = 20000

export default function Player({ code }) {
  const seat = useMemo(() => load(playerKey(code)), [code])
  const hint = useRef(null)
  const { room, error, offline, refresh } = useRoom(code, { enabled: !!seat, hint })
  const [grid, setGrid] = useState(null)
  const [removed, setRemoved] = useState(false)
  const [pop, setPop] = useState(seat?.fresh ? 'welcome' : null)
  const [tut, setTut] = useState(false)
  const [bad, setBad] = useState(-1)
  const [last, setLast] = useState(-1)
  const [armed, setArmed] = useState(false) // Double Trouble switched on for the next placement
  const [erasing, setErasing] = useState(false) // choosing a box for Empty Cell
  const [gains, setGains] = useState([]) // floating "+50 ROW COMPLETE" labels
  const [rankFx, setRankFx] = useState(null)
  const [toast, toasts] = useToasts()
  const busy = useRef(false)
  const ck = useClock(room)
  hint.current = () => (room?.status === 'playing' ? ck.n : 0)

  useEffect(() => { if (!seat) navigate(`/join/${code}`) }, [seat, code])
  useEffect(() => { if (seat?.fresh) save(playerKey(code), { ...seat, fresh: false }) }, [seat, code])

  // My grid, score and power-ups come from the server, so a refresh or a new phone brings everything back.
  const fetchMe = async () => {
    try {
      const r = await post({ action: 'me', code, pid: seat.pid, token: seat.token })
      noteServerTime(r.now)
      if (r.removed) setRemoved(true)
      else setGrid({ ...r.grid, round: r.round })
    } catch (e) {
      if (e.status === 403 || e.status === 404) { save(playerKey(code), null); navigate(`/join/${code}`) }
    }
  }
  useEffect(() => { if (seat) fetchMe() }, [seat, room?.round]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!seat || removed) return
    const t = setInterval(() => { if (!grid) fetchMe() }, 3000)
    const back = () => { if (!document.hidden) fetchMe() }
    document.addEventListener('visibilitychange', back)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', back) }
  }, [seat, grid, removed]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!seat) return
    const t = setInterval(async () => {
      try { const r = await post({ action: 'ping', code, pid: seat.pid, token: seat.token }); noteServerTime(r.now); if (r.removed) setRemoved(true) } catch { /* offline */ }
    }, PING_MS)
    return () => clearInterval(t)
  }, [seat, code])

  const status = room?.status
  const cur = room?.current // { n, num } while playing
  const live = status === 'playing' && cur && !ck.over
  const waitingNext = live && ck.n > cur.n
  const done = live && grid ? grid.placed?.[cur.n] != null || !!grid.skipped?.[cur.n] : false
  const hand = live && grid && !done && !waitingNext ? cur.num : 0
  const hidden = !!room?.hidden
  const me = room?.table?.find((r) => r.id === seat?.pid)
  const points = grid?.points || 0
  const shownPoints = useCountUp(points)
  const powers = grid?.powers || { double: POWER.double, empty: POWER.empty }
  const removable = useMemo(() => (erasing && grid && room ? grid.cells.map((v, i) => (v && !room.start[i] && !inScoredLine(grid.scored, i) ? i : -1)).filter((i) => i >= 0) : null), [erasing, grid, room])
  const feat = useFeatured(room)
  // The results pop-up keeps the final scores of the game that ended, even after the host sets up the next one.
  const [final, setFinal] = useState(null)
  useEffect(() => {
    if (status === 'ended' && room?.table) setFinal({ round: room.round, demo: !!room.demo, table: room.table, count: room.count, me: room.table.find((r) => r.id === seat?.pid), points })
  }, [status, room?.table, points]) // eslint-disable-line react-hooks/exhaustive-deps

  // A new number: ding and buzz. Double Trouble switches itself off if the last number ran out (it's kept for later).
  useChange(cur?.n, (n) => {
    setArmed(false); setLast(-1); setErasing(false)
    if (n) { ding('call'); buzz(40) }
  })
  useLightningSounds(ck, status === 'playing')
  useChange(ck.lightning, (z) => { if (z && !ck.over && status === 'playing') { toast(`Lightning round! The last ${LIGHTNING} numbers come every ${room.fast / 1000} seconds.`, 'warn', '⚡', 4000); buzz([80, 60, 80]) } })
  useChange(hidden, (h) => { if (h && status === 'playing') toast(room?.hiddenBy === 'host' ? 'The host has hidden the leaderboard for now. Keep going!' : `Leaderboard hidden for the last ${HIDE_LAST} numbers. Keep going!`, '', '🙈', 3500) })
  // My rank moved: a small ▲/▼ next to it.
  useChange(me?.place, (p, old) => {
    if (!p || !old || p === old || status !== 'playing') return
    setRankFx({ up: p < old, by: Math.abs(p - old), key: Date.now() })
    setTimeout(() => setRankFx(null), 2500)
  })
  useEffect(() => { if (room?.current && ck.n > room.current.n) refresh() }, [ck.n]) // eslint-disable-line react-hooks/exhaustive-deps
  useChange(status, (s) => {
    if (s === 'ended') { setPop('results'); setArmed(false); setErasing(false); ding('win'); fetchMe() }
    if (s === 'playing') setPop(null)
  })
  useEffect(() => { if (!live) { setErasing(false) } }, [live])

  function showGain(labels) {
    const key = Date.now()
    setGains((a) => [...a, ...labels.map((t, i) => ({ key: `${key}-${i}`, t, d: i * 450 }))])
    setTimeout(() => setGains((a) => a.filter((g) => !g.key.startsWith(`${key}-`))), 2600 + labels.length * 450)
  }

  const tips = useRef(0)
  function nope(cell) {
    setBad(cell); buzz(90); setTimeout(() => setBad(-1), 500)
    if (tips.current < 3) { tips.current += 1; toast('Doesn’t fit there. Rows go up →, columns go down ↓. Fits nowhere? Tap Skip.', '', '🧩', 3200) }
  }

  async function tapCell(cell) {
    if (!live || busy.current) return
    if (erasing) return erase(cell)
    if (!hand) return
    if (grid.cells[cell] || !canPlace(grid.cells, cell, hand)) return nope(cell) // a quiet shake; no hint where it would fit
    const n = cur.n
    const before = grid
    const cells = grid.cells.slice()
    cells[cell] = hand
    setGrid({ ...grid, cells, placed: { ...grid.placed, [n]: cell } })
    setLast(cell)
    busy.current = true
    try {
      const r = await post({ action: 'place', code, pid: seat.pid, token: seat.token, n, cell, double: armed })
      noteServerTime(r.now)
      setGrid({ ...r.grid, round: grid.round })
      setArmed(false)
      if (r.earned?.total) {
        showGain(r.labels)
        ding('win'); buzz([60, 40, 60])
      } else if (armed) toast('No line this time, so Double Trouble is kept for later.', '', '⚡', 2800)
    } catch (e) {
      setGrid(before); setLast(-1)
      if (/fit/.test(e.message)) nope(cell)
      else { toast(e.message, 'bad', '⚠️', 2600); fetchMe() }
    } finally { busy.current = false }
  }

  async function skip() {
    if (!hand || busy.current) return
    busy.current = true
    try {
      const r = await post({ action: 'pass', code, pid: seat.pid, token: seat.token, n: cur.n })
      noteServerTime(r.now)
      setGrid({ ...r.grid, round: grid.round })
      setArmed(false)
    } catch (e) { toast(e.message, 'bad', '⚠️', 2600); fetchMe() } finally { busy.current = false }
  }

  async function erase(cell) {
    if (!removable?.includes(cell)) return nope(cell)
    busy.current = true
    try {
      const r = await post({ action: 'empty', code, pid: seat.pid, token: seat.token, cell })
      noteServerTime(r.now)
      setGrid({ ...r.grid, round: grid.round })
      setErasing(false)
      buzz(50)
    } catch (e) { toast(e.message, 'bad', '⚠️', 2600); fetchMe() } finally { busy.current = false }
  }

  if (!seat) return null
  if (removed) {
    return (
      <div className="page center" style={{ paddingTop: '22vh' }}>
        <div style={{ fontSize: '3rem' }}>🙈</div>
        <h1>The host removed you from this game</h1>
        <p className="muted">If that’s a mistake, ask the host to add you back.</p>
      </div>
    )
  }
  if (room === undefined || !grid) return <Spinner label="Getting your grid…" offline={offline} error={error} onRetry={() => { refresh(); fetchMe() }} />
  if (!room) return <div className="page center" style={{ paddingTop: '25vh' }}><h2>Room not found</h2><p className="muted">{error}</p><button className="btn" onClick={() => navigate('/')}>Back</button></div>

  const ended = status === 'ended' || (status === 'playing' && ck.over)
  const myPlace = me?.place
  const top = (room.table || []).filter((r) => r.place && r.points > 0).slice(0, 3)
  const badges = Object.keys(grid.ach || {}).filter((k) => ACHIEVEMENTS[k])

  return (
    <div className="page fit wingo-player">
      {toasts}
      {offline && <div className="banner">Reconnecting… if a tap didn’t stick, tap again once this goes away.</div>}
      <div className="row between">
        <Logo />
        <div className="row" style={{ gap: 6, position: 'relative' }}>
          {room.demo && <span className="pill warn" data-testid="demo-pill" title="Practice round: it doesn't count">🧪 Practice</span>}
          <span className="pill" data-testid="me-name">{seat.name}</span>
          <span className="pill score" data-testid="points">⭐ <strong className="mono">{shownPoints}</strong></span>
          <div className="gains" aria-live="polite">
            {gains.map((g) => <span key={g.key} className="gain" style={{ animationDelay: `${g.d}ms` }} data-testid="gain">{g.t}</span>)}
          </div>
        </div>
      </div>

      <div className={`card deal ${live && ck.lightning ? 'zap' : ''}`}>
        {status === 'lobby' && (
          <div className="col center" style={{ gap: 4, width: '100%' }}>
            <strong style={{ fontSize: '1.1rem' }}>{room.demo ? '🧪 Practice round next. It doesn’t count!' : 'Waiting for the host to start…'}</strong>
            <span className="small muted">👥 {room.count} in · {room.total} numbers · {room.per / 1000} s each{room.lightning ? ` · ⚡ last ${LIGHTNING} faster` : ''}</span>
          </div>
        )}
        {live && (
          <>
            <div className="col" style={{ gap: 2, alignItems: 'center', minWidth: 64 }}>
              <span className="tiny muted" style={{ fontWeight: 800 }}>{ck.lightning ? '⚡ FAST' : 'NUMBER'}</span>
              <strong className="mono" style={{ fontSize: '1.05rem' }} data-testid="deal-count">{cur.n} / {room.total}</strong>
            </div>
            <div className="grow col" style={{ alignItems: 'center' }}>
              {hand ? (
                <Chip n={cur.num} size={68} className={`hand ${armed ? 'armed' : ''}`} data-testid="hand" />
              ) : (
                <span className="small" style={{ fontWeight: 700 }} data-testid="placed-note">{grid.skipped?.[cur.n] ? `⏭️ You skipped ${cur.num}.` : waitingNext ? 'Next number…' : `✅ ${cur.num} placed.`}</span>
              )}
            </div>
            <div className="col" style={{ gap: 2, alignItems: 'center', minWidth: 64 }}>
              <span className="tiny muted" style={{ fontWeight: 800 }}>{ck.paused ? 'PAUSED' : 'TIME'}</span>
              <strong className="mono" style={{ fontSize: '1.5rem' }} data-testid="time-left">{ck.paused ? '⏸' : waitingNext ? 0 : Math.ceil(ck.left / 1000)}</strong>
            </div>
          </>
        )}
        {ended && (
          <div className="col center" style={{ gap: 2, width: '100%' }}>
            <strong style={{ fontSize: '1.1rem' }}>Game over</strong>
            <span className="small muted">You finished with {points} points{myPlace ? `, #${myPlace} of ${room.count}` : ''}.</span>
          </div>
        )}
      </div>
      {live && <TimerBar left={waitingNext ? 0 : ck.left} per={ck.len || room.per} paused={ck.paused} lightning={ck.lightning} />}

      {/* One line kept free for the live pop-ups, so they never cover the number, the timer, the grid or the power-ups. */}
      <div className="featslot" aria-live="polite">{feat && <div key={feat.key} className="feat" data-testid="feat">{feat.text}</div>}</div>

      <div className="gridwrap">
        <Grid cells={grid.cells} start={room.start} scored={grid.scored} mine={last} bad={bad} pick={removable} onCell={live && (hand || erasing) ? tapCell : undefined} />
      </div>

      <div className="powers" data-testid="powers">
        {erasing ? (
          <>
            <span className="small grow" data-testid="erase-note">🧽 Tap one of your own numbers to clear it.</span>
            <button className="btn sm ghost" onClick={() => setErasing(false)} data-testid="erase-cancel">Cancel</button>
          </>
        ) : (
          <>
            <button
              className={`power dt ${armed ? 'on' : ''}`}
              disabled={!live || !hand || !powers.double}
              onClick={() => setArmed((a) => !a)}
              data-testid="pw-double"
              aria-pressed={armed}
            >
              <span className="ic">⚡</span>
              <span className="lbl">{armed ? 'Double on · tap to cancel' : 'Double Trouble'}</span>
              <span className="uses">{powers.double}/{POWER.double}</span>
            </button>
            <button className="power ec" disabled={!live || !powers.empty || !grid.cells.some((v, i) => v && !room.start[i] && !inScoredLine(grid.scored, i))} onClick={() => { setArmed(false); setErasing(true) }} data-testid="pw-empty">
              <span className="ic">🧽</span>
              <span className="lbl">Empty Cell</span>
              <span className="uses">{powers.empty}/{POWER.empty}</span>
            </button>
            <button className="power skip" disabled={!hand} onClick={skip} data-testid="skip">
              <span className="ic">⏭️</span>
              <span className="lbl">Skip</span>
            </button>
          </>
        )}
      </div>

      <div className="rankstrip small" data-testid="rank">
        {hidden ? (
          <span className="grow muted">🙈 {room.hiddenBy === 'host' ? 'Leaderboard hidden by the host' : `Leaderboard hidden for the final ${HIDE_LAST} numbers`}</span>
        ) : (
          <>
            <span className="myrank">
              {myPlace && (points > 0 || ended) ? <>#{myPlace}<span className="muted"> of {room.count}</span></> : <span className="muted">{grid?.moves || myPlace ? 'No lines yet' : 'Not ranked yet'}</span>}
              {rankFx && <i key={rankFx.key} className={`rankfx ${rankFx.up ? 'up' : 'down'}`}>{rankFx.up ? '▲' : '▼'}{rankFx.by}</i>}
            </span>
            <span className="tops grow">
              {top.map((r) => <span key={r.id} className={`top ${r.id === seat.pid ? 'me' : ''}`}>{r.place}. {r.name.startsWith('🤖') ? r.name : r.name.split(' ')[0]} {r.points}</span>)}
            </span>
          </>
        )}
        <button className="btn sm howto-btn" onClick={() => setTut(true)} data-testid="howto">▶ How</button>
      </div>
      {/* On a computer screen there is room beside the grid for the full top 10. */}
      <div className="sideboard card" data-testid="sideboard">
        <div className="tiny muted" style={{ fontWeight: 800, letterSpacing: '0.06em' }}>LEADERBOARD</div>
        {hidden ? (
          <span className="small muted">🙈 {room.hiddenBy === 'host' ? 'The host has hidden the leaderboard for now.' : `Hidden for the final ${HIDE_LAST} numbers.`} Keep going!</span>
        ) : (room.table || []).length === 0 ? (
          <span className="small muted">Scores show up here once the game starts.</span>
        ) : (
          (room.table || []).slice(0, 10).map((r) => (
            <div key={r.id} className={`sb-row ${r.id === seat.pid ? 'me' : ''}`}>
              <span className="sb-place">{r.points > 0 || ended ? r.place : '–'}</span>
              <span className="sb-name">{r.name}</span>
              <span className="sb-pts mono">{r.points}</span>
            </div>
          ))
        )}
        {!hidden && myPlace > 10 && (
          <div className="sb-row me"><span className="sb-place">{myPlace}</span><span className="sb-name">{seat.name}</span><span className="sb-pts mono">{points}</span></div>
        )}
      </div>
      {badges.length > 0 && <div className="badges tiny">{badges.map((k) => <span key={k} className="badge" title={ACHIEVEMENTS[k].rule}>{ACHIEVEMENTS[k].emoji} {ACHIEVEMENTS[k].name}</span>)}</div>}

      {pop === 'welcome' && (
        <Modal onClose={() => setPop(null)} testid="welcome">
          <div className="icon">🧩</div>
          <h2>You’re in, {seat.name}!</h2>
          <ul className="small" style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <li>Everyone gets the same number every {room.per / 1000} seconds. Tap an empty box to place it, or skip it.</li>
            <li>Rows must go up left to right, columns top to bottom. Once placed, a number stays.</li>
            <li>A full row or column is 50 points. Both with one number: 130.</li>
            <li>⚡ Double Trouble (once) doubles one move. 🧽 Empty Cell (twice) clears one of your numbers.</li>
          </ul>
          <div className="actions">
            <button className="btn ghost" onClick={() => { setPop(null); setTut(true) }}>▶ Watch how (1 min)</button>
            <button className="btn primary" onClick={() => setPop(null)} data-testid="welcome-ok">Got it</button>
          </div>
        </Modal>
      )}

      {pop === 'results' && final && !(final.demo && room.round !== final.round) && <Results room={{ ...room, demo: final.demo, table: final.table, count: final.count }} me={final.me} points={final.points} onClose={() => setPop(null)} />}
      {tut && <Tutorial onClose={() => setTut(false)} />}
    </div>
  )
}

function Results({ room, me, points, onClose }) {
  const shown = useReveal(true)
  const myPlace = me?.place
  const mine = shown >= 3 && myPlace && myPlace <= 3 && points > 0
  return (
    <Modal onClose={onClose} testid="results">
      {mine && <Confetti count={90} />}
      {room.demo && <p className="center small" style={{ margin: 0, fontWeight: 800 }}>🧪 Practice round: this one doesn’t count</p>}
      <h2>{!(room.table || []).some((r) => r.points > 0) ? 'Nobody scored this time' : shown < 3 ? 'And the winners are…' : myPlace === 1 ? 'You won! 🏆' : myPlace === 2 ? 'Second place!' : myPlace === 3 ? 'Third place!' : 'Time’s up!'}</h2>
      <Podium rows={room.table} shown={shown} />
      <p className="center muted small">You got {points} points{myPlace ? ` and came #${myPlace} of ${room.count}` : ''}.</p>
      <button className="btn primary block" onClick={onClose}>Close</button>
    </Modal>
  )
}
