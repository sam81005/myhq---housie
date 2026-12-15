import { useEffect, useMemo, useRef, useState } from 'react'
import { PRIZES, PRIZE_INFO, hasPrize, missingFor, onePrizeBlocks, prizeNumbers, sayNumber, wonBy } from '../../lib/game.js'
import { adminKeyFor, load, navigate, playerLink, post, save, screenLink, useRoom } from '../api.js'
import { Ball, Board, Confirm, CopyButton, Logo, Modal, Spinner, Ticket, ding, speak, useChange, useToasts } from '../ui.jsx'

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
  const [autoSeconds, setAutoSeconds] = useState(0)
  const [voice, setVoice] = useState(false)
  const [review, setReview] = useState(null) // prize being reviewed
  const [dismissed, setDismissed] = useState(() => new Set()) // claim ids the host chose to look at later
  const [checkPid, setCheckPid] = useState(null)
  const [ask, setAsk] = useState(null) // { kind, ... }
  const [filter, setFilter] = useState('')
  const [nextRoundPrizes, setNextRoundPrizes] = useState(null)
  const [nextOnePrize, setNextOnePrize] = useState(true)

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

  const callNext = async () => {
    const res = await act({ action: 'call' })
    if (res && voice) speak(res.num)
  }

  const pending = useMemo(() => (room?.claims ?? []).filter((c) => c.status === 'pending'), [room?.claims])
  const announcing = !!room?.announce && Date.now() - room.announce.at < 12000
  const calls = room?.calls ?? []
  const ended = room?.status === 'ended'
  const autoBlocked = pending.length ? 'Paused: a claim is waiting for you.' : announcing ? 'Paused while the winner is announced.' : ended ? 'Stopped: game ended.' : calls.length >= 90 ? 'All 90 called.' : ''

  // Auto-call: keeps calling while nothing needs the host.
  const caller = useRef(callNext)
  caller.current = callNext
  const nextAt = useRef(null)
  useEffect(() => {
    nextAt.current = autoSeconds && !autoBlocked && !busy ? Date.now() + autoSeconds * 1000 : null
  }, [autoSeconds, autoBlocked, busy, calls.length])
  useEffect(() => {
    const onTick = () => { if (nextAt.current && Date.now() >= nextAt.current) { nextAt.current = null; caller.current() } }
    let w
    try {
      w = new Worker(new URL('../ticker.js', import.meta.url))
      w.onmessage = onTick
    } catch { /* no workers: fall back to a normal timer */ }
    const t = w ? null : setInterval(onTick, 250)
    return () => { w?.terminate(); if (t) clearInterval(t) }
  }, [])

  // Pop-ups: someone joined, a claim arrived.
  useChange(room?.players?.map((p) => p.id).join(','), (now, old) => {
    if (!old && old !== '') return
    const had = new Set((old || '').split(','))
    const fresh = (room?.players ?? []).filter((p) => !had.has(p.id))
    if (fresh.length === 1) toast(`${fresh[0].name} joined · ${room.players.filter((p) => !p.removed).length} players`, '', '👋', 2500)
    else if (fresh.length > 1) toast(`${fresh.length} players joined · ${room.players.filter((p) => !p.removed).length} in the room`, '', '👋', 2500)
  })
  useChange(pending.map((c) => c.id).join(','), (now, old) => {
    const had = new Set((old || '').split(','))
    const fresh = pending.filter((c) => !had.has(c.id))
    if (!fresh.length) return
    ding('call')
    toast(`${fresh[0].name} claims ${PRIZE_INFO[fresh[0].prize].name}!`, 'warn', '🔔')
  })
  // Wrong claims are rejected by the server straight away; just tell the host.
  const autoRejected = useMemo(() => (room?.claims ?? []).filter((c) => c.status === 'rejected' && c.valid === false), [room?.claims])
  useChange(autoRejected.map((c) => c.id).join(','), (now, old) => {
    if (old === undefined) return
    const had = new Set((old || '').split(','))
    for (const c of autoRejected) if (!had.has(c.id)) toast(`${c.name}'s ${PRIZE_INFO[c.prize].name} claim wasn't complete (rejected automatically)`, 'bad', '❌', 3000)
  })
  // Open the review pop-up for the oldest waiting claim when nothing else is open.
  const nextPrize = pending.find((c) => !dismissed.has(c.id))?.prize
  useEffect(() => {
    if (!review && !checkPid && !ask && nextPrize) setReview(nextPrize)
  }, [nextPrize, review, checkPid, ask])

  if (room === undefined) return <Spinner label="Opening host controls…" />
  if (!room) return <div className="page center" style={{ paddingTop: '20vh' }}><h2>Room not found</h2><p className="muted">{error}</p><button className="btn" onClick={() => navigate('/host')}>Back</button></div>

  const prizes = room.prizes ?? []
  const winners = room.winners ?? {}
  const live = room.players.filter((p) => !p.removed)
  const onlineCut = Date.now() - 70000
  const online = live.filter((p) => (room.seen[p.id] ?? p.joinedAt) > onlineCut).length
  const called = new Set(calls)
  const shown = room.players.filter((p) => p.name.toLowerCase().includes(filter.toLowerCase()))

  return (
    <div className="admin-fit">
      {toasts}
      {offline && <div className="banner">Connection lost. Retrying…</div>}
      <div className="admin-top">
        <Logo />
        <span className="pill">{room.title}</span>
        <span className="pill">Game {room.round}</span>
        {room.onePrize && <span className="pill" title="Once someone wins, they can't claim another prize (until everyone has one)">🏆 1 prize each</span>}
        <span className={`pill ${room.status === 'playing' ? 'good' : room.status === 'ended' ? 'bad' : 'warn'}`} data-testid="admin-status">{room.status === 'lobby' ? 'Waiting to start' : room.status === 'playing' ? 'Playing' : 'Ended'}</span>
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
          <div className="card row wrap" style={{ gap: 14, padding: 12, flex: 'none' }}>
            <div className="lastcall grow">
              {room.lastCall ? (
                <>
                  <Ball key={room.lastCall.n} n={room.lastCall.num} size={88} className="roll-in" />
                  <div>
                    <div className="tiny muted" style={{ fontWeight: 800, textTransform: 'uppercase' }}>Call #{room.lastCall.n} · read this out</div>
                    <div style={{ fontSize: '2.6rem', fontWeight: 900, lineHeight: 1 }} data-testid="admin-last">{room.lastCall.num}</div>
                    <div className="muted small">{sayNumber(room.lastCall.num)}</div>
                  </div>
                </>
              ) : (
                <div className="muted" style={{ fontWeight: 700 }}>No numbers called yet. {live.length} {live.length === 1 ? 'player has' : 'players have'} joined. Press <b>Start game</b> when everyone’s in.</div>
              )}
            </div>
            <div className="col" style={{ minWidth: 230, gap: 8 }}>
              <button className="btn primary big" onClick={callNext} disabled={busy || ended || calls.length >= 90} data-testid="call-next">
                📣 {calls.length ? (calls.length >= 90 ? 'All 90 called' : 'Call next number') : 'Start game'}
              </button>
              <label className="row small between" style={{ fontWeight: 700 }}>Auto-call
                <select className="input" style={{ width: 140, padding: '5px 10px', fontSize: '0.9rem' }} value={autoSeconds} onChange={(e) => setAutoSeconds(Number(e.target.value))} data-testid="auto-call">
                  <option value={0}>Off</option>
                  {[5, 8, 10, 12, 15, 20, 30].map((s) => <option key={s} value={s}>Every {s}s</option>)}
                </select>
              </label>
              {autoSeconds > 0 && <span className="tiny muted">{autoBlocked || 'Running. Keep this tab open.'}</span>}
              <label className="row tiny" style={{ gap: 6 }}><input type="checkbox" checked={voice} onChange={(e) => setVoice(e.target.checked)} /> Read numbers aloud here</label>
            </div>
          </div>

          <div className="card fillcard">
            <div className="row between" style={{ marginBottom: 6 }}>
              <h2 style={{ margin: 0 }}>Board <span className="muted small" data-testid="admin-count">{calls.length}/90</span></h2>
              <div className="row" style={{ gap: 8 }}>
                <button className="btn sm" onClick={() => { setNextRoundPrizes([...prizes]); setNextOnePrize(room.onePrize) }} disabled={busy} data-testid="new-game">🔄 New game</button>
                {ended
                  ? <button className="btn sm" onClick={() => act({ action: 'reopen' }, 'Game reopened')} disabled={busy} data-testid="reopen">↩️ Reopen</button>
                  : <button className="btn sm bad" onClick={() => setAsk({ kind: 'end' })} disabled={busy} data-testid="end-game">🏁 End game</button>}
                {room.announce && <button className="btn sm ghost" onClick={() => act({ action: 'clearAnnounce' })} disabled={busy}>Hide winner pop-up</button>}
              </div>
            </div>
            <Board calls={calls} testid="admin-board" fill />
          </div>
        </div>

        <div className="admin-side">
          <div className="card" style={{ flex: 'none', padding: 12 }}>
            <h2 style={{ marginBottom: 6 }}>Prizes</h2>
            <ul className="list compact" data-testid="admin-prizes">
              {prizes.map((p) => (
                <li key={p}>
                  <span>{PRIZE_INFO[p].emoji}</span>
                  <span className="grow"><b>{PRIZE_INFO[p].name}</b></span>
                  {winners[p] ? <span className="small" style={{ textAlign: 'right' }}><b>{winners[p].names.join(' & ')}</b><span className="tiny muted"> · #{winners[p].n}</span></span> : <span className="pill">Open</span>}
                </li>
              ))}
            </ul>
          </div>

          <div className="card fillcard" style={{ padding: 12 }}>
            <h2 style={{ marginBottom: 6 }}>Claims {pending.length > 0 && <span className="pill warn" data-testid="pending-count">{pending.length} waiting</span>}</h2>
            {!room.claims.length ? <p className="muted small" style={{ margin: 0 }}>No claims yet. When a player claims, a pop-up opens to check it.</p> : (
              <ul className="list compact inner-scroll" data-testid="claim-log">
                {[...room.claims].reverse().map((c) => (
                  <li key={c.id}>
                    <span>{PRIZE_INFO[c.prize].emoji}</span>
                    <span className="grow"><b>{c.name}</b> · {PRIZE_INFO[c.prize].name}<span className="tiny muted"> · #{c.n}</span></span>
                    {c.status === 'pending'
                      ? <button className="btn sm accent" onClick={() => { setDismissed((d) => { const n = new Set(d); n.delete(c.id); return n }); setReview(c.prize) }}>Check</button>
                      : <span className={`pill ${c.status === 'confirmed' ? 'good' : c.status === 'rejected' ? 'bad' : ''}`}>{c.status === 'confirmed' ? 'Winner' : c.status === 'rejected' ? (c.valid === false ? 'Not complete' : 'Rejected') : 'Too late'}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="card fillcard" style={{ padding: 12, flex: 1.4 }}>
            <div className="row between" style={{ marginBottom: 6 }}>
              <h2 style={{ margin: 0 }}>Players <span data-testid="admin-player-count">{live.length}</span></h2>
              <span className="small muted"><span className="dot on" /> {online} online</span>
            </div>
            <input className="input" style={{ padding: '6px 10px', fontSize: '0.9rem', marginBottom: 6, flex: 'none' }} placeholder="Search names" value={filter} onChange={(e) => setFilter(e.target.value)} />
            <ul className="list compact inner-scroll" data-testid="admin-players">
              {shown.map((p) => (
                <li key={p.id} className={p.removed ? 'removed' : ''} data-testid={`player-${p.name}`}>
                  <span className={`dot ${!p.removed && (room.seen[p.id] ?? p.joinedAt) > onlineCut ? 'on' : ''}`} />
                  <span className="grow" style={{ fontWeight: 600 }}>{p.name}</span>
                  {!p.removed && <button className="btn sm" onClick={() => setCheckPid(p.id)} data-testid={`check-${p.name}`}>Ticket</button>}
                  {!p.removed && <button className="btn sm ghost" title="Same person on a new phone or browser: get a one-time rejoin code" onClick={async () => { const r = await act({ action: 'newPhone', pid: p.id }); if (r) setAsk({ kind: 'moveCode', name: r.name, code: r.moveCode }) }} disabled={busy} data-testid={`newphone-${p.name}`}>📱</button>}
                  {p.removed
                    ? <button className="btn sm ghost" onClick={() => act({ action: 'restore', pid: p.id }, `${p.name} can play again`)} disabled={busy}>Add back</button>
                    : <button className="btn sm bad" onClick={() => setAsk({ kind: 'remove', pid: p.id, name: p.name })} disabled={busy} data-testid={`remove-${p.name}`}>Remove</button>}
                </li>
              ))}
              {!shown.length && <li className="muted small">{room.players.length ? 'No match.' : 'No players yet. Share the player link and room code.'}</li>}
            </ul>
          </div>
        </div>
      </div>

      {/* ---- pop-ups ---- */}
      {review && (
        <ClaimReview
          room={room}
          prize={review}
          busy={busy}
          onClose={() => { setDismissed((d) => new Set([...d, ...pending.filter((c) => c.prize === review).map((c) => c.id)])); setReview(null) }}
          onDecide={async (confirm, reject) => {
            const names = room.claims.filter((c) => confirm.includes(c.id)).map((c) => c.name)
            const res = await act({ action: 'decide', prize: review, confirm, reject }, confirm.length ? `${PRIZE_INFO[review].name} announced: ${names.join(' & ')}` : 'Claim rejected')
            if (res) { if (confirm.length) ding('win'); setReview(null) }
          }}
        />
      )}
      {checkPid && (
        <TicketCheck
          room={room}
          pid={checkPid}
          busy={busy}
          onClose={() => setCheckPid(null)}
          onAward={async (prize) => {
            const p = room.players.find((x) => x.id === checkPid)
            setAsk({ kind: 'award', prize, pid: checkPid, name: p?.name })
            setCheckPid(null)
          }}
        />
      )}
      {ask?.kind === 'remove' && (
        <Confirm icon="🚪" title={`Remove ${ask.name}?`} yes="Remove" danger busy={busy} onNo={() => setAsk(null)}
          onYes={async () => { await act({ action: 'remove', pid: ask.pid }, `${ask.name} was removed`); setAsk(null) }}>
          They’ll see a “you’ve been removed” screen and can’t claim prizes. You can add them back from the player list.
        </Confirm>
      )}
      {ask?.kind === 'award' && (
        <Confirm icon={PRIZE_INFO[ask.prize].emoji} title={`Give ${PRIZE_INFO[ask.prize].name} to ${ask.name}?`} yes="Announce winner" busy={busy} onNo={() => setAsk(null)}
          onYes={async () => { const r = await act({ action: 'award', prize: ask.prize, pid: ask.pid }, `${PRIZE_INFO[ask.prize].name} announced: ${ask.name}`); if (r) ding('win'); setAsk(null) }}>
          Everyone sees the winner pop-up straight away.
        </Confirm>
      )}
      {ask?.kind === 'moveCode' && (
        <Modal onClose={() => setAsk(null)} testid="move-code">
          <div className="icon">📱</div>
          <h2>Rejoin code for {ask.name}</h2>
          <div className="center" style={{ fontSize: '3.4rem', fontWeight: 900, letterSpacing: '0.2em', color: 'var(--accent)' }}>{ask.code}</div>
          <p className="muted center">Tell {ask.name} to join with the same name and room code, then type this code. They keep their ticket and prizes, and their old phone stops working. The code works once, for 10 minutes.</p>
          <button className="btn primary block" onClick={() => setAsk(null)}>Done</button>
        </Modal>
      )}
      {ask?.kind === 'end' && (
        <Confirm icon="🏁" title="End the game?" yes="End & show results" danger busy={busy} onNo={() => setAsk(null)}
          onYes={async () => { await act({ action: 'end' }, 'Game ended. Results are on every screen.'); setAsk(null); setAutoSeconds(0) }}>
          Everyone sees the results. Prizes still open stay unwon. You can reopen it if you end by mistake.
        </Confirm>
      )}
      {nextRoundPrizes && (
        <Modal onClose={() => setNextRoundPrizes(null)} testid="new-game-modal">
          <div className="icon">🔄</div>
          <h2>Start a new game?</h2>
          <p className="muted center">Same room code and players. Everyone gets a fresh ticket, the board clears and all prizes open again.</p>
          <div className="col" style={{ gap: 6 }}>
            {PRIZES.map((p) => (
              <label key={p} className="check">
                <input type="checkbox" checked={nextRoundPrizes.includes(p)} onChange={(e) => setNextRoundPrizes((a) => (e.target.checked ? PRIZES.filter((x) => x === p || a.includes(x)) : a.filter((x) => x !== p)))} />
                {PRIZE_INFO[p].emoji} {PRIZE_INFO[p].name}
              </label>
            ))}
          </div>
          <label className="check"><input type="checkbox" checked={nextOnePrize} onChange={(e) => setNextOnePrize(e.target.checked)} /> 🏆 One prize per player</label>
          <div className="actions">
            <button className="btn ghost" onClick={() => setNextRoundPrizes(null)}>Cancel</button>
            <button className="btn primary" disabled={busy || !nextRoundPrizes.length} data-testid="confirm-new-game"
              onClick={async () => { const r = await act({ action: 'newRound', prizes: nextRoundPrizes, onePrize: nextOnePrize }, 'New game ready. Press Start game.'); if (r) { setNextRoundPrizes(null); setAutoSeconds(0); setDismissed(new Set()) } }}>Start new game</button>
          </div>
        </Modal>
      )}
    </div>
  )
}

/** Pop-up that shows every waiting claim for one prize, with the claimant's ticket checked. */
function ClaimReview({ room, prize, busy, onClose, onDecide }) {
  const info = PRIZE_INFO[prize]
  const claims = room.claims.filter((c) => c.prize === prize && c.status === 'pending')
  const called = useMemo(() => new Set(room.calls), [room.calls])
  const [pick, setPick] = useState(null)
  useEffect(() => { if (!claims.length) onClose() }, [claims.length]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!claims.length) return null
  const blocked = (c) => onePrizeBlocks(room, c.pid)
  const valid = claims.filter((c) => c.valid && !blocked(c))
  const c = claims.find((x) => x.id === pick) || claims[0]
  const t = room.tickets[c.pid]
  const won = room.winners[prize]
  return (
    <Modal wide onClose={onClose} testid="claim-review">
      <div className="icon">{info.emoji}</div>
      <h2>{claims.length > 1 ? `${claims.length} claims for ${info.name}` : `${c.name} claims ${info.name}`}</h2>
      {claims.length > 1 && (
        <div className="tabs wrap">
          {claims.map((x) => <button key={x.id} className={`btn sm ${x.id === c.id ? 'primary' : ''}`} onClick={() => setPick(x.id)}>{x.valid ? '✓' : '✗'} {x.name}</button>)}
        </div>
      )}
      <div className={`error`} style={c.valid ? { background: 'rgb(34 197 94 / 0.15)', borderColor: 'rgb(34 197 94 / 0.5)', color: '#bbf7d0' } : {}} data-testid="claim-verdict">
        {won ? `${info.name} was already won by ${won.names.join(' & ')}.` : blocked(c) ? `✗ ${c.name} already won ${wonBy(room, c.pid).map((p) => PRIZE_INFO[p].name).join(' & ')}. It’s one prize per player, so reject this one.` : c.valid
          ? `✓ Ticket checks out: ${info.rule.toLowerCase()} were all called by call #${c.n}.`
          : `✗ Not complete when claimed (call #${c.n}): ${c.missing} ${c.missing === 1 ? 'number' : 'numbers'} missing.`}
      </div>
      {t && <Ticket ticket={t} called={called} targets={new Set(prizeNumbers(t, prize))} marks={new Set(prizeNumbers(t, prize).filter((n) => called.has(n)))} small />}
      <p className="tiny muted center" style={{ margin: 0 }}>Stamped = called numbers that count for this prize. Dashed red = still missing.</p>
      <div className="actions">
        <button className="btn ghost" onClick={onClose} disabled={busy}>Decide later</button>
        <button className="btn bad" onClick={() => onDecide([], [c.id])} disabled={busy} data-testid="reject-claim">Reject {c.name}</button>
        {!won && (valid.length > 1
          ? <button className="btn good" onClick={() => onDecide(valid.map((x) => x.id), claims.filter((x) => !x.valid).map((x) => x.id))} disabled={busy} data-testid="confirm-claim">Announce {valid.map((x) => x.name).join(' & ')}</button>
          : !blocked(c) && <button className="btn good" onClick={() => onDecide([c.id], [])} disabled={busy} data-testid="confirm-claim">{c.valid ? `Announce ${c.name}` : `Announce anyway`}</button>)}
      </div>
    </Modal>
  )
}

/** Pop-up to look at any player's ticket and see which prizes it has. */
function TicketCheck({ room, pid, busy, onClose, onAward }) {
  const p = room.players.find((x) => x.id === pid)
  const t = room.tickets[pid]
  const called = useMemo(() => new Set(room.calls), [room.calls])
  return (
    <Modal wide onClose={onClose} testid="ticket-check">
      <h2>{p?.name}’s ticket</h2>
      {t ? <Ticket ticket={t} called={called} marks={new Set(t.filter((n) => called.has(n)))} small /> : <p className="muted center">No ticket yet for this game. It’s dealt when their phone opens the game.</p>}
      {t && (
        <ul className="list">
          {room.prizes.map((prize) => {
            const has = hasPrize(t, called, prize)
            const w = room.winners[prize]
            return (
              <li key={prize}>
                <span>{PRIZE_INFO[prize].emoji}</span>
                <span className="grow">{PRIZE_INFO[prize].name}</span>
                {w ? <span className="small muted">Won by {w.names.join(' & ')}</span>
                  : has && onePrizeBlocks(room, pid) ? <span className="small muted">Has it, but already won a prize</span>
                  : has ? <button className="btn sm good" onClick={() => onAward(prize)} disabled={busy} data-testid={`award-${prize}`}>✓ Has it · Award</button>
                    : <span className="small muted">{missingFor(t, called, prize)} to go</span>}
              </li>
            )
          })}
        </ul>
      )}
      <button className="btn block" onClick={onClose}>Close</button>
    </Modal>
  )
}
