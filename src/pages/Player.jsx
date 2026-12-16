import { useEffect, useMemo, useRef, useState } from 'react'
import { LIGHTNING, PLACES, lines, placesFor } from '../../lib/wingo.js'
import { load, navigate, playerKey, post, save, useRoom } from '../api.js'
import { Chip, Confetti, Grid, Logo, Modal, Spinner, TimerBar, buzz, ding, leaderOf, noteServerTime, useChange, useClock, useLightningSounds, useToasts } from '../ui.jsx'
import Tutorial from '../Tutorial.jsx'

const PING_MS = 20000

export default function Player({ code }) {
  const seat = useMemo(() => load(playerKey(code)), [code])
  const { room, error, offline, refresh } = useRoom(code, { enabled: !!seat })
  const [grid, setGrid] = useState(null)
  const [removed, setRemoved] = useState(false)
  const [pop, setPop] = useState(seat?.fresh ? 'welcome' : null)
  const [tut, setTut] = useState(false)
  const [bad, setBad] = useState(-1)
  const [drag, setDrag] = useState(null) // { x, y, from: 'tray' | cell }
  const [toast, toasts] = useToasts()
  const busy = useRef(false)
  const tray = useRef(null)
  const ck = useClock(room)

  useEffect(() => { if (!seat) navigate(`/join/${code}`) }, [seat, code])
  useEffect(() => { if (seat?.fresh) save(playerKey(code), { ...seat, fresh: false }) }, [seat, code])

  // My grid comes from the server; refetch it when a new game starts.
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
  // If the first try failed (no connection), keep trying until the grid arrives; and refresh it on coming back.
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
  const waitingNext = live && ck.n > cur.n // the timer moved on; the new number is on its way
  const myBox = live && grid ? grid.placed?.[cur.n] ?? -1 : -1
  const hand = live && grid && myBox < 0 ? cur.num : 0
  const spots = useMemo(() => (hand && grid ? placesFor(grid.cells, hand) : []), [hand, grid])
  const me = room?.table?.find((r) => r.id === seat?.pid)
  const points = grid ? lines(grid.cells).count : 0

  // A new number: ding and buzz. The last one: tell them if it didn't go in.
  useChange(cur?.n, (n, old) => {
    if (!n) return
    ding('call'); buzz(40)
    if (old && grid && grid.placed?.[old] == null && room.calls[old - 1]) toast(`${room.calls[old - 1]} wasn’t placed, so it’s skipped.`, '', '⏭️', 2600)
  })
  // Lightning round: a pop-up when it starts, ticking in the last 3 seconds of each number.
  useLightningSounds(ck, status === 'playing')
  useChange(ck.lightning, (z) => { if (z && !ck.over && status === 'playing') { toast(`Lightning round! The last ${LIGHTNING} numbers come every ${room.fast / 1000} seconds.`, 'warn', '⚡', 4500); buzz([80, 60, 80]) } })
  // Someone new takes the lead.
  const leader = leaderOf(room)
  useChange(leader?.id, (id, old) => {
    if (!id || old === undefined || status !== 'playing') return
    toast(id === seat.pid ? `You’re in the lead with ${leader.lines} points!` : `${leader.name} takes the lead with ${leader.lines} points.`, id === seat.pid ? 'good' : '', '👑', 3000)
  })
  // The timer says a new number is due: fetch it straight away instead of waiting for the next poll.
  useEffect(() => { if (room?.current && ck.n > room.current.n) refresh() }, [ck.n]) // eslint-disable-line react-hooks/exhaustive-deps
  useChange(status, (s) => {
    if (s === 'ended') { setPop('results'); ding('win') }
    if (s === 'playing') setPop(null)
  })

  async function place(cell) {
    if (!live || busy.current) return
    const n = cur.n
    const num = cur.num
    const before = grid
    const cells = grid.cells.slice()
    const was = grid.placed?.[n]
    if (was != null) cells[was] = 0
    if (cell >= 0) {
      if (cells[cell] || !placesFor(cells, num).includes(cell)) {
        setBad(cell); buzz(120); setTimeout(() => setBad(-1), 550)
        toast(cells[cell] ? 'That box is already filled.' : `${num} can’t go there. Rows go up →, columns go up ↓.`, 'bad', '🚫', 2600)
        return
      }
      cells[cell] = num
    }
    const placed = { ...grid.placed }
    if (cell >= 0) placed[n] = cell; else delete placed[n]
    const oldDone = lines(grid.cells)
    setGrid({ ...grid, cells, placed }) // show it straight away
    busy.current = true
    try {
      const r = await post({ action: 'place', code, pid: seat.pid, token: seat.token, n, cell })
      noteServerTime(r.now)
      setGrid({ ...r.grid, round: grid.round })
      if (r.gained > 0) {
        const nowDone = lines(r.grid.cells)
        const what = [...nowDone.rows.map((d, i) => d && !oldDone.rows[i] && `Row ${i + 1}`), ...nowDone.cols.map((d, i) => d && !oldDone.cols[i] && `Column ${i + 1}`)].filter(Boolean)
        toast(`+${r.gained} ${r.gained === 1 ? 'point' : 'points'}! ${what.join(' and ')} done.`, 'good', '🎉', 3200)
        ding('win'); buzz([60, 40, 60])
      }
    } catch (e) {
      setGrid(before)
      toast(e.message, 'bad', '⚠️', 3200)
    } finally { busy.current = false }
  }

  // Drag and drop with fingers or a mouse. A short press without moving counts as a tap.
  function startDrag(e, from) {
    if (!live) return
    if (from !== 'tray' && from !== myBox) return
    e.preventDefault()
    const sx = e.clientX
    const sy = e.clientY
    let moved = false
    const move = (ev) => {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 8) return
      moved = true
      setDrag({ x: ev.clientX, y: ev.clientY, from })
    }
    const up = (ev) => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', up)
      setDrag(null)
      if (!moved) { if (from !== 'tray') place(-1); return } // tap on my number: take it back
      const el = document.elementFromPoint(ev.clientX, ev.clientY)
      const target = el?.closest?.('[data-cell]')
      if (target) { const i = Number(target.dataset.cell); if (i !== from) place(i) }
      else if (el?.closest?.('[data-tray]') && from !== 'tray') place(-1)
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    addEventListener('pointercancel', up)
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
  const podium = (room.table || []).filter((r) => r.place && r.place <= 3)
  const myPlace = me?.place

  return (
    <div className="page fit wingo-player">
      {toasts}
      {offline && <div className="banner">Reconnecting… your moves are saved.</div>}
      <div className="row between">
        <Logo />
        <div className="row" style={{ gap: 6 }}>
          <span className="pill" data-testid="me-name">{seat.name}</span>
          <span className="pill good" data-testid="points">⭐ {points} {points === 1 ? 'point' : 'points'}</span>
        </div>
      </div>

      <div className={`card deal ${live && ck.lightning ? 'zap' : ''}`} ref={tray} data-tray>
        {status === 'lobby' && (
          <div className="col center" style={{ gap: 4, width: '100%' }}>
            <strong style={{ fontSize: '1.1rem' }}>Waiting for the host to start…</strong>
            <span className="small muted">👥 {room.table.length} in · {room.total} numbers · {room.per / 1000} s each{room.lightning ? ` · ⚡ last ${LIGHTNING} faster` : ''}</span>
          </div>
        )}
        {live && (
          <>
            <div className="col" style={{ gap: 2, alignItems: 'center', minWidth: 70 }}>
              <span className="tiny muted" style={{ fontWeight: 800 }}>{ck.lightning ? '⚡ FAST' : 'NUMBER'}</span>
              <strong className="mono" style={{ fontSize: '1.05rem' }} data-testid="deal-count">{cur.n} / {room.total}</strong>
            </div>
            <div className="grow col" style={{ gap: 6, alignItems: 'center' }}>
              {hand ? (
                <Chip n={cur.num} size={64} className={`hand ${drag?.from === 'tray' ? 'lifted' : ''}`} onPointerDown={(e) => startDrag(e, 'tray')} data-testid="hand" style={{ touchAction: 'none' }} />
              ) : (
                <span className="small" style={{ fontWeight: 700 }} data-testid="placed-note">✅ {cur.num} placed. Tap it to take it back, or drag it.</span>
              )}
              {hand && !spots.length && <span className="small warnline" data-testid="no-fit">No box fits {cur.num}. It’ll be skipped.</span>}
            </div>
            <div className="col" style={{ gap: 2, alignItems: 'center', minWidth: 70 }}>
              <span className="tiny muted" style={{ fontWeight: 800 }}>{ck.paused ? 'PAUSED' : 'TIME'}</span>
              <strong className="mono" style={{ fontSize: '1.3rem' }} data-testid="time-left">{ck.paused ? '⏸' : waitingNext ? 0 : Math.ceil(ck.left / 1000)}</strong>
            </div>
          </>
        )}
        {ended && (
          <div className="col center" style={{ gap: 2, width: '100%' }}>
            <strong style={{ fontSize: '1.1rem' }}>{myPlace && myPlace <= 3 ? `${PLACES[myPlace].medal} You’re ${myPlace === 1 ? 'the Full House' : PLACES[myPlace].name.toLowerCase()}!` : 'Game over'}</strong>
            <span className="small muted">You finished with {points} {points === 1 ? 'point' : 'points'}{myPlace ? `, #${myPlace} of ${room.table.length}` : ''}.</span>
          </div>
        )}
      </div>
      {live && <TimerBar left={waitingNext ? 0 : ck.left} per={ck.len || room.per} paused={ck.paused} lightning={ck.lightning} />}

      <div className="gridwrap">
        <Grid cells={drag && drag.from !== 'tray' ? grid.cells.map((v, i) => (i === drag.from ? 0 : v)) : grid.cells} start={room.start} hand={drag ? cur?.num : hand} mine={drag ? -1 : myBox} bad={bad} onCell={live && hand ? (i) => place(i) : undefined} onCellDown={live ? (e, i) => i === myBox && startDrag(e, i) : undefined} />
      </div>

      <div className="row between small">
        <span className="muted">{live ? 'Rows go up → · Columns go up ↓ · 1 point per full line' : me ? `Rank #${me.place ?? '–'} · ${room.table.length} players` : ''}</span>
        <button className="btn sm howto-btn" onClick={() => setTut(true)} data-testid="howto">▶ How to play</button>
      </div>

      {drag && <Chip n={cur.num} size={64} className="dragging" style={{ left: drag.x, top: drag.y }} />}

      {pop === 'welcome' && (
        <Modal onClose={() => setPop(null)} testid="welcome">
          <div className="icon">🧩</div>
          <h2>You’re in, {seat.name}!</h2>
          <ul className="small" style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <li>Everyone gets the same numbers, one at a time.</li>
            <li>Drag each number into an empty box, or tap a glowing box.</li>
            <li>Each row must go up left to right, and each column top to bottom.</li>
            <li>Every full row or column is 1 point. Most points when time runs out wins.</li>
          </ul>
          <div className="actions">
            <button className="btn ghost" onClick={() => { setPop(null); setTut(true) }}>▶ Watch how (1 min)</button>
            <button className="btn primary" onClick={() => setPop(null)} data-testid="welcome-ok">Got it</button>
          </div>
        </Modal>
      )}

      {pop === 'results' && (
        <Modal onClose={() => setPop(null)} testid="results">
          {myPlace && myPlace <= 3 && <Confetti count={90} />}
          <div className="icon">{myPlace && myPlace <= 3 ? PLACES[myPlace].emoji : '🏁'}</div>
          <h2>{myPlace === 1 ? 'Full House! You won!' : myPlace === 2 ? 'Second place!' : myPlace === 3 ? 'Third place!' : 'Time’s up!'}</h2>
          <p className="center muted">You got {points} {points === 1 ? 'point' : 'points'}{myPlace ? ` and came #${myPlace}` : ''}.</p>
          <ol className="list podium-list">
            {podium.map((r) => <li key={r.id}><span>{PLACES[r.place].medal}</span><strong className="grow">{r.name}</strong><span className="pill">{r.lines} pts</span></li>)}
            {!podium.length && <li>Nobody finished a line this time.</li>}
          </ol>
          <button className="btn primary block" onClick={() => setPop(null)}>Close</button>
        </Modal>
      )}
      {tut && <Tutorial onClose={() => setTut(false)} />}
    </div>
  )
}
