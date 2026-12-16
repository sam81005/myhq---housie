// Wingo rules, shared by the server (lib/server.js) and the screens (src/).
//
// Everyone gets the same 6×6 grid with a few numbers already in, and the same numbers dealt one at a time
// on a shared timer. Each player drags each number into an empty cell of their own grid, or skips it.
// Every row must go up from left to right and every column from top to bottom (diagonals don't matter),
// so a number can only go where it keeps that order. Each finished row or column is 1 point.
// When the timer runs out, most points wins: 1st place is the Full House, then 2nd and 3rd.

export const SIZE = 6
export const CELLS = SIZE * SIZE
export const LINES = SIZE * 2
export const MAX_NUM = 90
export const PER_CHOICES = [10, 12, 15, 20, 25] // seconds per number
export const TOTAL_CHOICES = [35, 40, 45, 50] // numbers dealt in a game
export const DEFAULT_PER = 12
export const DEFAULT_TOTAL = 40
export const GRACE_MS = 2000 // a late tap that lands just after a number locks still counts

export const rowOf = (i) => Math.floor(i / SIZE)
export const colOf = (i) => i % SIZE

/** Whether number x can go in empty cell i: its row and column must stay in rising order. */
export function canPlace(cells, i, x) {
  if (!Number.isInteger(i) || i < 0 || i >= CELLS || cells[i]) return false
  if (!Number.isInteger(x) || x < 1 || x > MAX_NUM || cells.includes(x)) return false
  const r = rowOf(i)
  const c = colOf(i)
  for (let k = 0; k < SIZE; k++) {
    const v = cells[r * SIZE + k]
    if (v && k !== c && (k < c ? v >= x : v <= x)) return false
    const w = cells[k * SIZE + c]
    if (w && k !== r && (k < r ? w >= x : w <= x)) return false
  }
  return true
}

/** Cells where x could go right now. */
export const placesFor = (cells, x) => cells.map((_, i) => i).filter((i) => canPlace(cells, i, x))

/** Finished rows and columns (a full line is always in order, because only legal moves are allowed). */
export function lines(cells) {
  const rows = []
  const cols = []
  for (let k = 0; k < SIZE; k++) {
    rows.push(Array.from({ length: SIZE }, (_, j) => cells[k * SIZE + j]).every(Boolean))
    cols.push(Array.from({ length: SIZE }, (_, j) => cells[j * SIZE + k]).every(Boolean))
  }
  return { rows, cols, count: rows.filter(Boolean).length + cols.filter(Boolean).length }
}

/** Checks a whole grid follows the rules (used by tests and the server). */
export function validGrid(cells) {
  if (!Array.isArray(cells) || cells.length !== CELLS) return false
  const nums = cells.filter(Boolean)
  if (new Set(nums).size !== nums.length) return false
  for (let i = 0; i < CELLS; i++) {
    const x = cells[i]
    if (!x) continue
    const rest = cells.slice(); rest[i] = 0
    if (!canPlace(rest, i, x)) return false
  }
  return true
}

function shuffle(a, rand = Math.random) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/**
 * A new round: a hidden "perfect" grid (36 numbers in rising order, row by row), 6 of its numbers shown at the
 * start (one in every row and every column), and the deal: the other 30 numbers of the perfect grid plus some
 * extra numbers that won't fit it, shuffled. So a perfect grid is always possible, but only with luck and a plan.
 */
export function makeRound(total = DEFAULT_TOTAL, rand = Math.random) {
  const pool = shuffle(Array.from({ length: MAX_NUM }, (_, i) => i + 1), rand)
  const sol = pool.slice(0, CELLS).sort((a, b) => a - b)
  const perm = shuffle([...Array(SIZE).keys()], rand)
  const start = Array(CELLS).fill(0)
  for (let r = 0; r < SIZE; r++) { const i = r * SIZE + perm[r]; start[i] = sol[i] }
  const rest = sol.filter((x) => !start.includes(x))
  const extra = pool.slice(CELLS, CELLS + Math.max(0, total - rest.length))
  const order = shuffle([...rest, ...extra], rand).slice(0, total)
  return { start, order }
}

