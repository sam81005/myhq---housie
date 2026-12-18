// Rules and server tests with the in-memory store: node scripts/test-api.mjs
import assert from 'node:assert/strict'
import { handle } from '../lib/server.js'
import { CELLS, MAX_NUM, SIZE, canPlace, clock, lines, makeRound, rank, scorePlacement, validGrid } from '../lib/wingo.js'
import { getStore, resetMemoryStore } from '../lib/store.js'

let count = 0
const ok = (c, m) => { assert.ok(c, m); count++; console.log('✓', m) }

// ---------- rules ----------
for (let i = 0; i < 3000; i++) {
  const total = [35, 40, 45, 50][i % 4]
  const { start, order } = makeRound(total)
  assert.ok(validGrid(start))
  assert.equal(start.filter(Boolean).length, SIZE)
  assert.equal(new Set(order).size, total)
  assert.ok(order.every((x) => !start.includes(x) && x >= 1 && x <= MAX_NUM))
}
ok(true, '3000 rounds: starting grids in order, all numbers different, none already on the grid')
const at = (r, c) => r * SIZE + c
const g0 = Array(CELLS).fill(0)
g0[at(0, 0)] = 10; g0[at(0, 2)] = 20; g0[at(2, 0)] = 30
ok(canPlace(g0, at(0, 1), 15) && !canPlace(g0, at(0, 1), 25) && !canPlace(g0, at(0, 1), 5) && !canPlace(g0, at(0, 1), 10), 'rows must go up left to right, strictly')
ok(canPlace(g0, at(1, 0), 25) && !canPlace(g0, at(1, 0), 35) && !canPlace(g0, at(1, 0), 9) && !canPlace(g0, at(1, 0), 30), 'columns must go up top to bottom, strictly')
ok(canPlace(g0, at(1, 1), 12) && canPlace(g0, at(1, 1), 5), 'diagonals don’t matter')
// scoring
const S0 = { scored: { rows: [], cols: [] }, lines: 0, ach: {} }
const both = Array(CELLS).fill(0)
for (let c = 0; c < SIZE; c++) both[at(0, c)] = c + 1
for (let r = 1; r < SIZE; r++) both[at(r, SIZE - 1)] = 10 * r
let e = scorePlacement(S0, both, at(0, SIZE - 1), { n: 15 }).earned
ok(e.base === 130 && e.total === 130, 'row and column with one placement: 50 + 50 + 30 = 130')
e = scorePlacement(S0, both, at(0, SIZE - 1), { n: 15, double: true }).earned
ok(e.base === 260, 'the same with Double Trouble: 260')
e = scorePlacement(S0, both, at(0, SIZE - 1), { n: 3, double: true }).earned
ok(e.base === 260 && e.bonus === 20 && e.total === 280, 'Early Bird +20 is added on top and is not doubled')
const st = scorePlacement(S0, both, at(0, SIZE - 1), { n: 15 }).state
e = scorePlacement(st, both, at(0, SIZE - 1), { n: 16 }).earned
ok(e.total === 0, 'a line already scored never scores again')
// tie-breaks
const T = rank([
  { name: 'A', points: 100, lines: 2, doubles: 0, powers: 1, at: 5, draw: 0.5, played: true },
  { name: 'B', points: 100, lines: 2, doubles: 0, powers: 0, at: 9, draw: 0.5, played: true },
  { name: 'C', points: 100, lines: 2, doubles: 1, powers: 2, at: 9, draw: 0.5, played: true },
  { name: 'D', points: 130, lines: 1, doubles: 0, powers: 2, at: 9, draw: 0.5, played: true },
  { name: 'E', points: 100, lines: 3, doubles: 0, powers: 2, at: 9, draw: 0.5, played: true },
  { name: 'F', points: 100, lines: 2, doubles: 0, powers: 1, at: 5, draw: 0.1, played: true },
  { name: 'G', points: 0, played: false },
])
ok(T.map((r) => `${r.name}${r.place ?? '-'}`).join(' ') === 'D1 E2 C3 B4 F5 A6 G-', 'ties: points, then lines, then two-line moves, then fewer power-ups, then time, then the draw; no shared places')
const tc = { startAt: 1000, per: 12000, total: 40, fast: 0, pausedAt: 0, pausedMs: 0 }
ok(clock(tc, 1000 + 12000 * 39 + 5).n === 40 && clock(tc, 1000 + 12000 * 40).over, 'a new number every 12 s, 40 numbers')

