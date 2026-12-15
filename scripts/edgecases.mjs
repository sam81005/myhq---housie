// Edge cases, forced with the in-memory store: node scripts/edgecases.mjs
import assert from 'node:assert/strict'
import { handle } from '../lib/server.js'
import { CELLS, LINES, lines, placesFor } from '../lib/wingo.js'
import { getStore, resetMemoryStore } from '../lib/store.js'

process.env.WINGO_NO_LIMITS = '1'
resetMemoryStore()
const s = getStore()
let count = 0
const ok = (c, m) => { assert.ok(c, m); count++; console.log('✓', m) }
const post = (b) => handle({ method: 'POST', body: { ms: 5000, ...b } })
const get = (q) => handle({ method: 'GET', query: q })
const meta = async (code) => JSON.parse(await s.get(`wg:${code}:meta`))
const setMeta = (m) => s.set(`wg:${m.code}:meta`, JSON.stringify(m))
async function room(names, opts = {}, rig) {
  const { code, adminKey: key } = (await post({ action: 'create', pin: 'myhq2026', ...opts })).body
  if (rig) { const m = await meta(code); rig(m); await setMeta(m) }
  const ps = []
  for (const name of names) ps.push((await post({ action: 'join', code, name })).body)
  return { code, key, ps }
}
const pub = async (code) => (await get({ code })).body
const put = (code, p, n, cell) => post({ action: 'place', code, pid: p.pid, token: p.token, n, cell })

// 1. Perfect grid: rig the deal so one player can fill everything; the game ends after that number.
{
  const sol = Array.from({ length: CELLS }, (_, i) => i + 1) // 1..25 row by row is in order
  const { code, key, ps: [asha, ravi] } = await room(['Asha', 'Ravi'], { total: 30 }, (m) => {
    m.start = sol.map((x, i) => (i % 6 === 0 ? x : 0)) // the diagonal is fixed
    m.order = [...sol.filter((x) => !m.start.includes(x)), ...Array.from({ length: 10 }, (_, i) => 40 + i)]
  })
  await post({ action: 'start', code, key })
  for (let n = 1; n <= 20; n++) {
    const num = (await pub(code)).current.num
    const r = await put(code, asha, n, num - 1)
    assert.equal(r.status, 200, r.body.error)
    if (n < 20) await post({ action: 'skip', code, key })
  }
  let p = await pub(code)
  ok(p.perfect?.name === 'Asha' && p.endN === 20, 'perfect grid: Asha fills all 25 boxes, game set to end after number 20')
  ok(p.status === 'playing', 'others still get the rest of number 20 to place it')
  const r = await put(code, ravi, 20, p.current.num - 1)
  ok(r.status === 200, 'Ravi can still place number 20')
  const r2 = await post({ action: 'skip', code, key })
  ok(r2.status === 409, 'no number 21 is dealt after a perfect grid')
  await post({ action: 'end', code, key })
  p = await pub(code)
  ok(p.status === 'ended' && p.table[0].name === 'Asha' && p.table[0].lines === LINES && p.table[0].place === 1, 'Asha wins the Full House with 10 points')
}

// 2. Ties: on equal points, whoever got there first is ahead (even on the same number).
{
  const { code, key, ps: [a, b, c] } = await room(['Amit', 'Bela', 'Chetan'], {}, (m) => {
    m.start = Array(CELLS).fill(0); m.start[0] = 1; m.start[1] = 2; m.start[2] = 3; m.start[3] = 4
    m.order = [5, 6, 7, 8, ...Array.from({ length: 26 }, (_, i) => 30 + i)]
  })
  await post({ action: 'start', code, key })
  await put(code, a, 1, 4); await new Promise((r) => setTimeout(r, 5)); await put(code, b, 1, 4) // both finish the top row with number 1, Amit first
  await post({ action: 'skip', code, key })
  await put(code, c, 2, 24) // 6 in the last box: no line
  await post({ action: 'skip', code, key })
  const t = (await pub(code)).table
  const place = (name) => t.find((x) => x.name === name).place
  ok(place('Amit') === 1 && place('Bela') === 2 && place('Chetan') === null, 'Amit and Bela both finish a row on number 1; Amit placed it first so he’s 1st; 0 points gets no place')
}

// 3. Moving the number back out of a finished line takes the point away again.
{
  const { code, key, ps: [a] } = await room(['Asha'], {}, (m) => {
    m.start = Array(CELLS).fill(0); m.start[0] = 1; m.start[1] = 2; m.start[2] = 3; m.start[3] = 4
    m.order = [9, ...Array.from({ length: 29 }, (_, i) => 30 + i)]
  })
  await post({ action: 'start', code, key })
  let r = await put(code, a, 1, 4)
  ok(r.body.gained === 1, 'finishing a row gives +1')
  r = await put(code, a, 1, 9)
  ok(r.body.gained === -1 && r.body.grid.lines === 0, 'moving it away takes the point back')
  ok((await pub(code)).table[0].lines === 0, 'leaderboard follows')
}

