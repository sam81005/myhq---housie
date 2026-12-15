// A full scripted Wingo game against the real database: GET /api/room?selftest=1&pin=<host PIN>
// Creates a test room, 6 players, moves (good and bad), a removal, the whole deal, the winners and a new game.
import { handle } from './server.js'
import { canPlace, lines, placesFor, validGrid } from './wingo.js'

export async function selfTest(pin) {
  const log = []
  const t0 = Date.now()
  const ok = (cond, msg) => { if (!cond) throw new Error(`FAILED: ${msg}`); log.push(`✓ ${msg}`) }
  const post = async (b) => handle({ method: 'POST', body: { ms: 5000, ...b } })
  const get = async (q) => handle({ method: 'GET', query: q })
  try {
    let r = await post({ action: 'create', pin, title: 'Self test', per: 10, total: 25 })
    ok(r.status === 200, 'room created')
    const { code, adminKey: key } = r.body
    const names = ['Asha', 'Ravi', 'Meera', 'Kabir', 'Zoya', 'Dev']
    const ps = []
    for (const name of names) { r = await post({ action: 'join', code, name }); ok(r.status === 200, `${name} joined`); ps.push(r.body) }
    ok(ps.every((p) => p.grid.cells.join() === ps[0].grid.cells.join()), 'everyone has the same starting grid')
    r = await post({ action: 'join', code, name: 'asha' })
    ok(r.status === 409, 'duplicate name refused')
    r = await post({ action: 'start', code, key: 'wrong' })
    ok(r.status === 403, 'player cannot start the game')
    r = await post({ action: 'remove', code, key, pid: ps[5].pid })
    r = await post({ action: 'me', code, pid: ps[5].pid, token: ps[5].token })
    ok(r.body.removed === true, 'Dev removed and sees it')
    r = await post({ action: 'start', code, key })
    ok(r.status === 200, 'game started')
    let pub = (await get({ code })).body
    ok(pub.current?.n === 1 && !('order' in pub), 'first number dealt, the rest kept secret')
    r = await post({ action: 'place', code, pid: ps[0].pid, token: ps[0].token, n: 2, cell: 0 })
    ok(r.status === 409, 'cannot place a number before it is dealt')
    const start = ps[0].grid.cells
    const badCell = start.findIndex((x, i) => !x && !canPlace(start, i, pub.current.num))
    if (badCell >= 0) {
      r = await post({ action: 'place', code, pid: ps[0].pid, token: ps[0].token, n: 1, cell: badCell })
      ok(r.status === 409, 'out-of-order move refused')
    }
    const cells = Object.fromEntries(ps.slice(0, 5).map((p) => [p.pid, p.grid.cells]))
    let moves = 0
    for (let guard = 0; guard < 60; guard++) {
      pub = (await get({ code })).body
      if (pub.status !== 'playing') break
      const { n, num } = pub.current
      for (const [i, p] of ps.slice(0, 5).entries()) {
        const opts = placesFor(cells[p.pid], num)
        if (!opts.length) continue
        r = await post({ action: 'place', code, pid: p.pid, token: p.token, n, cell: opts[i % 2 ? opts.length - 1 : 0] })
        if (r.status !== 200) throw new Error(`FAILED: move refused: ${r.body.error}`)
        cells[p.pid] = r.body.grid.cells
        moves++
      }
      r = await post({ action: 'skip', code, key })
      if (r.status !== 200) { await post({ action: 'end', code, key }); break }
    }
    ok(moves > 20, `${moves} moves accepted across all 25 numbers`)
    pub = (await get({ code })).body
    ok(pub.status === 'ended', 'game ended after the last number')
    ok(Object.values(cells).every(validGrid), 'every grid still goes up in every row and column')
    ok(ps.slice(0, 5).every((p) => pub.table.find((x) => x.id === p.pid)?.lines === lines(cells[p.pid]).count), 'scores match the grids')
    ok(!pub.table.some((x) => x.id === ps[5].pid), 'removed player left out of the scores')
    const podium = pub.table.filter((x) => x.place && x.place <= 3)
    ok(podium.length > 0, `winners: ${podium.map((x) => `${x.name} ${x.lines} (#${x.place})`).join(', ')}`)
    r = await post({ action: 'place', code, pid: ps[0].pid, token: ps[0].token, n: pub.total, cell: 0 })
    ok(r.status === 409, 'no moves after the end')
    r = await post({ action: 'newRound', code, key })
    pub = (await get({ code })).body
    ok(pub.status === 'lobby' && pub.round === 2 && pub.table.every((x) => !x.lines), 'new game resets the scores')
    r = await post({ action: 'me', code, pid: ps[0].pid, token: ps[0].token })
    ok(r.body.grid.cells.join() === pub.start.join(), 'fresh grid in the new game')
    return { ok: true, code, seconds: (Date.now() - t0) / 1000, log }
  } catch (e) {
    return { ok: false, error: e.message, seconds: (Date.now() - t0) / 1000, log }
  }
}