// ---------- server ----------
resetMemoryStore()
process.env.WINGO_NO_LIMITS = '1'
const s = getStore()
const post = (b) => handle({ method: 'POST', body: { ms: 5000, ...b } })
const get = (q) => handle({ method: 'GET', query: q })
const meta = async (code) => JSON.parse(await s.get(`w2:${code}:meta`))
const setMeta = (m) => s.set(`w2:${m.code}:meta`, JSON.stringify(m))
const pub = async (code) => (await get({ code })).body
async function room(names, opts = {}, rig) {
  const r = await post({ action: 'create', pin: 'myhq2026', ...opts })
  const { code, adminKey: key } = r.body
  if (rig) { const m = await meta(code); rig(m); await setMeta(m) }
  const ps = []
  for (const name of names) ps.push((await post({ action: 'join', code, name })).body)
  return { code, key, ps }
}
const put = (code, p, n, cell, double) => post({ action: 'place', code, pid: p.pid, token: p.token, n, cell, double })
const skipTo = async (code, key, n) => { while ((await pub(code)).current.n < n) await post({ action: 'skip', code, key }) }

// Defaults
{
  const { code } = await room([])
  const m = await meta(code)
  ok(m.timing.per === 12000 && m.timing.total === 40 && !m.timing.fast, 'defaults: 12 s per number, 40 numbers, no lightning round')
}

// 1. Place once, no moving, skip, expiry, no hints from the server.
{
  const { code, key, ps: [asha, ravi] } = await room(['Asha', 'Ravi'])
  await post({ action: 'start', code, key })
  const p = await pub(code)
  const num = p.current.num
  const good = p.start.map((_, i) => i).filter((i) => canPlace(p.start, i, num))
  const bad = p.start.map((_, i) => i).filter((i) => !p.start[i] && !canPlace(p.start, i, num))
  if (bad.length) {
    const r = await put(code, asha, 1, bad[0])
    ok(r.status === 409 && r.body.error === 'Doesn’t fit there.', 'a wrong box is refused with a neutral message (no hint where it would fit)')
  }
  let r = await put(code, asha, 1, good[0])
  ok(r.status === 200 && r.body.grid.cells[good[0]] === num, 'placed in an empty box')
  r = await put(code, asha, 1, good[1] ?? good[0])
  ok(r.status === 409, 'each number can be placed only once: no moving it afterwards')
  r = await put(code, asha, 1, p.start.findIndex(Boolean))
  ok(r.status === 409, 'fixed numbers can’t be overwritten')
  r = await post({ action: 'pass', code, pid: ravi.pid, token: ravi.token, n: 1 })
  ok(r.status === 200 && r.body.grid.skipped[1], 'Ravi skips the number')
  r = await put(code, ravi, 1, good[0])
  ok(r.status === 409, 'a skipped number can’t be placed afterwards')
  const m = await meta(code)
  m.timing.startAt = Date.now() - m.timing.per - 700
  await setMeta(m)
  r = await put(code, ravi, 1, good[0])
  ok(r.status === 409, 'late placements are refused once the 12 s are up')
  ok(!JSON.stringify(p).includes('order') && p.calls.length === 1, 'players can’t see upcoming numbers')
}

// 2. Two lines in one move with Double Trouble; invalid attempt doesn't use it up; Early Bird.
{
  const { code, key, ps: [a, b] } = await room(['Amit', 'Bela'], {}, (m) => {
    m.start = Array(CELLS).fill(0)
    for (let c = 0; c < SIZE - 1; c++) m.start[at(0, c)] = c + 1
    for (let r = 1; r < SIZE; r++) m.start[at(r, SIZE - 1)] = 10 * r
    m.start[at(2, 0)] = 6
    m.order = [7, 8, 61, 62, 63, 64, ...Array.from({ length: 34 }, (_, i) => 65 + i)]
  })
  await post({ action: 'start', code, key })
  let r = await put(code, a, 1, at(1, 0), true)
  ok(r.status === 409, 'Amit tries 7 in a wrong box with Double Trouble on: refused')
  r = await post({ action: 'me', code, pid: a.pid, token: a.token })
  ok(r.body.grid.powers.double === 1, 'the refused try didn’t use up Double Trouble')
  r = await put(code, a, 1, at(0, SIZE - 1), true)
  ok(r.status === 200 && r.body.earned.base === 260 && r.body.earned.bonus === 20 && r.body.grid.points === 280, 'Amit: row + column with Double Trouble = 260, plus Early Bird 20 = 280')
  ok(r.body.labels.join(' | ') === '+260 DOUBLE TROUBLE | +20 EARLY BIRD', 'his phone shows “+260 DOUBLE TROUBLE” and “+20 EARLY BIRD”')
  ok(r.body.grid.powers.double === 0, 'Double Trouble is used up')
  r = await put(code, b, 1, at(0, SIZE - 1))
  ok(r.body.earned.base === 130 && r.body.grid.points === 150, 'Bela: the same move without it = 130 + 20')
  await post({ action: 'skip', code, key })
  r = await put(code, a, 2, at(1, 1), true)
  ok(r.status === 409, 'Double Trouble can’t be used twice')
  // features
  const p = await pub(code)
  ok(p.feat && /Amit used Double Trouble and earned 260/.test(p.feat.text), `pop-up for everyone: “${p.feat?.text}”`)
  const again = await pub(code)
  ok(again.feat?.text === p.feat.text, 'no new pop-up within the next 17 s (no spam), Bela isn’t stacked on top')
  ok(p.table[0].name === 'Amit' && p.table[0].points === 280 && p.table[1].points === 150, 'leaderboard: Amit 280, Bela 150')
}

