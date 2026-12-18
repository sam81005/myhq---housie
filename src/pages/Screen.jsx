import { useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { HIDE_LAST, LIGHTNING, PLACES, gameLength, mmss } from '../../lib/wingo.js'
import { playerLink, useRoom } from '../api.js'
import { Chip, Confetti, Dealt, Grid, Podium, Spinner, TimerBar, ding, leaderOf, speak, useChange, useClock, useFeatured, useLightningSounds, useReveal } from '../ui.jsx'
import Tutorial from '../Tutorial.jsx'

/** The big screen to share on Zoom or a projector. Read-only: anyone with the link sees the same. */
export default function Screen({ code }) {
  const hint = useRef(null)
  const { room, error, offline, refresh } = useRoom(code, { every: 1000, hint })
  const [voice, setVoice] = useState(false)
  const [tut, setTut] = useState(false)
  const ck = useClock(room)
  hint.current = () => (room?.status === 'playing' ? ck.n : 0)
  const feat = useFeatured(room)
  const leader = leaderOf(room)
  const shown = useReveal(room?.status === 'ended', 2200)
  useLightningSounds(ck, room?.status === 'playing')
  useChange(ck.lightning, (z) => { if (z && voice && !ck.over) speak('Lightning round! The last five numbers come fast.') })
  useChange(feat?.key, () => { if (feat) ding('call') })
  useChange(shown, (k) => { if (k) ding(k === 3 ? 'win' : 'call'); if (voice && k) { const r = (room.table || []).find((x) => x.place === 4 - k); if (r) speak(`${k === 3 ? 'And the winner is' : k === 2 ? 'Second place' : 'Third place'}: ${r.name}, with ${r.points} points.`) } })

  useChange(room?.current?.n, (n) => { if (n && voice) speak(room.current.num) })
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
    return (
      <div className="screen" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center' }} data-testid="screen-results">
        {shown >= 3 && <Confetti count={140} />}
        <h1 style={{ fontSize: 'clamp(2.5rem, 5vw, 6rem)' }}>{shown < 3 ? 'And the winners are…' : `🏆 ${room.title} winners`}</h1>
        <div style={{ width: 'min(1100px, 90vw)' }}><Podium rows={table} shown={shown} /></div>
        {shown >= 3 && !table.some((r) => r.place) && <div style={big}>Nobody played this time.</div>}
        <div className="row" style={{ position: 'fixed', bottom: 16, right: 16 }}>{voiceBtn}</div>
      </div>
    )
  }

  const cur = room.current
  return (
    <div className={`screen ${ck.lightning ? 'zapmode' : ''}`}>
      {offline && <div className="banner">Reconnecting…</div>}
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
          {feat && <div key={feat.key} className="featbig" data-testid="screen-feat">{feat.text}</div>}
        </div>
        <div className="col" style={{ gap: '1.5vh' }}>
          <div className="card fillcard" style={{ padding: '1.5vh 1.2vw' }}>
            <h2 style={{ fontSize: 'clamp(1.1rem, 1.8vw, 2.2rem)', marginBottom: '1vh' }}>{room.demo ? '🧪 Practice · ' : ''}Leaderboard{leader ? <span className="muted" style={{ fontSize: '0.6em', marginLeft: 10 }}>👑 {leader.name} leads</span> : null}</h2>
            {room.hidden ? (
              <div className="col center" style={{ gap: '1vh', padding: '4vh 1vw' }} data-testid="screen-hidden">
                <div style={{ fontSize: 'clamp(2.5rem, 5vw, 6rem)' }}>🙈</div>
                <div style={big}>{room.hiddenBy === 'host' ? 'The host has hidden the leaderboard for now.' : `Leaderboard hidden for the final ${HIDE_LAST} numbers.`}</div>
                <div className="muted" style={big}>Winners revealed at the end!</div>
              </div>
            ) : (
              <ol className="list board-list inner-scroll" data-testid="screen-board">
                {table.slice(0, 10).map((r) => (
                  <li key={r.id}>
                    <span className="mono" style={{ width: '3.2vw', fontWeight: 900 }}>{!r.points ? '–' : r.place && r.place <= 3 ? PLACES[r.place].medal : r.place ? `#${r.place}` : '–'}</span>
                    <strong className="grow">{r.name}</strong>
                    <span className="pill">{r.points}</span>
                  </li>
                ))}
                {!table.length && <li className="muted">No players yet.</li>}
              </ol>
            )}
          </div>
          <div className="rules-strip">
            <span>Rows go up →</span><span>Columns go up ↓</span><span>Full line: 50</span><span>Row + column at once: 130</span><span>⚡ Double Trouble ×2</span>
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
