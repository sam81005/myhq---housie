// Server tests with the in-memory store: node scripts/test-api.mjs
import assert from 'node:assert/strict'
import { handle } from '../lib/server.js'
import { makeTicket, validTicket, hasPrize, PRIZES } from '../lib/game.js'
import { resetMemoryStore } from '../lib/store.js'

for (let i = 0; i < 5000; i++) assert.ok(validTicket(makeTicket()), 'ticket rules')
console.log('✓ 5000 tickets follow the rules')

resetMemoryStore()
const post = async (b) => { const r = await handle({ method: 'POST', body: b }); return r }
const get = async (q) => (await handle({ method: 'GET', query: q }))

let r = await post({ action: 'create', pin: 'nope' })
assert.equal(r.status, 403)
r = await post({ action: 'create', pin: 'myhq2026', title: 'Friday Housie' })
assert.equal(r.status, 200)
const { code, adminKey: key } = r.body
console.log('✓ room', code)

const ps = []
for (const name of ['Asha', 'Ravi', 'Meera', 'Kabir', 'Zoya']) {
  r = await post({ action: 'join', code, name })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.ok(validTicket(r.body.ticket))
  ps.push(r.body)
}
r = await post({ action: 'join', code, name: 'asha' })
assert.equal(r.status, 409, 'duplicate name refused')
r = await post({ action: 'join', code: 'ZZZZ', name: 'Bob' })
assert.equal(r.status, 404)
r = await post({ action: 'join', code, name: 'Asha', pid: ps[0].pid, token: ps[0].token })
assert.equal(r.body.rejoined, true)
assert.deepEqual(r.body.ticket, ps[0].ticket, 'same ticket on rejoin')
console.log('✓ joins, duplicates, rejoin')

// Player can't do host things.
r = await post({ action: 'call', code, key: 'wrong' })
assert.equal(r.status, 403)
r = await post({ action: 'claim', code, pid: ps[0].pid, token: ps[0].token, prize: 'early5' })
assert.equal(r.status, 409, 'no claims before the first call')

// Public view never leaks the draw order or tokens.
r = await get({ code })
assert.equal(r.cache, 1)
assert.ok(!JSON.stringify(r.body).includes(ps[0].token))
assert.ok(!('order' in r.body))

// Remove Zoya.
r = await post({ action: 'remove', code, key, pid: ps[4].pid })
assert.equal(r.status, 200)
r = await post({ action: 'claim', code, pid: ps[4].pid, token: ps[4].token, prize: 'early5' })
assert.equal(r.status, 403)
r = await post({ action: 'me', code, pid: ps[4].pid, token: ps[4].token })
assert.equal(r.body.removed, true)
console.log('✓ removal')

// Call until Asha has Early Five; Ravi makes a bogus claim first.
let calls = []
const called = () => new Set(calls)
async function callOne() { const x = await post({ action: 'call', code, key }); assert.equal(x.status, 200, JSON.stringify(x.body)); calls.push(x.body.num) }
await callOne()
r = await post({ action: 'claim', code, pid: ps[1].pid, token: ps[1].token, prize: 'full' })
assert.equal(r.body.ok, true)
let adm = (await get({ code, key })).body
assert.equal(adm.claims.find((c) => c.pid === ps[1].pid).valid, false)
r = await post({ action: 'decide', code, key, prize: 'full', reject: [r.body.claim.id] })
r = await post({ action: 'claim', code, pid: ps[1].pid, token: ps[1].token, prize: 'full' })
assert.equal(r.body.ok, false, 'rejected claim cannot be retried')
console.log('✓ bogus claim rejected and locked')

while (!hasPrize(ps[0].ticket, called(), 'early5')) await callOne()
r = await post({ action: 'claim', code, pid: ps[0].pid, token: ps[0].token, prize: 'early5' })
const good = r.body.claim
adm = (await get({ code, key })).body
assert.equal(adm.claims.find((c) => c.id === good.id).valid, true)
assert.equal(adm.lastCall.n, calls.length)
r = await post({ action: 'decide', code, key, prize: 'early5', confirm: [good.id] })
assert.equal(r.status, 200)
let pub = (await get({ code })).body
assert.deepEqual(pub.winners.early5.names, ['Asha'])
assert.equal(pub.announce.prize, 'early5')
r = await post({ action: 'claim', code, pid: ps[2].pid, token: ps[2].token, prize: 'early5' })
assert.equal(r.body.ok, false)
console.log('✓ valid claim confirmed and announced after', calls.length, 'calls')

// Manual award after a ticket check.
r = await post({ action: 'award', code, key, prize: 'top', pid: ps[3].pid })
assert.equal(r.status, 200)
pub = (await get({ code })).body
assert.deepEqual(pub.winners.top.names, ['Kabir'])

// Call all 90.
while (calls.length < 90) await callOne()
r = await post({ action: 'call', code, key })
assert.equal(r.status, 409)
assert.equal(new Set(calls).size, 90)
console.log('✓ all 90 numbers called once each')

r = await post({ action: 'end', code, key })
pub = (await get({ code })).body
assert.equal(pub.status, 'ended')
r = await post({ action: 'join', code, name: 'Late' })
assert.equal(r.status, 409)

r = await post({ action: 'newRound', code, key, prizes: PRIZES })
pub = (await get({ code })).body
assert.equal(pub.round, 2); assert.equal(pub.calls.length, 0); assert.deepEqual(pub.winners, {})
r = await post({ action: 'me', code, pid: ps[0].pid, token: ps[0].token })
assert.ok(validTicket(r.body.ticket))
assert.notDeepEqual(r.body.ticket, ps[0].ticket, 'new ticket in a new game')
r = await post({ action: 'restore', code, key, pid: ps[4].pid })
r = await post({ action: 'me', code, pid: ps[4].pid, token: ps[4].token })
assert.equal(r.body.removed, false)
r = await post({ action: 'adminLogin', code, pin: 'myhq2026' })
assert.equal(r.body.adminKey, key)
console.log('✓ end, new game, restore, admin login')
console.log('All server tests passed')
