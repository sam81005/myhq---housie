// Server and rules tests with the in-memory store: node scripts/test-api.mjs
import assert from 'node:assert/strict'
import { handle } from '../lib/server.js'
import { CELLS, LINES, MAX_NUM, SIZE, canPlace, clock, lines, makeRound, placesFor, rank, validGrid } from '../lib/wingo.js'
import { getStore, resetMemoryStore } from '../lib/store.js'

// ---- rules ----
for (let i = 0; i < 3000; i++) {
  const total = [35, 40, 45, 50][i % 4]
  const { start, order } = makeRound(total)
  assert.ok(validGrid(start), 'starting grid in order')
  assert.equal(start.filter(Boolean).length, SIZE)
  assert.equal(order.length, total)
  assert.equal(new Set(order).size, total)
  assert.ok(order.every((x) => !start.includes(x) && x >= 1 && x <= MAX_NUM))
}
console.log(`✓ 3000 rounds: ${SIZE}×${SIZE} starting grids in order, 35–50 different numbers dealt`)
const at = (r, c) => r * SIZE + c
const g = Array(CELLS).fill(0)
g[at(0, 0)] = 10; g[at(0, 2)] = 20; g[at(2, 0)] = 30
assert.ok(canPlace(g, at(0, 1), 15) && !canPlace(g, at(0, 1), 25) && !canPlace(g, at(0, 1), 5), 'row order')
assert.ok(canPlace(g, at(1, 0), 25) && !canPlace(g, at(1, 0), 35) && !canPlace(g, at(1, 0), 9), 'column order')
assert.ok(!canPlace(g, at(0, 0), 11), 'filled cell refused')
assert.ok(!canPlace(g, at(0, 3), 20), 'same number twice refused')
assert.ok(canPlace(g, at(1, 1), 12), 'diagonals do not matter')
const full = Array.from({ length: CELLS }, (_, i) => i + 1)
assert.equal(lines(full).count, LINES)
assert.ok(validGrid(full))
console.log('✓ placing rules: rows go up, columns go up, diagonals free')
const t = { startAt: 1000, per: 10000, total: 3, pausedAt: 0, pausedMs: 0 }
assert.equal(clock(t, 1000).n, 1)
assert.equal(clock(t, 10999).n, 1)
assert.equal(clock(t, 11000).n, 2)
assert.equal(clock(t, 31000).over, true)
assert.equal(clock({ ...t, pausedAt: 15000 }, 99999).n, 2, 'paused clock stands still')
const lt = { startAt: 1000, per: 15000, total: 30, fast: 8000, pausedAt: 0, pausedMs: 0 }
assert.equal(clock(lt, 1000 + 25 * 15000 - 1).n, 25)
assert.equal(clock(lt, 1000 + 25 * 15000).n, 26, 'lightning starts at number 26')
assert.equal(clock(lt, 1000 + 25 * 15000).lightning, true)
assert.equal(clock(lt, 1000 + 25 * 15000 + 8000).n, 27, 'lightning numbers last 8 s')
assert.equal(clock(lt, 1000 + 25 * 15000 + 5 * 8000).over, true)
assert.equal(clock({ ...lt, endN: 10 }, 1000 + 10 * 15000).over, true, 'ending early stops the clock')
const ranked = rank([{ name: 'A', lines: 3, at: 900 }, { name: 'B', lines: 5, at: 2000 }, { name: 'C', lines: 3, at: 700 }, { name: 'D', lines: 3, at: 700 }, { name: 'E', lines: 0, at: 0 }, { name: 'F', lines: 3, at: 705 }])
assert.deepEqual(ranked.map((r) => `${r.name}${r.place}`), ['B1', 'C2', 'D2', 'F4', 'A5', 'Enull'], 'on equal points the first to get there is ahead; only an exact tie shares')
console.log('✓ shared timer and ranking')

// ---- server ----
resetMemoryStore()
process.env.WINGO_NO_LIMITS = '1'
const post = async (b) => handle({ method: 'POST', body: { ms: 5000, ...b } })
const get = async (q) => handle({ method: 'GET', query: q })
const s = getStore()
const meta = async (code) => JSON.parse(await s.get(`wg:${code}:meta`))
const setMeta = async (m) => s.set(`wg:${m.code}:meta`, JSON.stringify(m))

let r = await post({ action: 'create', pin: 'nope' })
assert.equal(r.status, 403)
r = await post({ action: 'create', pin: 'myhq2026', title: 'Friday Wingo', per: 20, total: 35 })
assert.equal(r.status, 200)
const { code, adminKey: key } = r.body
let m = await meta(code)
assert.equal(m.timing.per, 20000)
assert.equal(m.timing.total, 35)
console.log('✓ room', code, 'with 20 s per number and 35 numbers')

const ps = []
for (const name of ['Asha', 'Ravi', 'Meera', 'Kabir']) {
  r = await post({ action: 'join', code, name })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.deepEqual(r.body.grid.cells, m.start, 'everyone starts with the same grid')
  ps.push(r.body)
}
r = await post({ action: 'join', code, name: 'asha' })
assert.equal(r.status, 409, 'duplicate name refused')
r = await post({ action: 'join', code, name: 'Asha', pid: ps[0].pid, token: ps[0].token })
assert.equal(r.body.rejoined, true)
console.log('✓ joins, duplicates, rejoin')

const [asha, ravi, meera, kabir] = ps
r = await post({ action: 'place', code, pid: asha.pid, token: asha.token, n: 1, cell: 0 })
assert.equal(r.status, 409, 'cannot place before the start')
r = await post({ action: 'start', code, key: 'wrong' })
assert.equal(r.status, 403, 'players cannot start')
r = await post({ action: 'start', code, key })
assert.equal(r.status, 200)

