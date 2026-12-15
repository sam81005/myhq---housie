// Housie (Tambola) rules, shared by the server (api/) and the screens (src/).

export const PRIZES = ['early5', 'top', 'middle', 'bottom', 'corners', 'full']

export const PRIZE_INFO = {
  early5: { name: 'Early Five', rule: 'Any 5 numbers', emoji: '⚡', color: '#f5a524' },
  top: { name: 'Top Line', rule: 'All 5 in the top row', emoji: '⬆️', color: '#ff6b6b' },
  middle: { name: 'Middle Line', rule: 'All 5 in the middle row', emoji: '➡️', color: '#14b8a6' },
  bottom: { name: 'Bottom Line', rule: 'All 5 in the bottom row', emoji: '⬇️', color: '#3b9bff' },
  corners: { name: 'Four Corners', rule: 'First and last of the top and bottom rows', emoji: '🔲', color: '#e46bff' },
  full: { name: 'Full House', rule: 'All 15 numbers', emoji: '🏠', color: '#8b5cf6' },
}

const TENS = ['#ff6b6b', '#f5a524', '#84cc16', '#14b8a6', '#3b9bff', '#8b5cf6', '#e46bff', '#ff8a3d', '#22c55e']
export const ballColor = (n) => TENS[Math.min(8, Math.floor(n / 10))]

/** A ticket is 27 cells, row-major (cell = row * 9 + col), 0 = blank. */
export const rowNumbers = (t, r) => t.slice(r * 9, r * 9 + 9).filter((n) => n > 0)
export const ticketNumbers = (t) => t.filter((n) => n > 0)

export function prizeNumbers(t, prize) {
  if (prize === 'top') return rowNumbers(t, 0)
  if (prize === 'middle') return rowNumbers(t, 1)
  if (prize === 'bottom') return rowNumbers(t, 2)
  if (prize === 'corners') {
    const a = rowNumbers(t, 0)
    const c = rowNumbers(t, 2)
    return [a[0], a[a.length - 1], c[0], c[c.length - 1]]
  }
  return ticketNumbers(t)
}

/** Whether the ticket has the prize, given the set of numbers called so far. */
export function hasPrize(t, called, prize) {
  const nums = prizeNumbers(t, prize)
  const got = nums.filter((n) => called.has(n)).length
  return prize === 'early5' ? got >= 5 : got === nums.length
}

/** How many numbers are still missing for a prize (0 = complete). */
export function missingFor(t, called, prize) {
  const nums = prizeNumbers(t, prize)
  const got = nums.filter((n) => called.has(n)).length
  return prize === 'early5' ? Math.max(0, 5 - got) : nums.length - got
}

const NICKNAMES = {
  1: 'Kelly’s eye', 2: 'One little duck', 3: 'Cup of tea', 7: 'Lucky seven', 8: 'One fat major', 9: 'Doctor’s orders',
  10: 'A big fat hen', 11: 'Legs eleven', 13: 'Unlucky for some', 16: 'Sweet sixteen', 21: 'Key of the door',
  22: 'Two little ducks', 26: 'Republic Day', 33: 'All the threes', 44: 'All the fours', 45: 'Halfway there',
  50: 'Half a century', 55: 'All the fives', 66: 'Clickety click', 77: 'Two little crutches', 88: 'Two fat ladies', 90: 'Top of the shop',
}
export const nickname = (n) => NICKNAMES[n] || ''
export const sayNumber = (n) => (NICKNAMES[n] ? `${NICKNAMES[n]}, number ${n}` : `Number ${n}`)

/** Spoken form: "Two little ducks, two and two, twenty-two". */
export function speakText(n) {
  const digits = n >= 10 ? `${String(n)[0]} and ${String(n)[1]}, ` : 'single number, '
  return `${NICKNAMES[n] ? NICKNAMES[n] + ', ' : ''}${digits}${n}`
}

function shuffle(a, rand = Math.random) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/** The 90 numbers in a random calling order. */
export const drawOrder = (rand = Math.random) => shuffle(Array.from({ length: 90 }, (_, i) => i + 1), rand)

/**
 * A standard Tambola ticket: 3 rows × 9 columns, 5 numbers per row, 15 in all,
 * every column has 1–3 numbers from its range (1–9, 10–19 … 80–90), sorted top to bottom.
 */
export function makeTicket(rand = Math.random) {
  for (let attempt = 0; attempt < 1000; attempt++) {
    const counts = Array(9).fill(1)
    let extra = 6
    while (extra > 0) {
      const c = Math.floor(rand() * 9)
      if (counts[c] < 3) { counts[c]++; extra-- }
    }
    const grid = [Array(9).fill(false), Array(9).fill(false), Array(9).fill(false)]
    const rowCount = [0, 0, 0]
    // Columns with 3 first, then 2, then 1: place each into the rows with the most room.
    const order = shuffle([...Array(9).keys()], rand).sort((a, b) => counts[b] - counts[a])
    let ok = true
    for (const c of order) {
      const rows = shuffle([0, 1, 2], rand).sort((a, b) => rowCount[a] - rowCount[b]).slice(0, counts[c])
      for (const r of rows) {
        if (rowCount[r] >= 5) { ok = false; break }
        grid[r][c] = true
        rowCount[r]++
      }
      if (!ok) break
    }
    if (!ok || rowCount.some((n) => n !== 5)) continue
    const ticket = Array(27).fill(0)
    for (let c = 0; c < 9; c++) {
      const lo = c === 0 ? 1 : c * 10
      const hi = c === 8 ? 90 : c * 10 + 9
      const pool = shuffle(Array.from({ length: hi - lo + 1 }, (_, i) => lo + i), rand)
      const rows = [0, 1, 2].filter((r) => grid[r][c])
      const nums = pool.slice(0, rows.length).sort((a, b) => a - b)
      rows.forEach((r, i) => { ticket[r * 9 + c] = nums[i] })
    }
    return ticket
  }
  throw new Error('Could not make a ticket')
}

/** Checks that a ticket follows the rules (used by the tests). */
export function validTicket(t) {
  if (t.length !== 27) return false
  for (let r = 0; r < 3; r++) if (rowNumbers(t, r).length !== 5) return false
  for (let c = 0; c < 9; c++) {
    const col = [0, 1, 2].map((r) => t[r * 9 + c]).filter((n) => n > 0)
    if (col.length < 1) return false
    const lo = c === 0 ? 1 : c * 10
    const hi = c === 8 ? 90 : c * 10 + 9
    if (col.some((n) => n < lo || n > hi)) return false
    for (let i = 1; i < col.length; i++) if (col[i] <= col[i - 1]) return false
  }
  return new Set(ticketNumbers(t)).size === 15
}

export const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
export const cleanCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
export const cleanName = (s) => String(s || '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24)

/** Prizes this player has won in the room view. */
export const wonBy = (room, pid) => Object.entries(room?.winners || {}).filter(([, w]) => w.pids.includes(pid)).map(([p]) => p)

/** True when "one prize per player" stops this player claiming (same rule as the server). */
export function onePrizeBlocks(room, pid) {
  if (!room?.onePrize || !pid || !wonBy(room, pid).length) return false
  const won = new Set(Object.values(room.winners || {}).flatMap((w) => w.pids))
  return !(room.players || []).filter((p) => !p.removed).every((p) => won.has(p.id))
}