export const LIGHTNING = 5 // the last 5 numbers come faster
/** Seconds per number in the lightning round: about half, never under 6 s. */
export const fastFor = (perMs) => Math.max(6000, Math.round(perMs / 2000) * 1000)

/** When number k's time is up, in ms of running time from the start (k is 1-based). */
export function windowEnd(timing, k) {
  const { per, total, fast } = timing
  const slow = fast ? Math.max(0, total - LIGHTNING) : total
  return k <= slow ? k * per : slow * per + (k - slow) * fast
}
/** Whether number k is in the lightning round. */
export const isLightning = (timing, k) => !!timing?.fast && k > timing.total - LIGHTNING

/**
 * The shared timer. timing = { startAt, per (ms), total, fast (ms, 0 = no lightning round), endN, pausedAt, pausedMs }.
 * endN is the last number that counts (it drops below total if the host ends early or someone fills the grid).
 * Returns the number being dealt now (1-based), how long is left on it, and whether the game is over.
 */
export function clock(timing, now) {
  if (!timing || !timing.startAt) return { n: 0, left: 0, over: false, paused: false, gameLeft: 0, lightning: false }
  const { startAt, per, total, fast, pausedAt, pausedMs = 0 } = timing
  const endN = Math.min(total, timing.endN || total)
  const eff = (pausedAt || now) - startAt - pausedMs
  const slow = fast ? Math.max(0, total - LIGHTNING) : total
  let n = eff < slow * per ? Math.floor(eff / per) + 1 : slow + Math.floor((eff - slow * per) / fast) + 1
  n = Math.max(1, Math.min(endN, n))
  const end = windowEnd(timing, endN)
  const over = eff >= end
  const len = n <= slow ? per : fast
  return {
    n,
    eff,
    len,
    left: over ? 0 : Math.max(0, windowEnd(timing, n) - eff),
    over,
    paused: !!pausedAt,
    gameLeft: Math.max(0, end - eff),
    lightning: isLightning(timing, n),
  }
}

/** Total running time of a game, for the host's settings. */
export const gameLength = (perMs, total, lightning) => windowEnd({ per: perMs, total, fast: lightning ? fastFor(perMs) : 0 }, total)

/** Which rows and columns a move just finished, as words ("Row 2 and Column 4"). */
export function finished(before, after) {
  const a = lines(before)
  const b = lines(after)
  const out = [...b.rows.map((d, i) => d && !a.rows[i] && `Row ${i + 1}`), ...b.cols.map((d, i) => d && !a.cols[i] && `Column ${i + 1}`)].filter(Boolean)
  return out.join(' and ')
}

/**
 * Ranks players on the shared timer: most points first; on a tie, whoever reached those points first
 * (the moment the server got their move) is ahead. Only an exact tie shares a place.
 * Places 1–3 are the podium (1st = Full House). 0 points = no place.
 */
export function rank(rows) {
  const key = (r) => [r.lines, r.at || 0]
  const sorted = rows.slice().sort((a, b) => b.lines - a.lines || (a.at || 0) - (b.at || 0) || a.name.localeCompare(b.name))
  let place = 0
  let prev = null
  sorted.forEach((r, i) => {
    if (!prev || key(r).join() !== key(prev).join()) place = i + 1
    r.place = r.lines > 0 ? place : null
    prev = r
  })
  return sorted
}

export const PLACES = {
  1: { name: 'Full House', emoji: '🏠', medal: '🥇', color: '#ffc629' },
  2: { name: 'Second place', emoji: '🥈', medal: '🥈', color: '#cbd5e1' },
  3: { name: 'Third place', emoji: '🥉', medal: '🥉', color: '#f59e72' },
}

const TENS = ['#ff6b6b', '#f5a524', '#84cc16', '#14b8a6', '#3b9bff', '#8b5cf6', '#e46bff', '#ff8a3d', '#22c55e']
export const numColor = (n) => TENS[Math.min(8, Math.floor((n - 1) / 10))]

export const mmss = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
export const cleanCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
export const cleanName = (s) => String(s || '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24)
