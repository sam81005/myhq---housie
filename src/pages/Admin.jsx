import { useEffect, useState } from 'react'
import { ACHIEVEMENTS, HIDE_LAST, PLACES, POWER, gameLength, mmss } from '../../lib/wingo.js'
import { adminKeyFor, load, navigate, playerLink, post, save, screenLink, useRoom } from '../api.js'
import { Chip, Confirm, CopyButton, Dealt, Grid, Logo, Modal, Spinner, TimerBar, ding, speak, useChange, useClock, useFeatured, useToasts } from '../ui.jsx'
import { Settings } from './Host.jsx'

export default function Admin({ code }) {
  const [key, setKey] = useState(() => {
    const fromHash = new URLSearchParams(location.hash.slice(1)).get('k')
    if (fromHash) { save(adminKeyFor(code), fromHash); history.replaceState(null, '', location.pathname); return fromHash }
    return load(adminKeyFor(code))
  })
  if (!key) return <AdminLogin code={code} onKey={(k) => { save(adminKeyFor(code), k); setKey(k) }} />
  return <AdminRoom code={code} adminKey={key} onBadKey={() => { save(adminKeyFor(code), null); setKey(null) }} />
}

function AdminLogin({ code, onKey }) {
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <div className="page" style={{ paddingTop: '12vh' }}>
      <Logo />
      <form className="card col" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError('')
        try { onKey((await post({ action: 'adminLogin', code, pin })).adminKey) } catch (err) { setError(err.message); setBusy(false) }
      }}>
        <h2>Host controls for room {code}</h2>
        <label className="field">Host PIN<input className="input" type="password" value={pin} onChange={(e) => setPin(e.target.value)} data-testid="admin-pin" /></label>
        {error && <div className="error" role="alert">{error}</div>}
        <button className="btn primary block" disabled={busy || !pin} data-testid="admin-login">Open host controls</button>
      </form>
    </div>
  )
}