// 3. Achievements: Hat-trick at 3 lines, Mastermind at 5, Untouched at the end; Empty Cell rules.
{
  const { code, key, ps: [z, y] } = await room(['Zoya', 'Yash'], { total: 35 }, (m) => {
    m.start = Array(CELLS).fill(0)
    for (let r = 0; r < 5; r++) for (let c = 0; c < SIZE - 1; c++) m.start[at(r, c)] = 10 * r + c + 1
    m.order = [6, 16, 26, 36, 46, ...Array.from({ length: 30 }, (_, i) => 60 + i)]
  })
  await post({ action: 'start', code, key })
  let r
  for (let n = 1; n <= 5; n++) {
    r = await put(code, z, n, at(n - 1, SIZE - 1))
    if (n === 1) ok(r.body.earned.total === 70, 'first row: 50 + Early Bird 20')
    if (n === 3) ok(r.body.earned.total === 80 && r.body.labels.includes('+30 HAT-TRICK'), 'third line: 50 + Hat-trick 30')
    if (n === 5) ok(r.body.earned.total === 100 && r.body.labels.includes('+50 MASTERMIND'), 'fifth line: 50 + Mastermind 50')
    await post({ action: 'skip', code, key })
  }
  ok(r.body.grid.points === 350, 'Zoya: 5 × 50 + 20 + 30 + 50 = 350')
  // Yash places 60 in the corner, then uses Empty Cell
  const E = at(5, SIZE - 1)
  await put(code, y, 6, E)
  await post({ action: 'skip', code, key })
  r = await post({ action: 'empty', code, pid: y.pid, token: y.token, cell: at(0, 0) })
  ok(r.status === 409, 'Empty Cell can’t remove a fixed number')
  r = await post({ action: 'empty', code, pid: z.pid, token: z.token, cell: at(0, SIZE - 1) })
  ok(r.status === 409, 'Empty Cell can’t remove a number in a scored line')
  r = await post({ action: 'empty', code, pid: y.pid, token: y.token, cell: E })
  ok(r.status === 200 && r.body.grid.cells[E] === 0 && r.body.grid.powers.empty === 1, 'Yash removes his 60: the box is empty again, 1 Empty Cell left')
  r = await put(code, y, 6, E)
  ok(r.status === 409, 'the removed number is gone for good')
  r = await put(code, y, 7, E)
  ok(r.status === 200 && r.body.grid.cells[E] === 61, 'the number being dealt (61) can still be placed after using Empty Cell')
  await post({ action: 'skip', code, key })
  r = await post({ action: 'empty', code, pid: y.pid, token: y.token, cell: E })
  ok(r.status === 200 && r.body.grid.powers.empty === 0, 'second Empty Cell works')
  await put(code, y, 8, E)
  r = await post({ action: 'empty', code, pid: y.pid, token: y.token, cell: E })
  ok(r.status === 409, 'only 2 Empty Cells per game')
  await post({ action: 'end', code, key })
  const p = await pub(code)
  const zoya = p.table.find((x) => x.name === 'Zoya')
  ok(zoya.points === 380 && zoya.ach.includes('untouched'), 'at the end Zoya gets Untouched (5 lines, no Empty Cell): 380')
  r = await post({ action: 'me', code, pid: z.pid, token: z.token })
  ok(r.body.grid.points === 380 && r.body.grid.ach.untouched, 'her phone shows 380 and the Untouched badge')
}

