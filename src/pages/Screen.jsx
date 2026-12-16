import { useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { LIGHTNING, PLACES, gameLength, mmss } from '../../lib/wingo.js'
import { playerLink, useRoom } from '../api.js'
import { Chip, Confetti, Dealt, Grid, Spinner, TimerBar, ding, leaderOf, speak, useChange, useClock, useLightningSounds, useShoutouts } from '../ui.jsx'
import Tutorial from '../Tutorial.jsx'

/** The big screen to share on Zoom or a projector. Read-only: anyone with the link sees the same. */
export default function Screen({ code }) {
  const { room, error, offline, refresh } = useRoom(code, { every: 1000 })
  const [voice, setVoice] = useState(false)
  const [tut, setTut] = useState(false)
  const ck = useClock(room)
  const shouts = useShoutouts(room, 7000)
  const leader = leaderOf(room)
  useLightningSounds(ck, room?.status === 'playing')
  useChange(ck.lightning, (z) => { if (z && voice && !ck.over) speak('Lightning round! The last five numbers come fast.') })
  useChange(shouts[0]?.key, () => { if (shouts[0]) ding('call') })

  useChange(room?.current?.n, (n) => { if (n && voice) speak(room.current.num) })
  useChange(room?.status, (s) => { if (s === 'ended') ding('win') })
  useChange(ck.n, (n) => { if (room?.current && n > room.current.n) refresh() })

  if (room === undefined) return <Spinner offline={offline} error={error} onRetry={refresh} />
  if (!room) return <div className="page center" style={{ paddingTop: '30vh' }}><h2>Room not found</h2><p className="muted">{error}</p></div>

  const live = room.players.filter((p) => !p.removed)
  const link = playerLink(room.code)
  const shortLink = link.replace(/^https?:\/\//, '')
  const big = { fontSize: 'clamp(1.1rem, 1.8vw, 2.2rem)', fontWeight: 700 }

  const voiceBtn = (
    <button className="btn sm ghost" onClick={() => { const v = !voice; setVoice(v); if (v && room.current) speak(room.current.num) }} title="Read numbers aloud through this computer's speakers">
      {voice ? '🔊 Voice on' : '🔈 Read numbers aloud'}
    </button>
  )

  if (room.status === 'lobby') {
    return (
      <div className="screen" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
        {offline && <div className="banner">Reconnecting…</div>}
        <div style={{ fontSize: 'clamp(3rem, 7vw, 8rem)' }}>🧩</div>
        <h1 style={{ fontSize: 'clamp(2.5rem, 5vw, 6rem)' }}>{room.title}</h1>
        <p className="muted" style={{ ...big, margin: 0 }}>Scan the code or open the link, type your name and this room code:</p>
        <div className="row" style={{ gap: '3vw' }}>
          <div style={{ background: '#fff', padding: 14, borderRadius: 18, lineHeight: 0 }}><QRCodeSVG value={link} size={220} /></div>
          <div className="col" style={{ gap: 8 }}>
            <span style={{ fontSize: 'clamp(4rem, 10vw, 11rem)', fontWeight: 900, letterSpacing: '0.15em', color: 'var(--accent)', lineHeight: 1 }} data-testid="screen-code">{room.code}</span>
            <span style={{ fontSize: 'clamp(1rem, 1.6vw, 2rem)', fontWeight: 700 }}>{shortLink}</span>
          </div>
        </div>
        <div style={{ fontSize: 'clamp(1.2rem, 2vw, 2.4rem)', fontWeight: 800 }} data-testid="screen-players">👥 {live.length} {live.length === 1 ? 'player' : 'players'} in{room.locked ? ' · 🔒 room locked' : ''}</div>
        <div className="muted" style={big}>{room.total} numbers · {room.per / 1000} seconds each{room.lightning ? ` · ⚡ last ${LIGHTNING} in ${room.fast / 1000} s` : ''} · about {mmss(gameLength(room.per, room.total, room.lightning))}</div>
        <div className="lobby-names">{live.slice(-40).map((p) => <span key={p.id}>{p.name}</span>)}</div>
        <div className="row" style={{ position: 'fixed', bottom: 16, right: 16 }}>
          <button className="btn sm howto-btn" onClick={() => setTut(true)} data-testid="howto">▶ Play how-to video</button>
          {voiceBtn}
        </div>
        {tut && <Tutorial big onClose={() => setTut(false)} />}
      </div>
    )
  }

  const table = room.table || []
  if (room.status === 'ended') {
    const podium = [1, 2, 3].map((pl) => ({ pl, rows: table.filter((r) => r.place === pl) })).filter((x) => x.rows.length)
    return (
      <div className="screen" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center' }} data-testid="screen-results">
        <Confetti count={120} />
        <div style={{ fontSize: 'clamp(3rem, 6vw, 7rem)' }}>🏆</div>
        <h1 style={{ fontSize: 'clamp(2.5rem, 5vw, 6rem)' }}>{room.title} winners</h1>
        <div className="col" style={{ width: 'min(1100px, 90vw)', gap: '1.2vh' }}>
          {podium.map(({ pl, rows }) => (
            <div key={pl} className="row" style={{ background: 'var(--surface)', border: `2px solid ${PLACES[pl].color}`, borderRadius: 18, padding: '1.4vh 2vw', fontSize: 'clamp(1.2rem, 2.4vw, 3rem)' }}>
              <span>{PLACES[pl].emoji}</span>
              <span style={{ textAlign: 'left', fontWeight: 700, minWidth: '22vw' }}>{PLACES[pl].name}</span>
              <b className="grow" style={{ color: 'var(--accent)', textAlign: 'left' }}>{rows.map((r) => r.name).join(' & ')}</b>
              <span className="pill" style={{ fontSize: 'clamp(1rem, 1.6vw, 2rem)' }}>{rows[0].lines} points</span>
            </div>
          ))}
          {!podium.length && <div style={big}>Nobody finished a row or column this time.</div>}
        </div>
      </div>
    )
  }

  const cur = room.current
  return (
    <div className={`screen ${ck.lightning ? 'zapmode' : ''}`}>
      {offline && <div className="banner">Reconnecting…</div>}
      <div className="shouts" data-testid="screen-shouts">
        {shouts.slice(0, 3).map((x) => <div key={x.key} className="shout">🔥 <b>{x.name}</b> finished {x.what}! <span className="pill">{x.lines} {x.lines === 1 ? "point" : "points"}</span></div>)}
      </div>
      <div className="top">
        <div className="grow col" style={{ gap: 2 }}>
          <span className="title display">🧩 {room.title}</span>
          <span className="muted" style={{ fontSize: 'clamp(0.9rem, 1.2vw, 1.5rem)', fontWeight: 700 }}>Game {room.round} · 👥 {live.length} players · game ends in {mmss(ck.gameLeft)}</span>
        </div>
        {voiceBtn}
        <div className="joinbox">
          <div style={{ background: '#fff', padding: 6, borderRadius: 10, lineHeight: 0 }}><QRCodeSVG value={link} size={88} /></div>
          <div className="col" style={{ gap: 2 }}>
            <span className="muted" style={{ fontWeight: 700, fontSize: 'clamp(0.8rem, 1vw, 1.2rem)' }}>Join at {shortLink.replace(/\/join\/.*/, '')}</span>
            <span className="code" data-testid="screen-code">{room.code}</span>
          </div>
        </div>
      </div>

      <div className="main">
        <div className="stage">
          {room.perfect && <div className="claiming">🏆 {room.perfect.name} filled the whole grid! Last number…</div>}
          {ck.lightning && <div className="zap-banner" data-testid="screen-lightning">⚡ LIGHTNING ROUND · {room.endN - cur.n + 1} left · {room.fast / 1000} s each</div>}
          {cur ? (
            <>
              <div className="muted" style={{ fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.15em', fontSize: 'clamp(0.9rem, 1.3vw, 1.6rem)' }}>Number {cur.n} of {room.total}</div>
              <Chip key={cur.n} n={cur.num} size={0} className="bigball pop" data-testid="screen-current" />
              <div style={{ width: '70%' }}><TimerBar left={ck.left} per={ck.len || room.per} paused={ck.paused} lightning={ck.lightning} /></div>
              <div className="saying mono">{ck.paused ? '⏸ Paused' : `${Math.ceil(ck.left / 1000)} seconds to place it`}</div>
            </>
          ) : <div className="saying">Get ready…</div>}
          <div style={{ width: '100%' }}><Dealt calls={room.calls.slice(0, -1)} max={24} /></div>
        </div>
        <div className="col" style={{ gap: '1.5vh' }}>
          <div className="card fillcard" style={{ padding: '1.5vh 1.2vw' }}>
            <h2 style={{ fontSize: 'clamp(1.1rem, 1.8vw, 2.2rem)', marginBottom: '1vh' }}>Leaderboard{leader ? <span className="muted" style={{ fontSize: '0.6em', marginLeft: 10 }}>👑 {leader.name} leads</span> : null}</h2>
            <ol className="list board-list inner-scroll" data-testid="screen-board">
              {table.slice(0, 10).map((r) => (
                <li key={r.id}>
                  <span className="mono" style={{ width: '3.2vw', fontWeight: 900 }}>{r.place && r.place <= 3 ? PLACES[r.place].medal : r.place ? `#${r.place}` : '–'}</span>
                  <strong className="grow">{r.name}</strong>
                  <span className="pill">{r.lines} pts</span>
                </li>
              ))}
              {!table.length && <li className="muted">No players yet.</li>}
            </ol>
          </div>
          <div className="rules-strip">
            <span>Rows go up →</span><span>Columns go up ↓</span><span>1 point per full row or column</span><span>Most points wins 🏠</span>
          </div>
          <div className="row" style={{ gap: '1.5vw', alignItems: 'center' }}>
            <div style={{ width: 'min(22vh, 14vw)' }}><Grid cells={room.start} start={room.start} small testid="screen-start" /></div>
            <span className="muted" style={{ fontSize: 'clamp(0.9rem, 1.3vw, 1.6rem)', fontWeight: 700, textAlign: 'left' }}>Everyone started with this grid and gets the same numbers.</span>
          </div>
        </div>
      </div>
    </div>
  )
}
