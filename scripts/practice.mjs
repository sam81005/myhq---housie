// Practice round, host leaderboard switch and live scores: node scripts/practice.mjs
import assert from 'node:assert/strict'
import { handle } from '../lib/server.js'

let count = 0
const ok = (c, m) => { assert.ok(c, m); count++; console.log('✓', m) }
const post = async (body) => { const r = await handle({ method: 'POST', body, ip: '9.9.9.9' }); if (r.status !== 200) throw new Error(`${body.action}: ${r.body.error}`); return r.body }
const get = async (query) => (await handle({ method: 'GET', query, ip: '9.9.9.9' })).body
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const { code, adminKey: key } = await post({ action: 'create', pin: process.env.HOST_PIN || 'myhq2026', title: 'Practice test' })
const asha = await post({ action: 'join', code, name: 'Asha Real', ms: 5000 })
ok(!(await get({ code })).demo, 'a new room is a real game')

await post({ action: 'demo', code, key })
let adm = await get({ code, key })
ok(adm.demo && adm.total === 15 && adm.per === 8000, 'practice round: 15 numbers, 8 s each')
ok(adm.players.filter((p) => p.bot && !p.removed).length === 6, 'six practice bots joined')
await post({ action: 'demo', code, key })
ok((await get({ code, key })).players.filter((p) => p.bot && !p.removed).length === 6, 'pressing it twice still gives six bots')

await post({ action: 'start', code, key })
let maxBotPoints = 0, sawPointsLive = false
for (let n = 1; n <= 15; n++) {
  const pub = await get({ code })
  adm = await get({ code, key })
  const botPts = adm.table.filter((r) => r.name.startsWith('🤖')).reduce((a, r) => a + r.points, 0)
  maxBotPoints = Math.max(maxBotPoints, botPts)
  if (pub.table && pub.table.some((r) => r.points > 0) && adm.status === 'playing') sawPointsLive = true
  if (process.env.DEBUG) console.log(n, pub.current?.n, pub.hidden, botPts, pub.table?.map((r) => r.points).join(','))
  if (n < 15) { await post({ action: 'skip', code, key }); await sleep(5) }
}
ok(maxBotPoints > 0, `bots score during the practice round (${maxBotPoints} points between them)`)
ok(sawPointsLive, 'points show on the players’ leaderboard while the game is still running')
ok(adm.table.filter((r) => r.name.startsWith('🤖')).every((r) => r.place), 'every bot is ranked')

// host leaderboard switch
await post({ action: 'board', code, key, board: 'hidden' })
let pub = await get({ code })
ok(pub.status === 'ended' || (pub.hidden && pub.hiddenBy === 'host' && pub.table === null), 'Hide: players get no leaderboard while playing')
await post({ action: 'end', code, key })
pub = await get({ code })
ok(pub.status === 'ended' && !pub.hidden && pub.table.length >= 7, 'the leaderboard always shows once the game ends')

// done practising
await post({ action: 'newRound', code, key })
adm = await get({ code, key })
ok(!adm.demo && adm.status === 'lobby' && adm.round === 2, 'done practising: back to a real game, next round')
ok(adm.total === 40 && adm.per === 12000, 'the host’s real timing comes back (40 numbers, 12 s)')
ok(adm.table.length === 1 && adm.table[0].name === 'Asha Real' && !adm.table[0].points, 'bots are gone and the real player’s score is back to 0')
ok(adm.board === 'hidden', 'the host’s leaderboard choice is kept')

await post({ action: 'board', code, key, board: 'shown' })
await post({ action: 'start', code, key })
for (let n = 1; n <= 37; n++) { await post({ action: 'skip', code, key }); await sleep(2) }
pub = await get({ code })
ok(pub.status === 'playing' && !pub.hidden && Array.isArray(pub.table), 'Show: the leaderboard stays visible even in the last 5 numbers')
await post({ action: 'board', code, key, board: 'auto' })
pub = await get({ code })
ok(pub.hidden && pub.hiddenBy === 'final', 'Hide last 5: hidden in the final numbers')
await post({ action: 'board', code, key, board: 'nonsense' })
ok((await get({ code, key })).board === 'auto', 'an unknown choice falls back to the default')
let refused = false
try { await post({ action: 'board', code, key: 'wrong', board: 'shown' }) } catch { refused = true }
ok(refused, 'only the host can change it')

// Fixes from the test team
{
  const { code: c2, adminKey: k2 } = await post({ action: 'create', pin: process.env.HOST_PIN || 'myhq2026' })
  const priya = await post({ action: 'join', code: c2, name: 'Priya S', ms: 5000 })
  await post({ action: 'lock', code: c2, key: k2, locked: true })
  const { moveCode } = await post({ action: 'newPhone', code: c2, key: k2, pid: priya.pid })
  const back = await post({ action: 'join', code: c2, name: 'priya s', moveCode, ms: 5000 })
  ok(back.pid === priya.pid && back.rejoined, 'a rejoin code works even in a locked room')
  let locked = false
  try { await post({ action: 'join', code: c2, name: 'New Person', ms: 5000 }) } catch (e) { locked = /locked/.test(e.message) }
  ok(locked, 'a new player is still kept out of a locked room')
  await post({ action: 'lock', code: c2, key: k2, locked: false })
  await post({ action: 'demo', code: c2, key: k2 })
  await post({ action: 'start', code: c2, key: k2 })
  await post({ action: 'end', code: c2, key: k2 })
  const late = await post({ action: 'join', code: c2, name: 'Late Larry', ms: 5000 })
  ok(!!late.pid, 'after the practice round ends, late joiners can still get in for the real game')
  await post({ action: 'newRound', code: c2, key: k2 })
  await post({ action: 'start', code: c2, key: k2 })
  const p = await get({ code: c2 })
  const { canPlace } = await import('../lib/wingo.js')
  const spot = p.start.map((_, i) => i).find((i) => canPlace(p.start, i, p.current.num))
  const r = await post({ action: 'place', code: c2, pid: late.pid, token: late.token, n: p.current.n, cell: spot, double: true })
  ok(r.earned.total === 0 && r.grid.powers.double === 1, 'Double Trouble on a move that scores nothing is kept for later')
}
console.log(`All ${count} practice and leaderboard checks passed`)