function AdminRoom({ code, adminKey, onBadKey }) {
  const { room, error, offline, refresh } = useRoom(code, { key: adminKey, every: 1000 })
  const [toast, toasts] = useToasts()
  const [busy, setBusy] = useState(false)
  const [voice, setVoice] = useState(false)
  const [view, setView] = useState(null) // player id whose grid is open
  const [ask, setAsk] = useState(null)
  const [filter, setFilter] = useState('')
  const [next, setNext] = useState(null) // new-game settings { per, total }
  const ck = useClock(room)
  const feat = useFeatured(room)

  useEffect(() => { if (error && /admin link/i.test(error)) onBadKey() }, [error]) // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (body, okText) => {
    setBusy(true)
    try {
      const res = await post({ ...body, code, key: adminKey })
      if (okText) toast(okText, 'good', '✅')
      refresh()
      return res
    } catch (e) {
      toast(e.message, 'bad', '⚠️')
      refresh()
      return null
    } finally { setBusy(false) }
  }

  useChange(room?.current?.n, (n) => { if (n && voice) speak(room.current.num) })
  useChange(room?.status, (s) => { if (s === 'ended') ding('win') })
  useChange(room?.perfect?.name, (name) => { if (name) toast(`${name} filled the whole grid! The game ends after this number.`, 'good', '🏆', 8000) })

  if (room === undefined) return <Spinner label="Opening host controls…" offline={offline} error={error} onRetry={refresh} />
  if (!room) return <div className="page center" style={{ paddingTop: '20vh' }}><h2>Room not found</h2><p className="muted">{error}</p><button className="btn" onClick={() => navigate('/host')}>Back</button></div>

  const status = room.status
  const playing = status === 'playing' && !ck.over
  const ended = status === 'ended' || (status === 'playing' && ck.over)
  const live = room.players.filter((p) => !p.removed)
  const onlineCut = Date.now() - 70000
  const online = live.filter((p) => (room.seen[p.id] ?? p.joinedAt) > onlineCut).length
  const byId = Object.fromEntries(room.table.map((r) => [r.id, r]))
  const sorted = [...room.table, ...room.players.filter((p) => p.removed && !p.bot).map((p) => ({ id: p.id, name: p.name, removed: true, points: 0 }))]
  const shown = sorted.filter((p) => p.name.toLowerCase().includes(filter.toLowerCase()))
  const viewed = view && room.players.find((p) => p.id === view)
  const cur = room.current

  return (
    <div className="admin-fit">
      {toasts}
      {offline && <div className="banner" data-testid="admin-offline">Connection lost. Retrying… <span className="small" style={{ fontWeight: 600 }}>({error || "no answer"})</span></div>}
      <div className="admin-top">
        <Logo />
        <span className="pill">{room.title}</span>
        <span className="pill">Game {room.round}</span>
        <span className="pill" title="Seconds per number × numbers dealt">⏱ {room.per / 1000} s × {room.total}{room.lightning ? ` · ⚡ last 5 at ${room.fast / 1000} s` : ''}</span>
        {room.demo && <span className="pill warn" data-testid="admin-demo" title="Doesn't count. Press New game afterwards for the real one.">🧪 Practice round</span>}
        <span className={`pill ${playing ? 'good' : ended ? 'bad' : 'warn'}`} data-testid="admin-status">{status === 'lobby' ? 'Waiting to start' : ended ? 'Ended' : ck.paused ? 'Paused' : 'Playing'}</span>
        <span className="grow" />
        <button className={`btn sm ${room.locked ? 'accent' : ''}`} onClick={() => act({ action: 'lock', locked: !room.locked }, room.locked ? 'Room unlocked: new players can join' : 'Room locked: no new players can join')} disabled={busy} data-testid="lock-room" title="Stop new players (and bots) joining once everyone is in">
          {room.locked ? '🔒 Locked · Unlock' : '🔓 Lock room'}
        </button>
        <CopyButton label="Copy player link" url={playerLink(room.code)} testid="player-link" />
        <a className="btn sm" href={screenLink(room.code)} target="_blank" rel="noreferrer" data-testid="screen-link">🖥️ Open presenter screen</a>
        <a className="btn sm ghost" href="/how-to" target="_blank" rel="noreferrer">▶ How-to video</a>
        <span className="muted small">Room</span>
        <span style={{ fontSize: '1.9rem', fontWeight: 900, letterSpacing: '0.15em', color: 'var(--accent)', lineHeight: 1 }} data-testid="admin-code">{room.code}</span>
      </div>

      <div className="admin-body">
        <div className="admin-main">
          <div className="card row wrap" style={{ gap: 16, padding: 14, flex: 'none' }}>
            <div className="lastcall grow">
              {status === 'lobby' && <div className="muted" style={{ fontWeight: 700 }}>{live.length} {live.length === 1 ? 'player has' : 'players have'} joined. Press <b>Start game</b> when everyone’s in. Numbers then come every {room.per / 1000} seconds on their own{room.lightning ? `, and the last 5 every ${room.fast / 1000} seconds` : ''}, about {mmss(gameLength(room.per, room.total, room.lightning))} in all.</div>}
              {playing && cur && (
                <>
                  <Chip key={cur.n} n={cur.num} size={96} className="pop" />
                  <div className="col grow" style={{ gap: 6 }}>
                    <div className="tiny muted" style={{ fontWeight: 800, textTransform: 'uppercase' }}>Number {cur.n} of {room.total}{ck.lightning ? ' · ⚡ lightning round' : ''}{ck.paused ? ' · paused' : ''}</div>
                    <div className="row" style={{ gap: 10 }}>
                      <span style={{ fontSize: '2.4rem', fontWeight: 900, lineHeight: 1 }} data-testid="admin-current">{cur.num}</span>
                      <span className="mono" style={{ fontSize: '1.4rem', fontWeight: 800 }} data-testid="admin-left">{ck.paused ? '⏸' : `${Math.ceil(ck.left / 1000)}s`}</span>
                      <span className="muted small">· game ends in {mmss(ck.gameLeft)}</span>
                    </div>
                    <TimerBar left={ck.left} per={ck.len || room.per} paused={ck.paused} lightning={ck.lightning} />
                  </div>
                </>
              )}
              {ended && <div style={{ fontWeight: 800, fontSize: '1.2rem' }}>🏁 Game over. {room.table[0]?.place ? `${room.table[0].name} won with ${room.table[0].points} points.` : 'Nobody played this time.'}</div>}
            </div>
            <div className="col" style={{ minWidth: 230, gap: 8 }}>
              {status === 'lobby' && <button className="btn primary big" onClick={() => act({ action: 'start' }, 'Game started. Numbers come on their own now.')} disabled={busy} data-testid="start">▶️ Start game</button>}
              {playing && (
                <>
                  <button className="btn" onClick={() => act({ action: ck.paused ? 'resume' : 'pause' }, ck.paused ? 'Timer running again' : 'Timer paused for everyone')} disabled={busy} data-testid="pause">{ck.paused ? '▶️ Resume timer' : '⏸ Pause timer'}</button>
                  <button className="btn" onClick={() => act({ action: 'skip' })} disabled={busy || cur?.n >= room.endN} data-testid="skip" title="Everyone has placed it? Deal the next number now">⏭ Next number now</button>
                  <button className="btn bad" onClick={() => setAsk({ kind: 'end' })} disabled={busy} data-testid="end-game">🏁 End game</button>
                </>
              )}
              {ended && !room.demo && <button className="btn primary big" onClick={() => setNext({ per: room.per / 1000, total: room.planned, lightning: room.lightning })} disabled={busy} data-testid="new-game">🔄 New game</button>}
              {ended && room.demo && <button className="btn primary big" onClick={() => act({ action: 'newRound' }, 'Real game ready: scores reset, bots gone. Press Start game.')} disabled={busy} data-testid="demo-done">✅ Done practising: set up the real game</button>}
              {status === 'lobby' && !room.demo && <button className="btn sm ghost" onClick={() => setNext({ per: room.per / 1000, total: room.planned, lightning: room.lightning })} disabled={busy} data-testid="change-settings">⚙️ Change timing</button>}
              {status === 'lobby' && !room.demo && <button className="btn sm" onClick={() => act({ action: 'demo' }, 'Practice round ready: 15 numbers, 8 s each, with 6 bots. Press Start game.')} disabled={busy} data-testid="demo" title="A short round that doesn't count, with 6 bots playing so everyone sees the scores move">🧪 Practice round first</button>}
              {status === 'lobby' && room.demo && <button className="btn sm ghost" onClick={() => act({ action: 'newRound' }, 'Practice cancelled. Real game ready.')} disabled={busy} data-testid="demo-cancel">✕ Skip the practice round</button>}
              <label className="row tiny" style={{ gap: 6 }}><input type="checkbox" checked={voice} onChange={(e) => setVoice(e.target.checked)} /> Read numbers aloud here</label>
            </div>
          </div>

          <div className="card fillcard">
            <div className="row between" style={{ marginBottom: 8 }}>
              <h2 style={{ margin: 0 }}>Numbers dealt <span className="muted small" data-testid="admin-count">{room.calls.length}/{room.total}</span></h2>
              <span className="small muted">Everyone gets the same numbers in the same order.</span>
            </div>
            <Dealt calls={room.calls} max={60} />
            <div className="row" style={{ gap: 16, marginTop: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <div className="col" style={{ gap: 6 }}>
                <span className="small muted" style={{ fontWeight: 700 }}>Starting grid (same for everyone)</span>
                <div style={{ width: 220 }}><Grid cells={room.start} start={room.start} small testid="start-grid" /></div>
              </div>
              <div className="col grow small muted" style={{ gap: 6, minWidth: 220 }}>
                <b style={{ color: 'var(--text)' }}>How it’s scored</b>
                <span>Full row or column: 50. Both with one number: 130. ⚡ Double Trouble doubles one move (260).</span>
                <span>Bonuses: 🐦 Early Bird +20 (a line in the first 10 numbers), 🎩 Hat-trick +30 (3 lines), 🧠 Mastermind +50 (5 lines), 🛡️ Untouched +30 (3+ lines, no Empty Cell).</span>
                <span>You choose when players see the leaderboard (Show, Hide, or hide for the last {HIDE_LAST} numbers). You always see it.</span>
                <span>Ties: more lines, then more double-line moves, then fewer power-ups, then who got there first.</span>
              </div>
            </div>
          </div>
        </div>

        <div className="admin-side">
          <div className="card" style={{ padding: 12, flex: 'none' }}>
            <h2 style={{ marginBottom: 6 }}>🔥 Live scores</h2>
            {feat && <div className="feat" style={{ marginBottom: 6 }} data-testid="admin-feat">Pop-up on every phone: {feat.text}</div>}
            {room.events?.length ? (
              <ul className="list compact" data-testid="admin-shouts">
                {room.events.slice(0, 5).map((x) => <li key={`${x.id}-${x.at}`}><span className="grow"><b>{x.name}</b></span><span className="small" style={{ fontWeight: 800, color: '#ffe39a' }}>{x.labels.join(' · ')}</span></li>)}
              </ul>
            ) : <p className="small muted" style={{ margin: 0 }}>Every score shows up here as it happens.</p>}
          </div>
          <div className="card fillcard" style={{ padding: 12 }}>
            <div className="row between" style={{ marginBottom: 6 }}>
              <h2 style={{ margin: 0 }}>Leaderboard <span data-testid="admin-player-count">{live.length}</span>{room.hidden && <span className="pill warn" style={{ marginLeft: 6 }} title="Players can't see the leaderboard right now">🙈 hidden from players</span>}</h2>
              <span className="small muted"><span className="dot on" /> {online} online</span>
            </div>
            <div className="row seg" style={{ gap: 4, marginBottom: 6, flex: 'none' }} data-testid="board-control">
              <span className="tiny muted" style={{ fontWeight: 800, marginRight: 4 }}>PLAYERS SEE IT</span>
              {[['shown', '👀 Show'], ['hidden', '🙈 Hide'], ['auto', `⏳ Hide last ${HIDE_LAST}`]].map(([v, label]) => (
                <button key={v} className={`btn sm ${(room.board || 'auto') === v ? 'accent' : 'ghost'}`} disabled={busy} data-testid={`board-${v}`} aria-pressed={(room.board || 'auto') === v}
                  onClick={() => act({ action: 'board', board: v }, v === 'shown' ? 'Leaderboard showing on every phone and the big screen' : v === 'hidden' ? 'Leaderboard hidden until the game ends' : `Leaderboard shows until the last ${HIDE_LAST} numbers`)}>{label}</button>
              ))}
            </div>
            <input className="input" style={{ padding: '6px 10px', fontSize: '0.9rem', marginBottom: 6, flex: 'none' }} placeholder="Search names" value={filter} onChange={(e) => setFilter(e.target.value)} />
            <ul className="list compact inner-scroll" data-testid="admin-players">
              {shown.map((p) => (
                <li key={p.id} className={p.removed ? 'removed' : ''} data-testid={`player-${p.name}`}>
                  <span className="mono" style={{ width: 28, fontWeight: 800 }}>{p.removed ? '' : p.place && p.place <= 3 ? PLACES[p.place].medal : p.place ? `#${p.place}` : '–'}</span>
                  <span className={`dot ${!p.removed && (room.seen[p.id] ?? 0) > onlineCut ? 'on' : ''}`} />
                  <span className="grow" style={{ fontWeight: 600 }}>{p.name}</span>
                  {!p.removed && <span className="tiny muted" title="lines · power-ups used">{p.lines}▦{p.powers ? ` · ${p.powers}⚡` : ''}</span>}
                  {!p.removed && <span className="pill" data-testid={`points-${p.name}`}>{p.points}</span>}
                  {!p.removed && <button className="btn sm" onClick={() => setView(p.id)} data-testid={`grid-${p.name}`}>Grid</button>}
                  {!p.removed && <button className="btn sm ghost" title="Same person on a new phone or browser: get a one-time rejoin code" onClick={async () => { const r = await act({ action: 'newPhone', pid: p.id }); if (r) setAsk({ kind: 'moveCode', name: r.name, code: r.moveCode }) }} disabled={busy} data-testid={`newphone-${p.name}`}>📱</button>}
                  {p.removed
                    ? <button className="btn sm ghost" onClick={() => act({ action: 'restore', pid: p.id }, `${p.name} can play again`)} disabled={busy}>Add back</button>
                    : <button className="btn sm bad" onClick={() => setAsk({ kind: 'remove', pid: p.id, name: p.name })} disabled={busy} data-testid={`remove-${p.name}`}>✕</button>}
                </li>
              ))}
              {!shown.length && <li className="muted small">{room.players.length ? 'No match.' : 'No players yet. Share the player link and room code.'}</li>}
            </ul>
          </div>
        </div>
      </div>

      {viewed && (
        <Modal onClose={() => setView(null)} testid="grid-view">
          <h2>{viewed.name}’s grid</h2>
          <p className="center muted" style={{ margin: 0 }}>{byId[viewed.id]?.points ?? 0} points · {byId[viewed.id]?.lines ?? 0} lines{byId[viewed.id]?.place ? ` · #${byId[viewed.id].place}` : ''}</p>
          <div style={{ width: 'min(320px, 100%)', margin: '0 auto' }}>
            <Grid cells={room.grids[viewed.id]?.cells ?? room.start} start={room.start} scored={room.grids[viewed.id]?.scored} testid="viewed-grid" />
          </div>
          <p className="tiny muted center" style={{ margin: 0 }}>
            ⚡ Double Trouble {room.grids[viewed.id]?.powers?.double ?? POWER.double} left · 🧽 Empty Cell {room.grids[viewed.id]?.powers?.empty ?? POWER.empty} left
            {Object.keys(room.grids[viewed.id]?.ach || {}).map((k) => ACHIEVEMENTS[k] && ` · ${ACHIEVEMENTS[k].emoji} ${ACHIEVEMENTS[k].name}`)}
          </p>
          <button className="btn primary block" onClick={() => setView(null)}>Close</button>
        </Modal>
      )}
      {ask?.kind === 'remove' && (
        <Confirm icon="🚪" title={`Remove ${ask.name}?`} yes="Remove" danger busy={busy} onNo={() => setAsk(null)}
          onYes={async () => { await act({ action: 'remove', pid: ask.pid }, `${ask.name} was removed`); setAsk(null) }}>
          They’ll see a “you’ve been removed” screen, can’t move numbers and drop off the leaderboard. You can add them back.
        </Confirm>
      )}
      {ask?.kind === 'moveCode' && (
        <Modal onClose={() => setAsk(null)} testid="move-code">
          <div className="icon">📱</div>
          <h2>Rejoin code for {ask.name}</h2>
          <div className="center" style={{ fontSize: '3.4rem', fontWeight: 900, letterSpacing: '0.2em', color: 'var(--accent)' }}>{ask.code}</div>
          <p className="muted center">Tell {ask.name} to join with the same name and room code, then type this code. They keep their grid and points, and their old phone stops working. The code works once, for 10 minutes.</p>
          <button className="btn primary block" onClick={() => setAsk(null)}>Done</button>
        </Modal>
      )}
      {ask?.kind === 'end' && (
        <Confirm icon="🏁" title="End the game now?" yes="End & show results" danger busy={busy} onNo={() => setAsk(null)}
          onYes={async () => { await act({ action: 'end' }, 'Game ended. Results are on every screen.'); setAsk(null) }}>
          Numbers stop and everyone sees the winners from the points they have now. This can’t be undone, but you can start a new game.
        </Confirm>
      )}
      {next && (
        <Modal onClose={() => setNext(null)} testid="new-game-modal">
          <div className="icon">{status === 'lobby' ? '⚙️' : '🔄'}</div>
          <h2>{status === 'lobby' ? 'Change the timing' : 'Start a new game?'}</h2>
          <p className="muted center">{status === 'lobby' ? 'This also deals a fresh starting grid.' : 'Same room code and players. Everyone gets a fresh grid and the points reset.'}</p>
          <Settings per={next.per} setPer={(per) => setNext((x) => ({ ...x, per }))} total={next.total} setTotal={(total) => setNext((x) => ({ ...x, total }))} lightning={next.lightning} setLightning={(lightning) => setNext((x) => ({ ...x, lightning }))} />
          <div className="actions">
            <button className="btn ghost" onClick={() => setNext(null)}>Cancel</button>
            <button className="btn primary" disabled={busy} data-testid="confirm-new-game"
              onClick={async () => { const r = await act({ action: 'newRound', per: next.per, total: next.total, lightning: next.lightning }, status === 'lobby' ? 'Timing saved.' : 'New game ready. Press Start game.'); if (r) setNext(null) }}>{status === 'lobby' ? 'Save' : 'Start new game'}</button>
          </div>
        </Modal>
      )}
    </div>
  )
}
