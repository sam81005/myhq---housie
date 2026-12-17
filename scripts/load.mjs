// 100 players at once against the real request handler (in-memory store with a simulated database delay).
// Counts database commands so we can estimate the cost of one real game. node scripts/load.mjs [players=100] [dbMs=3]
import { handle } from '../lib/server.js'
import { MAX_NUM, SIZE, inScoredLine, placesFor, validGrid } from '../lib/wingo.js'
import { getStore, resetMemoryStore } from '../lib/store.js'

const [players = 100, dbMs = 3] = process.argv.slice(2).map(Number)
const PER = 3000 // compressed: 3 s per number instead of 12
process.env.WINGO_NO_LIMITS = '1'
resetMemoryStore()
const s = getStore()
const ops = {}
let phase = 'setup'
for (const k of Object.keys(s)) {
  if (typeof s[k] !== 'function') continue
  const f = s[k].bind(s)
  s[k] = async (...a) => { ops[phase] = ops[phase] || {}; ops[phase][k] = (ops[phase][k] || 0) + 1; await new Promise((r) => setTimeout(r, dbMs)); return f(...a) }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const lat = {}
const errors = []
async function call(kind, req) {
  const t = performance.now()
  const r = await handle(req)
  ;(lat[kind] = lat[kind] || []).push(performance.now() - t)
  if (r.status >= 500) errors.push(`${kind} ${r.status} ${r.body.error}`)
  return r
}
const post = (kind, b) => call(kind, { method: 'POST', body: { ms: 5000, ...b }, ip: `10.0.${Math.floor(Math.random() * 4)}.1` })

const { code, adminKey: key } = (await post('create', { action: 'create', pin: 'myhq2026', total: 40 })).body
const m = JSON.parse(await s.get(`w2:${code}:meta`)); m.timing.per = PER; await s.set(`w2:${code}:meta`, JSON.stringify(m))
const ps = await Promise.all(Array.from({ length: players }, (_, i) => post('join', { action: 'join', code, name: `Player ${i + 1}` }).then((r) => ({ ...r.body, cells: r.body.grid.cells, scored: { rows: [], cols: [] }, dt: 1, ec: 2, i }))))
console.log(`${ps.filter((p) => p.pid).length} players joined`)
phase = 'game'
await post('start', { action: 'start', code, key })
const t0 = Date.now()
let over = false
let lastN = 0
let placed = 0, refused = 0, late = 0, skipped = 0, dts = 0, ecs = 0

// Each phone polls the room every second (no CDN cache: the worst case). The host page polls too.
const pollers = ps.map((p, i) => (async () => {
  await sleep(i * 10)
  while (!over) { await call('poll', { method: 'GET', query: { code } }); await sleep(1000) }
})())
const hostPoll = (async () => { while (!over) { await call('adminPoll', { method: 'GET', query: { code, key } }); await sleep(1000) } })()

async function play(p, n, num) {
  await sleep(150 + Math.random() * (PER * 0.6))
  if (Math.random() < 0.08) { const r = await post('pass', { action: 'pass', code, pid: p.pid, token: p.token, n }); if (r.status === 200) skipped++; return }
  let opts = placesFor(p.cells, num)
  if (!opts.length && p.ec > 0 && Math.random() < 0.5) {
    const j = p.cells.findIndex((v, k) => v && !m.start[k] && !inScoredLine(p.scored, k))
    if (j >= 0) {
      const r = await post('empty', { action: 'empty', code, pid: p.pid, token: p.token, cell: j })
      if (r.status === 200) { ecs++; p.ec--; p.cells = r.body.grid.cells; opts = placesFor(p.cells, num) }
    }
  }
  if (!opts.length) return
  const target = ((num - 1) / (MAX_NUM - 1)) * (2 * SIZE - 2)
  const cell = opts.sort((a, b) => Math.abs(Math.floor(a / SIZE) + (a % SIZE) - target) - Math.abs(Math.floor(b / SIZE) + (b % SIZE) - target))[0]
  const double = p.dt > 0 && n > 25 && Math.random() < 0.3
  // Some phones double-tap.
  const tries = Math.random() < 0.1 ? 2 : 1
  const rs = await Promise.all(Array.from({ length: tries }, () => post('place', { action: 'place', code, pid: p.pid, token: p.token, n, cell, double })))
  for (const r of rs) {
    if (r.status === 200) { placed++; p.cells = r.body.grid.cells; p.scored = r.body.grid.scored; if (double) { p.dt = 0; dts++ } }
    else if (/Time’s up/.test(r.body.error)) late++
    else refused++
  }
}

while (!over) {
  const r = await call('poll', { method: 'GET', query: { code } })
  const v = r.body
  if (v.status === 'ended') { over = true; break }
  if (v.current && v.current.n !== lastN) {
    lastN = v.current.n
    for (const p of ps) play(p, v.current.n, v.current.num)
  }
  await sleep(200)
}
await Promise.all([...pollers, hostPoll])
await sleep(500)
phase = 'end'
const pub = (await call('poll', { method: 'GET', query: { code } })).body
const mine = await Promise.all(ps.map((p) => post('me', { action: 'me', code, pid: p.pid, token: p.token })))
const okScores = ps.every((p, i) => pub.table.find((x) => x.id === p.pid)?.points === mine[i].body.grid.points)
const okGrids = mine.every((r) => validGrid(r.body.grid.cells))
const podium = pub.table.filter((r) => r.place && r.place <= 3)

const q = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(b.length * p))] }
console.log(`Game of 40 numbers took ${((Date.now() - t0) / 1000).toFixed(0)} s (compressed to ${PER / 1000} s per number), simulated database delay ${dbMs} ms per command`)
for (const [k, a] of Object.entries(lat)) console.log(`  ${k.padEnd(10)} ${String(a.length).padStart(6)} requests  p50 ${q(a, 0.5).toFixed(1)} ms  p95 ${q(a, 0.95).toFixed(1)} ms  p99 ${q(a, 0.99).toFixed(1)} ms  max ${Math.max(...a).toFixed(0)} ms`)
console.log(`Moves: ${placed} placed, ${skipped} skipped, ${dts} Double Trouble, ${ecs} Empty Cell, ${refused} double taps refused, ${late} too late`)
console.log(`Server errors: ${errors.length}${errors.length ? ` (${errors.slice(0, 3).join('; ')})` : ''}`)
console.log(`Every leaderboard score matches the phone's own score: ${okScores}; every grid still in order: ${okGrids}`)
console.log(`Podium: ${podium.map((r) => `#${r.place} ${r.name} ${r.points}`).join(', ')}; distinct places: ${new Set(podium.map((r) => r.place)).size === 3}`)
const sum = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0)
const g = ops.game || {}
console.log(`Database commands during the game: ${sum(g)} (${Object.entries(g).map(([k, v]) => `${k} ${v}`).join(', ')})`)
const pollCount = lat.poll.length + lat.adminPoll.length
const moveCount = (lat.place?.length || 0) + (lat.pass?.length || 0) + (lat.empty?.length || 0)
console.log(`JSON: polls ${pollCount}, moves ${moveCount}, joins ${players}`)
console.log(JSON.stringify({ ops, pollCount, moveCount, players, perMove: null }))
