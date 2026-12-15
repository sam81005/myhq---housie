import { useEffect, useMemo, useRef, useState } from 'react'
import { PRIZE_INFO, hasPrize, missingFor, nickname, onePrizeBlocks, sayNumber } from '../../lib/game.js'
import { load, navigate, playerKey, post, save, useRoom } from '../api.js'
import { Ball, Confetti, Confirm, Modal, Spinner, Ticket, buzz, ding, useChange, useToasts } from '../ui.jsx'
import Tutorial from '../Tutorial.jsx'

const MARK_KEY = 'housie-auto-mark'

export default function Player({ code }) {
  const [session] = useState(() => load(playerKey(code)))
  const [me, setMe] = useState(null) // { ticket, round, removed, name }
  const [meError, setMeError] = useState('')
  const { room, error, offline, refresh } = useRoom(code, { enabled: !!session && !!me && !me.removed })
  const [toast, toasts] = useToasts()
  const [autoMark, setAutoMark] = useState(() => { try { return localStorage.getItem(MARK_KEY) !== 'off' } catch { return true } })
  const [marks, setMarks] = useState(new Set())
  const [popup, setPopup] = useState(null) // { kind, ... }
  const [askClaim, setAskClaim] = useState(null)
  const [claiming, setClaiming] = useState(false)
  const [callPop, setCallPop] = useState(null)
  const [tut, setTut] = useState(false)
  const [shake, setShake] = useState(null)
  const seenAnnounce = useRef(null)

  // No session for this room: back to the join page.
  useEffect(() => { if (!session) navigate(`/join/${code}`) }, [session, code])

  const fetchMe = async () => {
    try {
      const res = await post({ action: 'me', code, pid: session.pid, token: session.token })
      setMe(res)
      setMeError('')
      if (res.removed) setPopup({ kind: 'removed' })
    } catch (e) {
      if (e.status === 403 || e.status === 404) { save(playerKey(code), null); setMeError(e.message) }
      else setMeError(e.message)
    }
  }
  useEffect(() => {
    if (!session) return
    fetchMe()
    if (session.fresh) { setPopup({ kind: 'welcome' }); save(playerKey(code), { ...session, fresh: false }) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Stay "online" for the host, and notice removal even if the room view is cached.
  useEffect(() => {
    if (!session || !me || me.removed) return
    const t = setInterval(async () => {
      try {
        const r = await post({ action: 'ping', code, pid: session.pid, token: session.token })
        if (r.removed) { setMe((m) => ({ ...m, removed: true })); setPopup({ kind: 'removed' }) }
      } catch { /* the poll shows offline */ }
    }, 25000)
    return () => clearInterval(t)
  }, [session, me?.removed]) // eslint-disable-line react-hooks/exhaustive-deps

  const calls = useMemo(() => room?.calls ?? [], [room?.calls])
  const called = useMemo(() => new Set(calls), [calls])
  const ticket = me?.ticket
  const round = room?.round
  const myId = session?.pid
  const myClaims = useMemo(() => (room?.claims ?? []).filter((c) => c.pid === myId), [room?.claims, myId])
  const meInRoom = room?.players?.find((p) => p.id === myId)

  // Marks are kept on this phone, per game.
  const marksKey = `housie-marks:${code}:${me?.round}`
  useEffect(() => { const m = load(marksKey); setMarks(new Set(Array.isArray(m) ? m : [])) }, [marksKey])
  const setAndSave = (next) => { setMarks(next); save(marksKey, [...next]) }
  useEffect(() => {
    if (!autoMark || !ticket) return
    const want = ticket.filter((n) => n > 0 && called.has(n))
    if (want.every((n) => marks.has(n))) return
    setAndSave(new Set([...marks, ...want]))
  }, [autoMark, ticket, called]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- pop-ups for things that happen in the room ----
  useChange(room?.lastCall?.n, (n, old) => {
    if (!n || !room?.lastCall || (old ?? 0) >= n) return
    setCallPop({ num: room.lastCall.num, key: n })
    buzz(40)
    if (ticket?.includes(room.lastCall.num)) { ding('call'); buzz([60, 40, 60]) }
  })
  useChange(round, (r, old) => {
    if (!old || !r) return
    setPopup({ kind: 'newRound', round: r })
    fetchMe()
  })
  useChange(room?.status, (s, old) => {
    if (!old) return
    if (s === 'playing' && old === 'lobby') toast('The game has started. Good luck!', 'good', '🎉')
    if (s === 'ended') setPopup({ kind: 'ended' })
  })
  useChange(room?.announce?.at, (at) => {
    const a = room?.announce
    if (!a || seenAnnounce.current === at || Date.now() - at > 30000) return
    seenAnnounce.current = at
    const mine = a.pids.includes(myId)
    setPopup({ kind: 'winner', prize: a.prize, names: a.names, mine })
    ding(mine ? 'win' : 'call')
  })
  useChange(myClaims.map((c) => `${c.id}:${c.status}`).join(','), (now, old) => {
    const before = Object.fromEntries((old || '').split(',').filter(Boolean).map((s) => s.split(':')))
    for (const c of myClaims) {
      if (before[c.id] === 'pending' && c.status === 'rejected') { setPopup({ kind: 'rejected', prize: c.prize }); ding('bad'); buzz(200) }
      if (before[c.id] === 'pending' && c.status === 'late') setPopup({ kind: 'late', prize: c.prize, why: c.why, who: room?.winners?.[c.prize]?.names ?? [] })
    }
  })
  useChange((room?.claims ?? []).filter((c) => c.status === 'pending' && c.pid !== myId).map((c) => c.id).join(','), (now, old) => {
    const had = new Set((old || '').split(','))
    for (const c of room?.claims ?? []) {
      if (c.status === 'pending' && c.pid !== myId && !had.has(c.id)) toast(`${c.name} claimed ${PRIZE_INFO[c.prize].name}. The host is checking…`, 'warn', '🔔')
    }
  })
  useChange(meInRoom?.removed, (removed) => {
    if (removed) { setMe((m) => ({ ...m, removed: true })); setPopup({ kind: 'removed' }) }
  })
  useEffect(() => { if (!callPop) return; const t = setTimeout(() => setCallPop(null), 2400); return () => clearTimeout(t) }, [callPop])

  // "You've got it, claim now!" pop-up the moment a prize is complete on this ticket.
  const notified = useRef(new Set())
  const [sent, setSent] = useState(() => new Set()) // prizes this phone already claimed (the room view can lag a second)
  const blockedOne = onePrizeBlocks(room, myId)
  const readyKey = (!room || !me?.ticket || me.removed || me.round !== room.round || room.status !== 'playing' || blockedOne) ? ''
    : (room.prizes ?? []).filter((p) => !room.winners?.[p] && !myClaims.some((c) => c.prize === p) && !sent.has(`${room.round}:${p}`) && hasPrize(me.ticket, called, p)).join(',')
  useEffect(() => {
    if (!readyKey) return
    const fresh = readyKey.split(',').filter((p) => !notified.current.has(`${room.round}:${p}`))
    if (!fresh.length) return
    fresh.forEach((p) => notified.current.add(`${room.round}:${p}`))
    setPopup((cur) => (!cur || cur.kind === 'ready' ? { kind: 'ready', prizes: readyKey.split(',') } : cur))
    ding('win')
    buzz([120, 60, 120, 60, 250])
  }, [readyKey]) // eslint-disable-line react-hooks/exhaustive-deps
  // Keep an open "claim now" pop-up in step with the room (someone else may win the prize first).
  useEffect(() => {
    setPopup((cur) => (cur?.kind !== 'ready' ? cur : readyKey ? (cur.prizes.join(',') === readyKey ? cur : { kind: 'ready', prizes: readyKey.split(',') }) : null))
  }, [readyKey])
  const closePopup = () => setPopup((cur) => (cur?.kind !== 'ready' && readyKey ? { kind: 'ready', prizes: readyKey.split(',') } : null))

  if (!session) return null
  if (meError) {
    return (
      <div className="page" style={{ paddingTop: '20vh' }}>
        <div className="card col center">
          <div style={{ fontSize: '3rem' }}>😕</div>
          <h2>Couldn’t open your ticket</h2>
          <p className="muted">{meError}</p>
          <button className="btn primary" onClick={() => navigate(`/join/${code}`)}>Join again</button>
        </div>
      </div>
    )
  }
  if (me?.removed) return <Removed code={code} />
  if (!me || room === undefined) return <Spinner label="Getting your ticket…" />
  if (!room) return <div className="page center" style={{ paddingTop: '20vh' }}><h2>Room not found</h2><p className="muted">{error}</p></div>

  // The ticket on screen must match this game: wait for the new one after "New game".
  const ticketReady = me.round === room.round

  const tap = (n) => {
    if (!called.has(n)) { toast(`${n} hasn’t been called yet.`, 'warn', '✋'); return }
    const next = new Set(marks)
    if (next.has(n)) next.delete(n); else next.add(n)
    setAndSave(next)
  }

  const doClaim = async (prize) => {
    setClaiming(true)
    try {
      const res = await post({ action: 'claim', code, pid: session.pid, token: session.token, prize })
      setAskClaim(null)
      setSent((x) => new Set([...x, `${room.round}:${prize}`]))
      if (res.ok) setPopup({ kind: 'claimSent', prize })
      else { setPopup({ kind: 'claimRefused', prize, reason: res.reason, message: res.message }); setShake(prize); setTimeout(() => setShake(null), 600); if (res.reason === 'incomplete') { ding('bad'); buzz(200) } }
      refresh()
    } catch (e) {
      setAskClaim(null)
      toast(e.message, 'bad', '⚠️')
    }
    setClaiming(false)
  }

  const prizes = room.prizes ?? []
  const winners = room.winners ?? {}
  const myWins = prizes.filter((p) => winners[p]?.pids.includes(myId))
  const players = room.players.filter((p) => !p.removed).length

  return (
    <div className="page fit">
      {toasts}
      {offline && <div className="banner" data-testid="offline">Reconnecting… check your internet.</div>}
      <div className="row between">
        <div className="col" style={{ gap: 0 }}>
          <span className="tiny muted">Room {room.code} · Game {room.round}</span>
          <strong data-testid="player-name">{me.name}</strong>
        </div>
        <button className="btn sm ghost" onClick={() => setTut(true)} data-testid="howto">▶ How to play</button>
        <span className="pill">👥 {players}</span>
      </div>

      <div className="card row" style={{ padding: 10, minHeight: 86, flex: 'none' }}>
        {room.lastCall ? (
          <>
            <Ball key={room.lastCall.n} n={room.lastCall.num} size={66} className="roll-in" />
            <div className="grow">
              <div className="tiny muted" style={{ fontWeight: 800, textTransform: 'uppercase' }}>Call #{room.lastCall.n}</div>
              <div style={{ fontSize: '1.7rem', fontWeight: 900, lineHeight: 1 }} data-testid="last-call">{room.lastCall.num}</div>
              <div className="small muted" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{sayNumber(room.lastCall.num)}</div>
              <div className="row" style={{ gap: 4, marginTop: 4 }} aria-label="Previous calls">
                {calls.slice(-6, -1).reverse().map((n) => <Ball key={n} n={n} size={22} />)}
              </div>
            </div>
          </>
        ) : (
          <div className="grow center muted" style={{ fontWeight: 700 }}>
            {room.status === 'ended' ? 'Game over' : <>Waiting for the host to call the first number…<div className="tiny" style={{ marginTop: 4 }}>{players} {players === 1 ? 'player' : 'players'} in the room</div></>}
          </div>
        )}
      </div>

      {blockedOne && <div className="pill good" style={{ justifyContent: 'center', padding: '6px 10px' }} data-testid="one-prize-note">🏆 You won {myWins.map((p) => PRIZE_INFO[p].name).join(' & ')}! One prize per player, so cheer the others on.</div>}
      {ticketReady ? <Ticket ticket={me.ticket} called={called} marks={marks} onTap={tap} /> : <Spinner label="Dealing your new ticket…" />}

      <label className="row small muted" style={{ justifyContent: 'center', gap: 8 }}>
        <input type="checkbox" checked={autoMark} onChange={(e) => { setAutoMark(e.target.checked); try { localStorage.setItem(MARK_KEY, e.target.checked ? 'on' : 'off') } catch { /* */ } }} style={{ width: 18, height: 18, accentColor: 'var(--primary)' }} data-testid="auto-mark" />
        Mark called numbers for me
      </label>

      <div className="prizes three" data-testid="claims">
        {prizes.map((p) => {
          const info = PRIZE_INFO[p]
          const w = winners[p]
          const mine = myClaims.filter((c) => c.prize === p)
          const pending = mine.find((c) => c.status === 'pending')
          const rejected = mine.find((c) => c.status === 'rejected')
          const ready = ticketReady && hasPrize(me.ticket, called, p)
          const label = w ? (w.pids.includes(myId) ? 'You won it! 🎉' : `Won by ${w.names.join(' & ')}`)
            : pending ? 'Host is checking…' : rejected ? 'Claim rejected' : blockedOne ? 'One prize each' : ready ? 'Claim now!' : info.rule
          const disabled = !!w || !!pending || !!rejected || blockedOne || room.status !== 'playing' || !ticketReady
          return (
            <button
              key={p}
              type="button"
              className={`prize-btn ${w || pending || rejected ? 'done' : ''} ${ready && !disabled ? 'ready' : ''} ${shake === p ? 'shake' : ''}`}
              style={{ background: info.color }}
              disabled={disabled}
              onClick={() => setAskClaim(p)}
              data-testid={`claim-${p}`}
            >
              <span>{info.emoji} {info.name}</span>
              <span className="sub">{label}</span>
            </button>
          )
        })}
      </div>
      <p className="center tiny muted" style={{ margin: 0 }}>Tap a prize to claim it. A wrong claim can’t be retried.</p>

      {/* ---- pop-ups ---- */}
      {callPop && (
        <div className="callpop" key={callPop.key} aria-hidden>
          <div className="inner">
            <Ball n={callPop.num} size={110} />
            <strong style={{ fontSize: '1.1rem' }}>{nickname(callPop.num) || `Number ${callPop.num}`}</strong>
            {me.ticket.includes(callPop.num) && <span className="pill good">On your ticket!</span>}
          </div>
        </div>
      )}

      {askClaim && (() => {
        const info = PRIZE_INFO[askClaim]
        const missing = missingFor(me.ticket, called, askClaim)
        return (
          <Confirm
            icon={info.emoji}
            title={`Claim ${info.name}?`}
            yes={missing ? 'Claim anyway' : 'Yes, claim it'}
            danger={missing > 0}
            busy={claiming}
            onNo={() => setAskClaim(null)}
            onYes={() => doClaim(askClaim)}
          >
            {missing
              ? <span data-testid="claim-warning">Careful: your ticket is still missing {missing} {missing === 1 ? 'number' : 'numbers'} for {info.name}. A wrong claim can’t be retried.</span>
              : <span>{info.rule}. The host will check your ticket and announce the winner.</span>}
          </Confirm>
        )
      })()}

      {tut && <Tutorial onClose={() => setTut(false)} />}
      {popup && <PlayerPopup popup={popup} room={room} myWins={myWins} onClose={closePopup} onClaim={doClaim} claiming={claiming} />}
    </div>
  )
}

function PlayerPopup({ popup, room, myWins, onClose, onClaim, claiming }) {
  const info = popup.prize ? PRIZE_INFO[popup.prize] : null
  switch (popup.kind) {
    case 'ready': {
      const ps = popup.prizes.filter((p) => PRIZE_INFO[p])
      const names = ps.map((p) => PRIZE_INFO[p].name).join(' and ')
      return (
        <Modal onClose={onClose} testid="popup-ready">
          <div className="icon" style={{ fontSize: '3.6rem' }}>🎉</div>
          <h2>You’ve got {names}!</h2>
          <p className="muted center">Claim it now, before someone else does.</p>
          <div className="col" style={{ gap: 8 }}>
            {ps.map((p) => (
              <button key={p} className="btn big block" style={{ background: PRIZE_INFO[p].color, color: '#fff' }} disabled={claiming} onClick={() => onClaim(p)} data-testid={`ready-claim-${p}`}>
                {claiming ? 'Claiming…' : `${PRIZE_INFO[p].emoji} Claim ${PRIZE_INFO[p].name}`}
              </button>
            ))}
            <button className="btn ghost block" onClick={onClose} disabled={claiming}>Not now</button>
          </div>
        </Modal>
      )
    }
    case 'welcome':
      return (
        <Modal onClose={onClose} testid="popup-welcome">
          <div className="icon">👋</div>
          <h2>You’re in!</h2>
          <p className="muted center">Room <b>{room?.code}</b>. Here’s your ticket. Numbers on it are marked for you as they’re called. When you complete a prize, tap it to claim.</p>
          <button className="btn primary block" onClick={onClose}>Got it</button>
        </Modal>
      )
    case 'claimSent':
      return (
        <Modal onClose={onClose} testid="popup-claim-sent">
          <div className="icon">📨</div>
          <h2>{info.name} claim sent!</h2>
          <p className="muted center">The host is checking your ticket now. Keep this page open.</p>
          <button className="btn primary block" onClick={onClose}>OK</button>
        </Modal>
      )
    case 'claimRefused':
      return (
        <Modal onClose={onClose} testid="popup-claim-refused">
          <div className="icon">{popup.reason === 'incomplete' ? '❌' : popup.reason === 'onePrize' ? '🏆' : '✋'}</div>
          <h2>{popup.reason === 'incomplete' ? `${info.name} isn’t complete` : popup.reason === 'onePrize' ? 'You’ve already won!' : 'Claim not sent'}</h2>
          <p className="muted center">{popup.message}</p>
          <button className="btn primary block" onClick={onClose}>OK</button>
        </Modal>
      )
    case 'rejected':
      return (
        <Modal onClose={onClose} testid="popup-rejected">
          <div className="icon">❌</div>
          <h2>{info.name} claim rejected</h2>
          <p className="muted center">The host checked your ticket and it didn’t have {info.name}. You can still win the other prizes.</p>
          <button className="btn primary block" onClick={onClose}>OK</button>
        </Modal>
      )
    case 'late':
      return (
        <Modal onClose={onClose} testid="popup-late">
          <div className="icon">{popup.why === 'onePrize' ? '🏆' : '⏱️'}</div>
          <h2>{popup.why === 'onePrize' ? 'You already have your prize' : 'Just missed it'}</h2>
          <p className="muted center">{popup.why === 'onePrize' ? `It’s one prize per player, so your ${info.name} claim was closed and goes to someone else.` : `${info.name} went to ${popup.who.join(' & ') || 'someone else'} first.`}</p>
          <button className="btn primary block" onClick={onClose}>OK</button>
        </Modal>
      )
    case 'winner':
      return (
        <button type="button" className={`splash win`} onClick={onClose} data-testid="popup-winner">
          <Confetti count={popup.mine ? 120 : 50} />
          <div className="big-emoji">{info.emoji}</div>
          <div className="kicker">{info.name}</div>
          <h1>{popup.mine ? 'You won!' : popup.names.join(' & ')}</h1>
          {!popup.mine && <div style={{ fontWeight: 700 }}>won {info.name}</div>}
          <span className="small" style={{ opacity: 0.8, marginTop: 20 }}>Tap anywhere to go back to your ticket</span>
        </button>
      )
    case 'newRound':
      return (
        <Modal onClose={onClose} testid="popup-new-round">
          <div className="icon">🔄</div>
          <h2>New game!</h2>
          <p className="muted center">Game {popup.round} is starting. You have a fresh ticket and all prizes are open again.</p>
          <button className="btn primary block" onClick={onClose}>Let’s go</button>
        </Modal>
      )
    case 'ended': {
      const w = room?.winners ?? {}
      return (
        <Modal onClose={onClose} testid="popup-ended">
          <Confetti count={myWins.length ? 100 : 40} />
          <div className="icon">🏁</div>
          <h2>Game over!</h2>
          <p className="center" style={{ fontWeight: 700 }}>{myWins.length ? `You won ${myWins.map((p) => PRIZE_INFO[p].name).join(', ')}! 🎉` : 'Thanks for playing!'}</p>
          <ul className="list">
            {(room?.prizes ?? []).map((p) => (
              <li key={p}><span>{PRIZE_INFO[p].emoji}</span><span className="grow">{PRIZE_INFO[p].name}</span><b>{w[p] ? w[p].names.join(' & ') : '—'}</b></li>
            ))}
          </ul>
          <button className="btn primary block" onClick={onClose}>Close</button>
        </Modal>
      )
    }
    case 'removed':
      return null
    default:
      return null
  }
}

function Removed({ code }) {
  return (
    <div className="splash sad" data-testid="popup-removed">
      <div className="big-emoji">🚪</div>
      <h1 style={{ fontSize: '2.2rem' }}>You’ve been removed</h1>
      <p style={{ maxWidth: 360 }}>The host removed you from room {code}. If this is a mistake, ask the host to add you back, then reload this page.</p>
      <button className="btn accent" onClick={() => location.reload()}>Reload</button>
    </div>
  )
}