// 4. Hidden leaderboard for the final 5 numbers; host still sees it; podium order at the end.
{
  const names = ['P1', 'P2', 'P3', 'P4']
  const { code, key, ps } = await room(names, { total: 35 })
  await post({ action: 'start', code, key })
  const m = await meta(code)
  m.timing.startAt = Date.now() - 30 * 12000 - 100 // number 31 of 35
  await setMeta(m)
  const p = await pub(code)
  ok(p.hidden && p.table === null && p.current.n === 31, 'final 5 numbers: the leaderboard is hidden from players (not even sent)')
  const adm = (await get({ code, key })).body
  ok(Array.isArray(adm.table) && adm.table.length === 4, 'the host still sees the full leaderboard')
  for (const q of ps) await post({ action: 'pass', code, pid: q.pid, token: q.token, n: 31 })
  await post({ action: 'end', code, key })
  const e2 = await pub(code)
  ok(!e2.hidden && e2.table.filter((r) => r.place && r.place <= 3).length === 3, 'after the end: the table is back with exactly 3 different places on the podium')
  ok(!adm.table.some((r) => /host/i.test(r.name)), 'the host is never a player on the leaderboard')
}

// 5. Rapid double taps: only one placement goes through.
{
  const { code, key, ps: [a] } = await room(['Asha'])
  await post({ action: 'start', code, key })
  const p = await pub(code)
  const spots = p.start.map((_, i) => i).filter((i) => canPlace(p.start, i, p.current.num))
  const rs = await Promise.all([put(code, a, 1, spots[0], true), put(code, a, 1, spots[1] ?? spots[0], true), put(code, a, 1, spots[0], true)])
  const g = (await get({ code, key })).body.grids[a.pid]
  ok(rs.filter((r) => r.status === 200).length === 1 && g.cells.filter((x) => x === p.current.num).length === 1 && g.powers.double === 1, 'three rapid taps: one placement; Double Trouble kept because that move scored nothing')
}

// 6. Reconnect: everything comes back.
{
  const { code, key, ps: [a] } = await room(['Asha'], {}, (m) => {
    m.start = Array(CELLS).fill(0)
    for (let c = 0; c < SIZE - 1; c++) m.start[at(0, c)] = c + 1
    m.order = [8, ...Array.from({ length: 39 }, (_, i) => 20 + i)]
  })
  await post({ action: 'start', code, key })
  await put(code, a, 1, at(0, SIZE - 1), true)
  const r = await post({ action: 'join', code, name: 'Asha', pid: a.pid, token: a.token })
  ok(r.body.rejoined && r.body.grid.points === 120 && r.body.grid.powers.double === 0 && r.body.grid.powers.empty === 2 && r.body.grid.ach.early && r.body.grid.cells[at(0, SIZE - 1)] === 8, 'after a refresh: grid, 120 points, power-ups left and Early Bird all restored')
}
// 7. Pop-ups: one at a time, at most every ~17 s, a new leader is called out, the same player isn't featured twice in a row.
{
  const { code, key, ps: [a, b] } = await room(['Asha', 'Ravi'], {}, (m) => {
    m.start = Array(CELLS).fill(0)
    for (let c = 0; c < SIZE - 1; c++) m.start[at(0, c)] = c + 1
    for (let r = 1; r < SIZE; r++) m.start[at(r, SIZE - 1)] = 10 * r
    for (let c = 0; c < SIZE - 1; c++) m.start[at(5, c)] = 60 + c
    m.start[at(5, SIZE - 1)] = 0
    m.order = [7, 70, ...Array.from({ length: 38 }, (_, i) => 71 + (i % 19))]
  })
  const back = async (ms) => { const k = `w2:${code}:feat:1`; const f = JSON.parse(await s.get(k)); f.at -= ms; f.snap -= ms; await s.set(k, JSON.stringify(f)) }
  await post({ action: 'start', code, key })
  await put(code, a, 1, at(0, SIZE - 1)) // top row + right column... column isn't full yet: one line
  let p = await pub(code)
  ok(/Asha/.test(p.feat?.text || ''), `first pop-up: “${p.feat?.text}”`)
  await post({ action: 'skip', code, key })
  await new Promise((r) => setTimeout(r, 5)) // the in-memory test store is fast enough to land both moves in the same millisecond
  await put(code, b, 2, at(5, SIZE - 1)) // bottom row with 70
  p = await pub(code)
  ok(/Asha/.test(p.feat.text), 'Ravi’s score waits: no second pop-up within 17 s')
  await back(18000)
  await new Promise((r) => setTimeout(r, 1100))
  p = await pub(code)
  ok(/Ravi/.test(p.feat?.text || ''), `17 s later, the next one: “${p.feat?.text}”`)
  const t = p.table
  if (!(t[0].name === 'Asha' && t[0].points === t[1].points && !/took the lead/.test(p.feat.text))) console.log('DEBUG', JSON.stringify((await get({ code, key })).body.table), JSON.stringify(await s.hgetall(`w2:${code}:scores:1`)))
  ok(t[0].name === 'Asha' && t[0].points === t[1].points && !/took the lead/.test(p.feat.text), 'Ravi ties Asha on 70, but Asha got there first, so she stays 1st and there’s no lead pop-up')
}
console.log(`All ${count} server tests passed`)
