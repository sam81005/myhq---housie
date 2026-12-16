// Plays many Wingo games with simulated players and prints how the points spread:
// node scripts/demo.mjs [players=30] [games=1000] [numbers=40]
import { LINES, MAX_NUM, SIZE, lines, makeRound, placesFor, rank } from '../lib/wingo.js'

const [players = 30, games = 1000, total = 40] = process.argv.slice(2).map(Number)

// A thoughtful player keeps small numbers top-left and big ones bottom-right, and skips numbers that only fit badly.
// A careless player drops each number in any box that takes it.
function thoughtful(cells, x, care) {
  const opts = placesFor(cells, x)
  if (!opts.length) return -1
  const target = ((x - 1) / (MAX_NUM - 1)) * (2 * SIZE - 2)
  let best = -1
  let bd = Infinity
  for (const i of opts) { const d = Math.abs(Math.floor(i / SIZE) + (i % SIZE) - target) + Math.random() * care; if (d < bd) { bd = d; best = i } }
  return bd > 2.5 ? -1 : best
}
const careless = (cells, x) => { const o = placesFor(cells, x); return o.length ? o[Math.floor(Math.random() * o.length)] : -1 }

const dist = Array(LINES + 1).fill(0)
let topSum = 0
let perfectGames = 0
let sharedFirst = 0
let podiumSizes = 0
for (let g = 0; g < games; g++) {
  const { start, order } = makeRound(total)
  const ps = Array.from({ length: players }, (_, i) => ({ name: `P${i}`, cells: start.slice(), lines: 0, n: 0, at: 0, kind: i % 3 === 0 ? 'careless' : 'thoughtful', care: 0.3 + Math.random() }))
  order.forEach((x, k) => {
    for (const p of ps) {
      const i = p.kind === 'careless' ? careless(p.cells, x) : thoughtful(p.cells, x, p.care)
      if (i < 0) continue
      p.cells[i] = x
      const L = lines(p.cells).count
      if (L !== p.lines) { p.lines = L; p.n = k + 1; p.at = (k + 1) * 12000 + Math.random() * 10000 } // when in that number's 15 s they moved
    }
  })
  const t = rank(ps)
  for (const p of t) dist[p.lines]++
  topSum += t[0].lines
  if (t[0].lines === LINES) perfectGames++
  if (t.filter((p) => p.place === 1).length > 1) sharedFirst++
  podiumSizes += t.filter((p) => p.place && p.place <= 3).length
}
const n = players * games
console.log(`${games} games · ${players} players · ${total} numbers`)
console.log('points  ' + dist.map((_, i) => String(i).padStart(4)).join(''))
console.log('players ' + dist.map((v) => `${Math.round((100 * v) / n)}%`.padStart(4)).join(''))
console.log(`winner’s points on average: ${(topSum / games).toFixed(1)} · someone filled the whole grid in ${Math.round((100 * perfectGames) / games)}% of games`)
console.log(`1st place shared in ${Math.round((100 * sharedFirst) / games)}% of games · ${(podiumSizes / games).toFixed(1)} people on the podium on average`)
