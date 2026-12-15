// Demo games through the real server code (memory store): node scripts/demo.mjs [players] [games]
// Players claim the moment a prize is complete on their ticket (the "claim now" pop-up), like an
// attentive office crowd. The host announces every valid claim; ties on the same call are shared.
import { handle } from '../lib/server.js'
import { resetMemoryStore } from '../lib/store.js'
import { PRIZES, PRIZE_INFO, hasPrize } from '../lib/game.js'

const PLAYERS = Number(process.argv[2] || 30)
const GAMES = Number(process.argv[3] || 1000)
const post = (b) => handle({ method: 'POST', body: { ms: 5000, ...b }, ip: '127.0.0.1' })
const get = (q) => handle({ method: 'GET', query: q, ip: '127.0.0.1' })

async function playOne() {
  resetMemoryStore()
  const { code, adminKey: key } = (await post({ action: 'create', pin: 'myhq2026' })).body
  const ps = []
  for (let i = 0; i < PLAYERS; i++) ps.push({ ...(await post({ action: 'join', code, name: `Player ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}` })).body })
  const called = new Set()
  const wins = {} // prize -> { n, names }
  while (called.size < 90 && Object.keys(wins).length < PRIZES.length) {
    const c = (await post({ action: 'call', code, key })).body
    called.add(c.num)
    // Everyone whose ticket just completed an open prize claims it on this call.
    const claimsNow = {}
    for (const p of ps) for (const prize of PRIZES) {
      if (wins[prize] || !hasPrize(p.ticket, called, prize)) continue
      const r = (await post({ action: 'claim', code, pid: p.pid, token: p.token, prize })).body
      if (r.ok) (claimsNow[prize] ||= []).push(r.claim.id)
    }
    for (const [prize, ids] of Object.entries(claimsNow)) {
      await post({ action: 'decide', code, key, prize, confirm: ids })
      const pub = (await get({ code })).body
      if (pub.winners[prize]) wins[prize] = pub.winners[prize]
    }
  }
  return wins
}

const stats = { unwon: 0, fhRepeat: 0, fhExpected: 0, games: 0, multi: 0, maxWins: 0, shared: {}, sameCallCombo: 0, perPlayerWins: {}, callAt: {} }
for (const p of PRIZES) { stats.shared[p] = 0; stats.callAt[p] = [] }
for (let g = 0; g < GAMES; g++) {
  const wins = await playOne()
  stats.games++
  if (Object.keys(wins).length < PRIZES.length) stats.unwon++
  const count = {}
  for (const [prize, w] of Object.entries(wins)) {
    stats.callAt[prize].push(w.n)
    if (w.names.length > 1) stats.shared[prize]++
    for (const n of w.names) count[n] = (count[n] || 0) + 1
  }
  if (wins.full) {
    const earlier = new Set(Object.entries(wins).filter(([p]) => p !== 'full').flatMap(([, w]) => w.names))
    if (wins.full.names.some((n) => earlier.has(n))) stats.fhRepeat++
    stats.fhExpected += Math.min(1, earlier.size / PLAYERS)
  }
  const top = Math.max(...Object.values(count))
  if (top > 1) stats.multi++
  stats.maxWins = Math.max(stats.maxWins, top)
  for (const v of Object.values(count)) stats.perPlayerWins[v] = (stats.perPlayerWins[v] || 0) + 1
  // Same person, two prizes on the very same call
  const byCall = {}
  for (const w of Object.values(wins)) for (const n of w.names) { const k = `${n}@${w.n}`; byCall[k] = (byCall[k] || 0) + 1 }
  if (Object.values(byCall).some((v) => v > 1)) stats.sameCallCombo++
}
const pct = (x) => `${Math.round((100 * x) / stats.games)}%`
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] }
console.log(`${stats.games} games, ${PLAYERS} players each`)
console.log(`Games with a prize left unwon: ${pct(stats.unwon)}`)
console.log(`Games where someone won 2+ prizes: ${pct(stats.multi)} (most by one person: ${stats.maxWins})`)
console.log(`Games where one person won 2 prizes on the same number: ${pct(stats.sameCallCombo)}`)
console.log('Winners by number of prizes:', stats.perPlayerWins)
console.log(`Full House went to someone who had already won a prize: ${pct(stats.fhRepeat)} (pure luck would give ${pct(stats.fhExpected)})`)
for (const p of PRIZES) console.log(`${PRIZE_INFO[p].name}: usually won on call #${median(stats.callAt[p])}, shared in ${pct(stats.shared[p])} of games`)
