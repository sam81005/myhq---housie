// Attacks a troll or bot would try, against the server with the in-memory store: node scripts/redteam.mjs
import assert from 'node:assert/strict'
import { handle } from '../lib/server.js'
import { resetMemoryStore } from '../lib/store.js'

resetMemoryStore()
let n = 0
const post = (b, extra = {}) => handle({ method: 'POST', body: b, ip: '10.0.0.1', host: 'myhq-housie.vercel.app', ...extra })
const get = (q, extra = {}) => handle({ method: 'GET', query: q, ip: '10.0.0.1', ...extra })
const check = (cond, msg) => { assert.ok(cond, msg); n++; console.log('✓', msg) }
const human = { ms: 4000 }

let r = await post({ action: 'create', pin: 'myhq2026' })
const { code, adminKey: key } = r.body
r = await post({ action: 'join', code, name: 'Asha', ...human })
const asha = r.body

// --- bots joining ---
r = await post({ action: 'join', code, name: 'Bot One', hp: 'filled', ...human })
check(r.status === 400, 'hidden bot-trap field filled → join refused')
r = await post({ action: 'join', code, name: 'Bot Two', ms: 50 })
check(r.status === 400, 'form submitted in 50 ms → join refused')
r = await post({ action: 'join', code, name: 'visit www.spam.com', ...human })
check(r.status === 400, 'name with a link refused')
r = await post({ action: 'join', code, name: 'Host', ...human })
check(r.status === 400, 'reserved name "Host" refused')
r = await post({ action: 'join', code, name: '12345', ...human })
check(r.status === 400, 'name with no letters refused')
r = await post({ action: 'join', code, name: '<img src=x onerror=alert(1)>', ...human })
check(r.status === 400, 'HTML in a name refused')
r = await post({ action: 'join', code, name: 'Eve', ...human }, { origin: 'https://evil.example' })
check(r.status === 403, 'join posted from another website refused')
r = await post({ action: 'join', code, name: 'Eve', ...human }, { origin: 'null' })
check(r.status === 403, 'join from a sandboxed page refused')
r = await post([1, 2, 3])
check(r.status >= 400 && r.status < 500, 'junk body handled without a crash')

// --- room lock and removal ---
r = await post({ action: 'join', code, name: 'Troll', ...human })
const troll = r.body
r = await post({ action: 'remove', code, key, pid: troll.pid })
r = await post({ action: 'join', code, name: 'troll', ...human })
check(r.status === 403, 'removed player cannot rejoin under the same name from a new phone')
r = await post({ action: 'join', code, name: 'Troll', pid: troll.pid, token: troll.token, ...human })
check(r.status === 403, 'removed player cannot rejoin with their old session')
r = await post({ action: 'lock', code, key, locked: true })
r = await post({ action: 'join', code, name: 'Latecomer', ...human })
check(r.status === 423, 'locked room refuses new players')
r = await post({ action: 'join', code, name: 'Asha', pid: asha.pid, token: asha.token, ...human })
check(r.status === 200, 'locked room still lets existing players reload')
await post({ action: 'lock', code, key, locked: false })
r = await post({ action: 'lock', code, key: 'guess', locked: false })
check(r.status === 403, 'players cannot lock or unlock the room')

// --- moves ---
r = await post({ action: 'start', code, key: 'guess' })
check(r.status === 403, 'players cannot start the game')
await post({ action: 'start', code, key })
let pubNow = (await get({ code })).body
const cur = pubNow.current
r = await post({ action: 'place', code, pid: asha.pid, token: 'stolen', n: cur.n, cell: 0 })
check(r.status === 403, 'move with a wrong player token refused')
r = await post({ action: 'place', code, pid: asha.pid, token: asha.token, n: cur.n + 1, cell: 0 })
check(r.status === 409, 'cannot place a number that has not been dealt (no peeking ahead)')
r = await post({ action: 'place', code, pid: asha.pid, token: asha.token, n: cur.n, cell: 999 })
check(r.status === 400, 'made-up box number refused')
r = await post({ action: 'place', code, pid: asha.pid, token: asha.token, n: '1; drop', cell: '__proto__' })
check(r.status === 400, 'junk move refused without a crash')
const taken = pubNow.start.findIndex(Boolean)
r = await post({ action: 'place', code, pid: asha.pid, token: asha.token, n: cur.n, cell: taken })
check(r.status === 409, 'cannot overwrite a filled box')
r = await post({ action: 'place', code, pid: troll.pid, token: troll.token, n: cur.n, cell: 0 })
check(r.status === 403, 'removed player cannot make moves')
r = await post({ action: 'skip', code, key: 'guess' })
check(r.status === 403, 'players cannot deal the next number')
r = await post({ action: 'pause', code, key: 'guess' })
check(r.status === 403, 'players cannot pause the timer')
r = await post({ action: 'end', code, key: 'guess' })
check(r.status === 403, 'players cannot end the game')
let adm = (await get({ code, key })).body
check(adm.grids[asha.pid].cells.join() === pubNow.start.join(), 'refused moves left the grid untouched')

// --- secrets ---
const pub = (await get({ code })).body
const text = JSON.stringify(pub)
check(!text.includes(asha.token) && !text.includes(key) && !('order' in pub) && !('grids' in pub) && pub.calls.length === pubNow.calls.length, 'public view leaks no tokens, admin key, upcoming numbers or players’ grids')
r = await get({ code, key: 'wrong' })
check(r.status === 403, 'admin view needs the admin key')

// --- PIN guessing ---
for (let i = 0; i < 30; i++) await post({ action: 'adminLogin', code, pin: `guess${i}` }, { ip: '6.6.6.6' })
r = await post({ action: 'adminLogin', code, pin: 'myhq2026' }, { ip: '6.6.6.6' })
check(r.status === 429, '30 wrong PINs lock that network out for 15 minutes, even with the right PIN')
r = await post({ action: 'create', pin: 'myhq2026' }, { ip: '7.7.7.7' })
check(r.status === 200, 'other networks are not affected')

// --- flooding ---
let blocked = 0
for (let i = 0; i < 640; i++) {
  // A script hammering join (filling the hidden bot-trap field, so nobody is actually added). A whole office gets 600 tries per 10 minutes.
  const x = await post({ action: 'join', code, name: `Flood ${i}`, hp: 'x', ...human }, { ip: '9.9.9.9' })
  if (x.status === 429) blocked++
}
check(blocked > 0, `join flood from one network slowed down (${blocked} of 640 refused)`)
r = await get({ selftest: 1, pin: 'wrong' }, { ip: '8.8.8.8' })
check(r.status === 403, 'self-test needs the host PIN')
console.log(`All ${n} red-team checks passed`)
