import { useState } from 'react'
import { PRIZES, PRIZE_INFO, cleanCode } from '../../lib/game.js'
import { adminKeyFor, navigate, post, save } from '../api.js'
import { Logo } from '../ui.jsx'

export default function Host() {
  const [pin, setPin] = useState('')
  const [title, setTitle] = useState('myHQ Housie')
  const [prizes, setPrizes] = useState([...PRIZES])
  const [onePrize, setOnePrize] = useState(true)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const create = async (e) => {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      const res = await post({ action: 'create', pin, title, prizes, onePrize })
      save(adminKeyFor(res.code), res.adminKey)
      navigate(`/admin/${res.code}`)
    } catch (err) { setError(err.message); setBusy(false) }
  }
  const open = async (e) => {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      const c = cleanCode(code)
      const res = await post({ action: 'adminLogin', code: c, pin })
      save(adminKeyFor(c), res.adminKey)
      navigate(`/admin/${c}`)
    } catch (err) { setError(err.message); setBusy(false) }
  }

  return (
    <div className="page" style={{ paddingTop: '3vh', gap: 10 }}>
      <Logo />
      <h1 style={{ fontSize: '2rem', marginTop: 10 }}>Host a Housie game</h1>
      <form className="card col" onSubmit={create}>
        <label className="field">Host PIN
          <input className="input" type="password" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="Host PIN" autoComplete="off" data-testid="host-pin" />
        </label>
        <label className="field">Game name (shown on the big screen)
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={24} data-testid="host-title" />
        </label>
        <div className="col" style={{ gap: 6 }}>
          <span style={{ fontWeight: 700, fontSize: '0.9rem' }}>Prizes</span>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          {PRIZES.map((p) => (
            <label key={p} className="check">
              <input type="checkbox" checked={prizes.includes(p)} onChange={(e) => setPrizes((a) => (e.target.checked ? PRIZES.filter((x) => x === p || a.includes(x)) : a.filter((x) => x !== p)))} />
              <span>{PRIZE_INFO[p].emoji} {PRIZE_INFO[p].name}</span>
            </label>
          ))}
          </div>
        </div>
        <label className="check"><input type="checkbox" checked={onePrize} onChange={(e) => setOnePrize(e.target.checked)} /> 🏆 One prize per player<span className="tiny muted" style={{ marginLeft: 'auto' }}>more people win</span></label>
        {error && <div className="error" role="alert" data-testid="host-error">{error}</div>}
        <button className="btn primary big block" disabled={busy || !pin || !prizes.length} data-testid="host-create">{busy ? 'Creating…' : 'Create room'}</button>
      </form>

      <form className="card col" onSubmit={open}>
        <h2>Open a room you already made</h2>
        <p className="small muted" style={{ margin: 0 }}>Use this on another laptop, or if you closed the admin tab. Type the host PIN above too.</p>
        <div className="row">
          <input className="input code grow" value={code} onChange={(e) => setCode(cleanCode(e.target.value))} placeholder="ABCD" maxLength={6} data-testid="host-open-code" />
          <button className="btn" disabled={busy || !pin || code.length < 4} data-testid="host-open">Open</button>
        </div>
      </form>
    </div>
  )
}
