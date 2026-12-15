import { useEffect, useMemo, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { PRIZE_INFO, ballColor, sayNumber } from '../../lib/game.js'
import { playerLink, useRoom } from '../api.js'
import { Ball, Board, Confetti, Spinner, ding, speak, useChange } from '../ui.jsx'
import Tutorial from '../Tutorial.jsx'

/** The big screen to share on Zoom or a projector. Read-only: anyone with the link sees the same. */
export default function Screen({ code }) {
  const { room, error, offline } = useRoom(code, { every: 1000 })
  const [voice, setVoice] = useState(false)
  const [celebrate, setCelebrate] = useState(null)
  const [tut, setTut] = useState(false)

  useChange(room?.lastCall?.n, (n, old) => {
    if (!n || (old ?? 0) >= n) return
    if (voice) speak(room.lastCall.num)
  })
  useChange(room?.announce?.at, (at) => {
    if (!at || Date.now() - at > 30000) return
    setCelebrate(at)
    ding('win')
  })
  useEffect(() => { if (!celebrate) return; const t = setTimeout(() => setCelebrate(null), 11000); return () => clearTimeout(t) }, [celebrate])
  useEffect(() => { if (!room?.announce) setCelebrate(null) }, [room?.announce])

  const calls = useMemo(() => room?.calls ?? [], [room?.calls])
  if (room === undefined) return <Spinner />
  if (!room) return <div className="page center" style={{ paddingTop: '30vh' }}><h2>Room not found</h2><p className="muted">{error}</p></div>

  const live = room.players.filter((p) => !p.removed)
  const winners = room.winners ?? {}
  const pending = room.claims.filter((c) => c.status === 'pending')
  const link = playerLink(room.code)
  const shortLink = link.replace(/^https?:\/\//, '')

  const joinBox = (
    <div className="joinbox">
      <div style={{ background: '#fff', padding: 6, borderRadius: 10, lineHeight: 0 }}><QRCodeSVG value={link} size={88} /></div>
      <div className="col" style={{ gap: 2 }}>
        <span className="muted" style={{ fontWeight: 700, fontSize: 'clamp(0.8rem, 1vw, 1.2rem)' }}>Join at {shortLink.replace(/\/join\/.*/, '')}</span>
        <span className="code" data-testid="screen-code">{room.code}</span>
      </div>
    </div>
  )

  const voiceBtn = (
    <button className="btn sm ghost" onClick={() => { const v = !voice; setVoice(v); if (v && room.lastCall) speak(room.lastCall.num) }} title="Read numbers aloud through this computer's speakers">
      {voice ? '🔊 Voice on' : '🔈 Read numbers aloud'}
    </button>
  )

  if (room.status === 'lobby' && !room.lastCall) {
    return (
      <div className="screen" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
        {offline && <div className="banner">Reconnecting…</div>}
        <div style={{ fontSize: 'clamp(3rem, 7vw, 8rem)' }}>🎟️</div>
        <h1 style={{ fontSize: 'clamp(2.5rem, 5vw, 6rem)' }}>{room.title}</h1>
        <p className="muted" style={{ fontSize: 'clamp(1.1rem, 1.8vw, 2.2rem)', margin: 0 }}>Scan the code or open the link, type your name and this room code:</p>
        <div className="row" style={{ gap: '3vw' }}>
          <div style={{ background: '#fff', padding: 14, borderRadius: 18, lineHeight: 0 }}><QRCodeSVG value={link} size={220} /></div>
          <div className="col" style={{ gap: 8 }}>
            <span style={{ fontSize: 'clamp(4rem, 10vw, 11rem)', fontWeight: 900, letterSpacing: '0.15em', color: 'var(--accent)', lineHeight: 1 }} data-testid="screen-code">{room.code}</span>
            <span style={{ fontSize: 'clamp(1rem, 1.6vw, 2rem)', fontWeight: 700 }}>{shortLink}</span>
          </div>
        </div>
        <div style={{ fontSize: 'clamp(1.2rem, 2vw, 2.4rem)', fontWeight: 800 }} data-testid="screen-players">👥 {live.length} {live.length === 1 ? 'player' : 'players'} in{room.locked ? ' · 🔒 room locked' : ''}</div>
        {room.onePrize && <div className="muted" style={{ fontSize: 'clamp(1rem, 1.5vw, 1.8rem)', fontWeight: 700 }}>🏆 One prize per player</div>}
        <div className="lobby-names">{live.slice(-40).map((p) => <span key={p.id}>{p.name}</span>)}</div>
        <div className="row" style={{ position: 'fixed', bottom: 16, right: 16 }}>
          <button className="btn sm howto-btn" onClick={() => setTut(true)} data-testid="howto">▶ Play how-to video</button>
          {voiceBtn}
        </div>
        {tut && <Tutorial big onClose={() => setTut(false)} />}
      </div>
    )
  }

  if (room.status === 'ended') {
    return (
      <div className="screen" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center' }} data-testid="screen-results">
        <Confetti count={120} />
        <div style={{ fontSize: 'clamp(3rem, 6vw, 7rem)' }}>🏆</div>
        <h1 style={{ fontSize: 'clamp(2.5rem, 5vw, 6rem)' }}>{room.title} winners</h1>
        <div className="col" style={{ width: 'min(1100px, 90vw)', gap: '1.2vh' }}>
          {room.prizes.map((p) => (
            <div key={p} className="row" style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 18, padding: '1.4vh 2vw', fontSize: 'clamp(1.2rem, 2.2vw, 2.8rem)' }}>
              <span>{PRIZE_INFO[p].emoji}</span>
              <span className="grow" style={{ textAlign: 'left', fontWeight: 700 }}>{PRIZE_INFO[p].name}</span>
              <b style={{ color: winners[p] ? 'var(--accent)' : 'var(--muted)' }}>{winners[p] ? winners[p].names.join(' & ') : 'Not won'}</b>
            </div>
          ))}
        </div>
      </div>
    )
  }

  const announce = room.announce
  return (
    <div className="screen">
      {offline && <div className="banner">Reconnecting…</div>}
      <div className="top">
        <div className="grow col" style={{ gap: 2 }}>
          <span className="title display">🎟️ {room.title}</span>
          <span className="muted" style={{ fontSize: 'clamp(0.9rem, 1.2vw, 1.5rem)', fontWeight: 700 }}>Game {room.round} · 👥 {live.length} players · {calls.length}/90 called</span>
        </div>
        {voiceBtn}
        {joinBox}
      </div>

      <div className="main">
        <div className="stage">
          {pending.length > 0 && !celebrate && (
            <div className="claiming" data-testid="screen-claiming">🔔 {pending[0].name} is claiming {PRIZE_INFO[pending[0].prize].name}… checking!</div>
          )}
          {room.lastCall ? (
            <>
              <div className="muted" style={{ fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.15em', fontSize: 'clamp(0.9rem, 1.3vw, 1.6rem)' }}>Call #{room.lastCall.n}</div>
              <span key={room.lastCall.n} className="ball bigball roll-in" style={{ '--ball': ballColor(room.lastCall.num) }} data-testid="screen-number">{room.lastCall.num}</span>
              <div className="saying">{sayNumber(room.lastCall.num)}</div>
              <div className="recent">{calls.slice(-6, -1).reverse().map((n) => <Ball key={n} n={n} size={56} />)}</div>
            </>
          ) : <div className="saying muted">Get ready…</div>}
        </div>
        <div className="col" style={{ gap: '2vh', minHeight: 0 }}>
          <div className="card" style={{ padding: '1.5vh', flex: 1, minHeight: 0, display: 'flex' }}><Board calls={calls} testid="screen-board" fill /></div>
          <div className="prizebar" data-testid="screen-prizes">
            {room.prizes.map((p) => (
              <div key={p} className={`p ${winners[p] ? 'won' : ''}`}>
                <div style={{ fontWeight: 800 }}>{PRIZE_INFO[p].emoji} {PRIZE_INFO[p].name}</div>
                <div className={winners[p] ? '' : 'muted'} style={{ fontWeight: winners[p] ? 800 : 500 }}>{winners[p] ? winners[p].names.join(' & ') : 'Open'}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {celebrate && announce && (
        <div className="splash win" style={{ zIndex: 60 }} data-testid="screen-announce">
          <Confetti count={140} />
          <div className="big-emoji">{PRIZE_INFO[announce.prize].emoji}</div>
          <div className="kicker" style={{ fontSize: 'clamp(1.4rem, 2.6vw, 3.2rem)' }}>{PRIZE_INFO[announce.prize].name}</div>
          <h1 style={{ fontSize: 'clamp(3rem, 7vw, 8rem)' }}>{announce.names.join(' & ')}</h1>
          <div style={{ fontSize: 'clamp(1.2rem, 2vw, 2.4rem)', fontWeight: 700 }}>🎉 Congratulations! 🎉</div>
        </div>
      )}
    </div>
  )
}
