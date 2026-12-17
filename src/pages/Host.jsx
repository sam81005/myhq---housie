import { useState } from 'react'
import { DEFAULT_PER, DEFAULT_TOTAL, LIGHTNING, PER_CHOICES, TOTAL_CHOICES, cleanCode, fastFor, gameLength, mmss } from '../../lib/wingo.js'
import { adminKeyFor, navigate, post, save } from '../api.js'
import { Logo } from '../ui.jsx'

export function Settings({ per, setPer, total, setTotal, lightning, setLightning }) {
  return (
    <div className="col" style={{ gap: 10 }}>
      <label className="field">Seconds per number
        <select className="input" value={per} onChange={(e) => setPer(Number(e.target.value))} data-testid="set-per">
          {PER_CHOICES.map((s) => <option key={s} value={s}>{s} seconds{s === DEFAULT_PER ? ' (recommended)' : ''}</option>)}
        </select>
      </label>
      <label className="field">Numbers in the game
        <select className="input" value={total} onChange={(e) => setTotal(Number(e.target.value))} data-testid="set-total">
          {TOTAL_CHOICES.map((n) => <option key={n} value={n}>{n} numbers{n === DEFAULT_TOTAL ? ' (recommended)' : ''}</option>)}
        </select>
      </label>
      <label className="check"><input type="checkbox" checked={lightning} onChange={(e) => setLightning(e.target.checked)} data-testid="set-lightning" /> ⚡ Lightning round<span className="tiny muted" style={{ marginLeft: 'auto' }}>last {LIGHTNING} numbers, {fastFor(per * 1000) / 1000} s each</span></label>
      <p className="small muted" style={{ margin: 0 }}>The game lasts about <strong>{mmss(gameLength(per * 1000, total, lightning))}</strong>. More numbers make full lines easier.</p>
    </div>
  )
}

export default function Host() {
  const [pin, setPin] = useState('')
  const [title, setTitle] = useState('myHQ Wingo')
  const [per, setPer] = useState(DEFAULT_PER)
  const [total, setTotal] = useState(DEFAULT_TOTAL)
  const [lightning, setLightning] = useState(false)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const create = async (e) => {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      const res = await post({ action: 'create', pin, title, per, total, lightning })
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
      <h1 style={{ fontSize: '2rem', marginTop: 10 }}>Host a Wingo game</h1>
      <form className="card col" onSubmit={create}>
        <label className="field">Host PIN
          <input className="input" type="password" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="Host PIN" autoComplete="off" data-testid="host-pin" />
        </label>
        <label className="field">Game name (shown on the big screen)
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={24} data-testid="host-title" />
        </label>
        <Settings per={per} setPer={setPer} total={total} setTotal={setTotal} lightning={lightning} setLightning={setLightning} />
        {error && <div className="error" role="alert" data-testid="host-error">{error}</div>}
        <button className="btn primary big block" disabled={busy || !pin} data-testid="host-create">{busy ? 'Creating…' : 'Create room'}</button>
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