// 4. A late joiner gets the starting grid and can play the current number.
{
  const { code, key, ps: [a] } = await room(['Asha'])
  await post({ action: 'start', code, key })
  await post({ action: 'skip', code, key }); await post({ action: 'skip', code, key })
  const late = (await post({ action: 'join', code, name: 'Latecomer' })).body
  const p = await pub(code)
  ok(late.grid.cells.join() === p.start.join(), 'late joiner gets the starting grid')
  const spot = placesFor(late.grid.cells, p.current.num)[0]
  ok(spot == null || (await put(code, late, p.current.n, spot)).status === 200, 'late joiner can place the current number')
  ok((await put(code, late, 1, 0)).status === 409, 'but not numbers that are already locked')
}

// 5. Pause freezes the timer for everyone; numbers can still be placed while paused.
{
  const { code, key, ps: [a] } = await room(['Asha'])
  await post({ action: 'start', code, key })
  const m = await meta(code)
  m.timing.startAt = Date.now() - 14000 // 1 second left on number 1
  await setMeta(m)
  await post({ action: 'pause', code, key })
  const m2 = await meta(code)
  m2.timing.pausedAt -= 60000 // pretend the pause was a minute ago
  m2.timing.startAt -= 60000
  await setMeta(m2)
  let p = await pub(code)
  ok(p.current.n === 1, 'paused for a minute: still number 1')
  const spot = placesFor(p.start, p.current.num)[0]
  ok(spot == null || (await put(code, a, 1, spot)).status === 200, 'can still place while paused')
  await post({ action: 'resume', code, key })
  p = await pub(code)
  ok(p.current.n === 1, 'resume picks up with the same second left')
}

// 6. Host ends early: nothing after the current number counts, the results show at once.
{
  const { code, key, ps: [a] } = await room(['Asha'])
  await post({ action: 'start', code, key })
  await post({ action: 'end', code, key })
  const p = await pub(code)
  ok(p.status === 'ended' && p.current === null, 'ended at once')
  ok((await put(code, a, 1, 0)).status === 409, 'no moves after the host ends it')
  ok((await post({ action: 'join', code, name: 'Late' })).status === 409, 'no joining a finished game')
}

// 7. Timer runs out on its own: the game ends without the host pressing anything.
{
  const { code, key } = await room(['Asha'], { per: 10, total: 25 })
  await post({ action: 'start', code, key })
  const m = await meta(code)
  m.timing.startAt = Date.now() - 25 * 10000 - 10
  await setMeta(m)
  ok((await pub(code)).status === 'ended', 'after 25 × 10 s the game ends on its own')
}

// 8. Two quick taps: the second move replaces the first, the grid stays in order.
{
  const { code, key, ps: [a] } = await room(['Asha'])
  await post({ action: 'start', code, key })
  const p = await pub(code)
  const spots = placesFor(p.start, p.current.num)
  const rs = await Promise.all(spots.slice(0, 2).map((i) => put(code, a, 1, i)))
  const g = (await get({ code, key })).body.grids[a.pid].cells
  ok(rs.every((r) => r.status === 200) && g.filter((x) => x === p.current.num).length === 1, 'two quick taps leave the number in one box only')
}
// 9. Lightning round: the last 5 numbers are faster, and a shout-out says what was finished.
{
  const { code, key, ps: [a] } = await room(['Asha'], { per: 20, total: 25 }, (m) => {
    m.start = Array(CELLS).fill(0); m.start[0] = 1; m.start[1] = 2; m.start[2] = 3; m.start[3] = 4
    m.order = [...Array.from({ length: 20 }, (_, i) => 30 + i), 9, 50, 51, 52, 53]
  })
  await post({ action: 'start', code, key })
  const m = await meta(code)
  ok(m.timing.fast === 10000, 'lightning numbers get 10 s when the rest get 20 s')
  m.timing.startAt = Date.now() - 20 * 20000 - 100 // number 21 just started
  await setMeta(m)
  let p = await pub(code)
  ok(p.current.n === 21 && p.lightning, 'number 21 is the first lightning number')
  const r = await put(code, a, 21, 4)
  ok(r.status === 200 && r.body.gained === 1, 'Asha finishes the top row with 9')
  p = await pub(code)
  ok(p.table[0].what === 'Row 1' && p.table[0].gain === 1, 'the big screen gets “Asha finished Row 1”')
  m.timing.startAt = Date.now() - (20 * 20000 + 10000) - 100 // 10 s later: number 22
  await setMeta(m)
  ok((await pub(code)).current.n === 22, '10 s later, number 22')
  m.timing.startAt = Date.now() - (20 * 20000 + 5 * 10000) - 10
  await setMeta(m)
  ok((await pub(code)).status === 'ended', 'the game ends after 20 × 20 s + 5 × 10 s')
}
{
  const { code, key } = await room(['Asha'], { per: 15, total: 30, lightning: false })
  ok((await meta(code)).timing.fast === 0, 'the lightning round can be switched off')
}
console.log(`All ${count} edge cases passed`)
