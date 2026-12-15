import { useRef, useState } from 'react'
import { cleanCode } from '../../lib/wingo.js'
import { load, navigate, playerKey, post, save } from '../api.js'
import { Logo } from '../ui.jsx'
import Tutorial from '../Tutorial.jsx'

export default function Join({ initialCode }) {
  const [code, setCode] = useState(cleanCode(initialCode))
  const [name, setName] = useState(() => { try { return localStorage.getItem('wingo-name') || '' } catch { return '' } })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const shownAt = useRef(Date.now())
  const [hp, setHp] = useState('')
  const [askCode, setAskCode] = useState(false)
  const [tut, setTut] = useState(false)
  const [moveCode, setMoveCode] = useState('')

  const join = async (e) => {
    e.preventDefault()
    const c = cleanCode(code)
    if (c.length < 4) return setError('Type the 4-letter room code your host shared.')
    if (name.trim().length < 2) return setError('Type your name so others know who’s winning.')
    setBusy(true)
    setError('')
    try {
      const old = load(playerKey(c))
      const res = await post({ action: 'join', code: c, name, pid: old?.pid, token: old?.token, hp, ms: Date.now() - shownAt.current, moveCode: askCode ? moveCode : undefined })
      save(playerKey(c), { pid: res.pid, token: res.token, name: res.name, fresh: !res.rejoined })
      try { localStorage.setItem('wingo-name', res.name) } catch { /* private mode */ }
      navigate(`/play/${c}`)
    } catch (err) {
      if (err.status === 409 && /rejoin code/.test(err.message)) setAskCode(true)
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <div className="page" style={{ paddingTop: '6vh' }}>
      <Logo />
      <div className="center col" style={{ gap: 6, margin: '18px 0 6px' }}>
        <div style={{ fontSize: '3.4rem' }}>🧩</div>
        <h1 style={{ fontSize: '2.2rem' }}>Let’s play Wingo!</h1>
        <p className="muted" style={{ margin: 0 }}>Enter your name and the room code from your host.</p>
      </div>
      <form className="card col" onSubmit={join}>
        <label className="field">Your name
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={24} placeholder="e.g. Priya S" autoComplete="name" data-testid="join-name" />
        </label>
        <label className="field">Room code
          <input className="input code" value={code} onChange={(e) => setCode(cleanCode(e.target.value))} maxLength={6} placeholder="ABCD" autoCapitalize="characters" data-testid="join-code" />
        </label>
        {askCode && (
          <label className="field">Rejoin code from the host (only if this is you on a new phone)
            <input className="input code" inputMode="numeric" value={moveCode} onChange={(e) => setMoveCode(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="1234" data-testid="join-move-code" />
          </label>
        )}
        {/* Bot trap: hidden from people, bots fill every field. */}
        <input type="text" name="website" tabIndex={-1} autoComplete="off" value={hp} onChange={(e) => setHp(e.target.value)} aria-hidden="true" style={{ position: 'absolute', left: '-9999px', width: 1, height: 1, opacity: 0 }} />
        {error && <div className="error" role="alert" data-testid="join-error">{error}</div>}
        <button className="btn primary big block" disabled={busy} data-testid="join-btn">{busy ? 'Joining…' : 'Join game'}</button>
      </form>
      <button className="btn howto-btn block" onClick={() => setTut(true)} data-testid="howto">▶ New to Wingo? Watch how to play (1 min)</button>
      <p className="center tiny muted">No sign-up needed. Keep this page open during the game.</p>
      {tut && <Tutorial onClose={() => setTut(false)} />}
      <p className="center tiny"><a href="/host" onClick={(e) => { e.preventDefault(); navigate('/host') }}>I’m the host</a></p>
    </div>
  )
}
