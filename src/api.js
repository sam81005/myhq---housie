import { useEffect, useRef, useState } from 'react'

// A request that hangs (Safari can freeze requests when a tab goes to the background) must not freeze the game,
// so every request gives up after a few seconds and the next one starts.
async function fetchWithTimeout(url, opts = {}, ms = 8000) {
  const ctrl = new AbortController()
  const kill = setTimeout(() => ctrl.abort(), ms)
  try { return await fetch(url, { ...opts, signal: ctrl.signal }) } finally { clearTimeout(kill) }
}

export async function post(body) {
  let res
  try {
    res = await fetchWithTimeout('/api/room', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, 10000)
  } catch {
    throw new Error('No connection. Check your internet and try again.')
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Try again.'), { status: res.status })
  return data
}

/**
 * Polls the room. Public view (shared through the CDN) unless an admin key is given.
 * Keeps going through lost connections: each request times out, a watchdog restarts polling if it stalls,
 * and coming back to the tab, refocusing the window or getting the internet back fetches at once.
 * Returns { room, error, offline, refresh }.
 */
export function useRoom(code, { key, every = 1000, enabled = true, hint } = {}) {
  const [room, setRoom] = useState(undefined)
  const [error, setError] = useState('')
  const [offline, setOffline] = useState(false)
  const fails = useRef(0)
  const tick = useRef(0)
  const refresh = useRef(() => {})

  useEffect(() => {
    if (!code || !enabled) return
    let stop = false
    let timer
    let lastDone = Date.now()
    const load = async () => {
      const my = ++tick.current
      clearTimeout(timer)
      try {
        const q = new URLSearchParams({ code })
        if (key) q.set('key', key)
        // The number this phone expects now: a new number gets a fresh copy from the server, not the CDN's one-second-old one.
        const n = hint?.current?.()
        if (!key && n) q.set('n', String(n))
        const res = await fetchWithTimeout(`/api/room?${q}`, { cache: key ? 'no-store' : 'default' }, 5000)
        const data = await res.json().catch(() => ({}))
        if (stop || my !== tick.current) return
        if (res.status === 404 || res.status === 403) { setError(data.error || 'Room not found'); setRoom(null) }
        else if (!res.ok) throw new Error(data.error || `Server error ${res.status}`)
        else {
          setError('')
          // Ignore an older answer that arrives after a newer one (CDN copies can lag a second).
          setRoom((prev) => (prev && prev.round === data.round && (prev.now ?? 0) > (data.now ?? 0) ? prev : data))
        }
        fails.current = 0
        setOffline(false)
      } catch (e) {
        if (stop || my !== tick.current) return
        fails.current += 1
        if (fails.current >= 3) { setOffline(true); setError(/abort/i.test(e?.message || '') ? 'The server took too long to answer.' : e?.message || 'No connection.') }
      }
      lastDone = Date.now()
      if (!stop && my === tick.current) timer = setTimeout(load, document.hidden ? every * 3 : fails.current >= 3 ? Math.min(5000, every * 2) : every)
    }
    refresh.current = () => { load() }
    load()
    const now = () => { if (!document.hidden) refresh.current() }
    const watchdog = setInterval(() => { if (!stop && Date.now() - lastDone > 15000) refresh.current() }, 5000)
    document.addEventListener('visibilitychange', now)
    addEventListener('focus', now)
    addEventListener('online', now)
    addEventListener('pageshow', now)
    return () => {
      stop = true
      clearTimeout(timer)
      clearInterval(watchdog)
      document.removeEventListener('visibilitychange', now)
      removeEventListener('focus', now)
      removeEventListener('online', now)
      removeEventListener('pageshow', now)
    }
  }, [code, key, every, enabled])

  return { room, error, offline, refresh: () => refresh.current() }
}

export const playerKey = (code) => `wingo-player:${code}`
export const adminKeyFor = (code) => `wingo-admin:${code}`
export const load = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null') } catch { return null } }
export const save = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)) } catch { /* private mode */ } }

export function navigate(to) {
  history.pushState(null, '', to)
  dispatchEvent(new PopStateEvent('popstate'))
}

export const origin = () => location.origin
export const playerLink = (code) => `${origin()}/join/${code}`
export const screenLink = (code) => `${origin()}/screen/${code}`
