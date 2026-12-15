import { useEffect, useRef, useState } from 'react'

export async function post(body) {
  let res
  try {
    res = await fetch('/api/room', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  } catch {
    throw new Error('No connection. Check your internet and try again.')
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Try again.'), { status: res.status })
  return data
}

/**
 * Polls the room. Public view (shared through the CDN) unless an admin key is given.
 * Returns { room, error, offline, refresh }.
 */
export function useRoom(code, { key, every = 1200, enabled = true } = {}) {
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
    const load = async () => {
      const my = ++tick.current
      try {
        const q = new URLSearchParams({ code })
        if (key) q.set('key', key)
        const res = await fetch(`/api/room?${q}`)
        const data = await res.json().catch(() => ({}))
        if (stop || my !== tick.current) return
        if (res.status === 404 || res.status === 403) { setError(data.error || 'Room not found'); setRoom(null) }
        else if (!res.ok) throw new Error(data.error)
        else {
          setError('')
          // Ignore an older answer that arrives after a newer one (CDN copies can lag a second).
          setRoom((prev) => (prev && prev.round === data.round && (prev.lastCall?.n ?? 0) > (data.lastCall?.n ?? 0) ? prev : data))
        }
        fails.current = 0
        setOffline(false)
      } catch {
        if (stop) return
        fails.current += 1
        if (fails.current >= 3) setOffline(true)
      }
      if (!stop) timer = setTimeout(load, document.hidden ? every * 3 : every)
    }
    refresh.current = () => { clearTimeout(timer); load() }
    load()
    const vis = () => { if (!document.hidden) refresh.current() }
    document.addEventListener('visibilitychange', vis)
    return () => { stop = true; clearTimeout(timer); document.removeEventListener('visibilitychange', vis) }
  }, [code, key, every, enabled])

  return { room, error, offline, refresh: () => refresh.current() }
}

export const playerKey = (code) => `housie-player:${code}`
export const adminKeyFor = (code) => `housie-admin:${code}`
export const load = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null') } catch { return null } }
export const save = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)) } catch { /* private mode */ } }

export function navigate(to) {
  history.pushState(null, '', to)
  dispatchEvent(new PopStateEvent('popstate'))
}

export const origin = () => location.origin
export const playerLink = (code) => `${origin()}/join/${code}`
export const screenLink = (code) => `${origin()}/screen/${code}`
