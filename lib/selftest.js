// A full scripted game against the real database: GET /api/room?selftest=1&pin=<host PIN>
// Creates a test room, 6 players, claims (good and bogus), a removal, winners, end and new game.
import { handle } from './server.js'
import { hasPrize } from './game.js'

export async function selfTest(pin) {
  const log = []
  const t0 = Date.now()
  const ok = (cond, msg) => { if (!cond) throw new Error(`FAILED: ${msg}`); log.push(`✓ ${msg}`) }
  const post = async (b) => handle({ method: 'POST', body: { ms: 5000, ...b } })
  const get = async (q) => handle({ method: 'GET', query: q })
  try {
    let r = await post({ action: 'create', pin, title: 'Self test' })
    ok(r.status === 200, 'room created')
    const { code, adminKey: key } = r.body
    const names = ['Asha', 'Ravi', 'Meera', 'Kabir', 'Zoya', 'Dev']
    const ps = []
    for (const name of names) { r = await post({ action: 'join', code, name }); ok(r.status === 200, `${name} joined`); ps.push(r.body) }
    r = await post({ action: 'join', code, name: 'asha' })
    ok(r.status === 409, 'duplicate name refused')
    r = await post({ action: 'join', code, name: 'Asha', pid: ps[0].pid, token: ps[0].token })
    ok(r.body.rejoined && r.body.ticket.join() === ps[0].ticket.join(), 'rejoin keeps the same ticket')
    r = await post({ action: 'call', code, key: 'wrong' })
    ok(r.status === 403, 'player cannot call numbers')
    r = await post({ action: 'remove', code, key, pid: ps[5].pid })
    r = await post({ action: 'me', code, pid: ps[5].pid, token: ps[5].token })
    ok(r.body.removed === true, 'Dev removed and sees it')
    const calls = []
    const call = async () => { const x = await post({ action: 'call', code, key }); if (x.status !== 200) throw new Error(x.body.error); calls.push(x.body.num) }
    await call()
    r = await post({ action: 'claim', code, pid: ps[1].pid, token: ps[1].token, prize: 'full' })
    ok(r.body.ok === false && r.body.reason === 'incomplete', 'bogus Full House claim rejected automatically')
    let adm = (await get({ code, key })).body
    const bogus = adm.claims.find((c) => c.pid === ps[1].pid)
    ok(bogus && bogus.status === 'rejected', 'host sees it as rejected, no pop-up needed')
    r = await post({ action: 'claim', code, pid: ps[1].pid, token: ps[1].token, prize: 'full' })
    ok(r.body.ok === false, 'rejected player cannot claim again')
    const called = () => new Set(calls)
    while (!ps.slice(0, 5).some((p) => hasPrize(p.ticket, called(), 'early5'))) await call()
    const winner = ps.slice(0, 5).find((p) => hasPrize(p.ticket, called(), 'early5'))
    r = await post({ action: 'claim', code, pid: winner.pid, token: winner.token, prize: 'early5' })
    adm = (await get({ code, key })).body
    const good = adm.claims.find((c) => c.id === r.body.claim.id)
    ok(good.valid, `${winner.name}'s Early Five checks out after ${calls.length} calls`)
    await post({ action: 'decide', code, key, prize: 'early5', confirm: [good.id] })
    let pub = (await get({ code })).body
    ok(pub.winners.early5?.names[0] === winner.name && pub.announce?.prize === 'early5', 'winner announced to everyone')
    ok(!JSON.stringify(pub).includes(winner.token) && !('order' in pub), 'public view hides tokens and the draw order')
    r = await post({ action: 'claim', code, pid: winner.pid, token: winner.token, prize: 'full' })
    ok(r.body.ok === false && r.body.reason === 'onePrize', `${winner.name} can't claim a second prize (one prize per player)`)
    while (calls.length < 90) await call()
    ok(new Set(calls).size === 90, 'all 90 numbers called once each')
    r = await post({ action: 'call', code, key })
    ok(r.status === 409, 'no 91st number')
    await post({ action: 'end', code, key })
    pub = (await get({ code })).body
    ok(pub.status === 'ended', 'game ended')
    await post({ action: 'newRound', code, key })
    pub = (await get({ code })).body
    ok(pub.round === 2 && pub.calls.length === 0, 'new game resets the board')
    r = await post({ action: 'me', code, pid: ps[0].pid, token: ps[0].token })
    ok(r.body.ticket.join() !== ps[0].ticket.join(), 'fresh ticket in the new game')
    return { ok: true, code, seconds: (Date.now() - t0) / 1000, log }
  } catch (e) {
    return { ok: false, error: e.message, seconds: (Date.now() - t0) / 1000, log }
  }
}