let pub = (await get({ code })).body
assert.equal(pub.status, 'playing')
assert.equal(pub.current.n, 1)
assert.equal(pub.calls.length, 1)
assert.ok(!('order' in pub), 'future numbers stay secret')
const num1 = pub.current.num
const grid = asha.grid.cells
const spot = placesFor(grid, num1)[0]
r = await post({ action: 'place', code, pid: asha.pid, token: asha.token, n: 1, cell: spot })
assert.equal(r.status, 200, JSON.stringify(r.body))
assert.equal(r.body.grid.cells[spot], num1)
const other = placesFor(grid, num1).find((i) => i !== spot)
if (other != null) {
  r = await post({ action: 'place', code, pid: asha.pid, token: asha.token, n: 1, cell: other })
  assert.equal(r.status, 200)
  assert.equal(r.body.grid.cells[spot], 0, 'moved, old box empty')
  assert.equal(r.body.grid.cells[other], num1)
}
r = await post({ action: 'place', code, pid: asha.pid, token: asha.token, n: 1, cell: -1 })
assert.equal(r.body.grid.cells.includes(num1), false, 'taken back')
const bad = grid.findIndex((x, i) => !x && !canPlace(grid, i, num1))
if (bad >= 0) {
  r = await post({ action: 'place', code, pid: asha.pid, token: asha.token, n: 1, cell: bad })
  assert.equal(r.status, 409, 'out-of-order move refused by the server')
}
r = await post({ action: 'place', code, pid: asha.pid, token: asha.token, n: 2, cell: 1 })
assert.equal(r.status, 409, 'cannot place a number not dealt yet')
r = await post({ action: 'place', code, pid: asha.pid, token: 'stolen', n: 1, cell: spot })
assert.equal(r.status, 403, 'wrong token refused')
await post({ action: 'place', code, pid: asha.pid, token: asha.token, n: 1, cell: spot })
console.log('✓ place, move, take back, wrong order refused, future number refused')

// Time runs out for number 1: just after → grace; well after → locked.
m = await meta(code)
m.timing.startAt = Date.now() - m.timing.per - 500 // number 2 started half a second ago
await setMeta(m)
r = await post({ action: 'place', code, pid: ravi.pid, token: ravi.token, n: 1, cell: spot })
assert.equal(r.status, 200, 'a tap within 2 seconds of the lock still counts')
m.timing.startAt = Date.now() - m.timing.per - 5000
await setMeta(m)
r = await post({ action: 'place', code, pid: meera.pid, token: meera.token, n: 1, cell: spot })
assert.equal(r.status, 409, 'locked after the grace')
console.log('✓ numbers lock when their time is up (2 s grace)')

// Pause, resume, skip.
await post({ action: 'pause', code, key })
const atPause = (await get({ code })).body.current.n
await new Promise((res) => setTimeout(res, 50))
assert.equal((await get({ code })).body.current.n, atPause)
await post({ action: 'resume', code, key })
r = await post({ action: 'skip', code, key })
assert.equal(r.body.n, atPause + 1)
assert.equal((await get({ code })).body.current.n, atPause + 1)
console.log('✓ pause, resume, deal next number now')

// Play the rest with a simple strategy for every player, skipping ahead each number.
const cells = {}
for (const p of ps) cells[p.pid] = (await post({ action: 'me', code, pid: p.pid, token: p.token })).body.grid.cells
for (;;) {
  pub = (await get({ code })).body
  if (pub.status !== 'playing') break
  const { n, num } = pub.current
  for (const p of ps) {
    const opts = placesFor(cells[p.pid], num)
    if (!opts.length) continue
    const pick = p === kabir ? opts[opts.length - 1] : opts[0]
    r = await post({ action: 'place', code, pid: p.pid, token: p.token, n, cell: pick })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    cells[p.pid] = r.body.grid.cells
  }
  r = await post({ action: 'skip', code, key })
  if (r.status !== 200) { await post({ action: 'end', code, key }); break }
}
pub = (await get({ code })).body
assert.equal(pub.status, 'ended')
for (const p of ps) {
  assert.ok(validGrid(cells[p.pid]), 'every grid still in order')
  const row = pub.table.find((x) => x.id === p.pid)
  assert.equal(row.lines, lines(cells[p.pid]).count, 'score matches the grid')
}
assert.ok(pub.table[0].lines >= pub.table[pub.table.length - 1].lines)
r = await post({ action: 'place', code, pid: asha.pid, token: asha.token, n: pub.total, cell: 0 })
assert.equal(r.status, 409, 'no moves after the end')
console.log('✓ full game:', pub.table.map((x) => `${x.name} ${x.lines} (place ${x.place})`).join(', '))

// Admin view, removal, new round.
const adm = (await get({ code, key })).body
assert.equal(Object.keys(adm.grids).length, 4)
await post({ action: 'remove', code, key, pid: kabir.pid })
pub = (await get({ code })).body
assert.ok(!pub.table.some((x) => x.id === kabir.pid), 'removed player leaves the scores')
await post({ action: 'newRound', code, key, per: 10, total: 45 })
pub = (await get({ code })).body
assert.equal(pub.status, 'lobby')
assert.equal(pub.round, 2)
assert.equal(pub.total, 45)
assert.ok(pub.table.every((x) => x.lines === 0), 'scores reset')
r = await post({ action: 'me', code, pid: asha.pid, token: asha.token })
assert.deepEqual(r.body.grid.cells, pub.start, 'fresh grid for the new game')
console.log('✓ admin view, removal, new game resets')
console.log('All server tests passed')
