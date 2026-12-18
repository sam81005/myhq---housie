// Where rooms are kept. On Vercel: Upstash Redis (KV_REST_API_URL / UPSTASH_REDIS_REST_URL)
// or any Redis (REDIS_URL). Locally and in tests: memory.
// Every value is a string; callers JSON-encode.

const TTL = 60 * 60 * 24 * 3 // rooms disappear 3 days after their last change

function memoryStore() {
  const kv = new Map()
  const hashes = new Map()
  const hash = (k) => { if (!hashes.has(k)) hashes.set(k, new Map()); return hashes.get(k) }
  return {
    kind: 'memory',
    async mget(keys) { return keys.map((k) => (kv.has(k) ? kv.get(k) : null)) },
    async get(k) { return kv.has(k) ? kv.get(k) : null },
    async set(k, v) { kv.set(k, String(v)) },
    async setnx(k, v, ttl) {
      const exp = kv.get(`__exp:${k}`)
      if (exp && Date.now() > Number(exp)) { kv.delete(k); kv.delete(`__exp:${k}`) }
      if (kv.has(k)) return false
      kv.set(k, String(v)); if (ttl) kv.set(`__exp:${k}`, String(Date.now() + ttl * 1000)); return true
    },
    async incr(k) { const n = Number(kv.get(k) || 0) + 1; kv.set(k, String(n)); return n },
    async expireIn() {},
    async hset(k, f, v) { hash(k).set(f, String(v)) },
    async hget(k, f) { return hash(k).get(f) ?? null },
    async hgetall(k) { return Object.fromEntries(hash(k)) },
    async hlen(k) { return hash(k).size },
    async del(...keys) { for (const k of keys) { kv.delete(k); hashes.delete(k) } },
    async expire() {},
  }
}

/** Turns HGETALL's flat [field, value, …] list (or an object, or null) into a plain object of strings. */
export function toObject(x) {
  if (!x) return {}
  if (Array.isArray(x)) { const o = {}; for (let i = 0; i + 1 < x.length; i += 2) o[String(x[i])] = x[i + 1]; return o }
  return x
}

function upstashStore(url, token) {
  let client
  const r = async () => {
    if (!client) {
      const { Redis } = await import('@upstash/redis')
      client = new Redis({ url, token, automaticDeserialization: false })
    }
    return client
  }
  return {
    kind: 'upstash',
    async mget(keys) { return (await r()).mget(...keys) },
    async get(k) { return (await r()).get(k) },
    async set(k, v) { await (await r()).set(k, String(v), { ex: TTL }) },
    async setnx(k, v, ttl = TTL) { return (await (await r()).set(k, String(v), { nx: true, ex: ttl })) === 'OK' },
    async incr(k) { return (await r()).incr(k) },
    async expireIn(k, sec) { await (await r()).expire(k, sec) },
    async hset(k, f, v) { await (await r()).hset(k, { [f]: String(v) }) },
    async hget(k, f) { return (await r()).hget(k, f) },
    // With automaticDeserialization off, Upstash hands HGETALL back as a flat [field, value, field, value…] list.
    async hgetall(k) { return toObject(await (await r()).hgetall(k)) },
    async hlen(k) { return (await r()).hlen(k) },
    async del(...keys) { if (keys.length) await (await r()).del(...keys) },
    async expire(k) { await (await r()).expire(k, TTL) },
  }
}

function redisStore(url) {
  let ready
  const r = () => {
    if (!ready) {
      ready = (async () => {
        const { createClient } = await import('redis')
        const c = createClient({ url })
        c.on('error', (e) => console.error('redis', e.message))
        await c.connect()
        return c
      })().catch((e) => { ready = undefined; throw e })
    }
    return ready
  }
  return {
    kind: 'redis',
    async mget(keys) { return (await r()).mGet(keys) },
    async get(k) { return (await r()).get(k) },
    async set(k, v) { await (await r()).set(k, String(v), { EX: TTL }) },
    async setnx(k, v, ttl = TTL) { return (await (await r()).set(k, String(v), { NX: true, EX: ttl })) === 'OK' },
    async incr(k) { return (await r()).incr(k) },
    async expireIn(k, sec) { await (await r()).expire(k, sec) },
    async hset(k, f, v) { await (await r()).hSet(k, f, String(v)) },
    async hget(k, f) { return (await r()).hGet(k, f) ?? null },
    async hgetall(k) { return (await r()).hGetAll(k) },
    async hlen(k) { return (await r()).hLen(k) },
    async del(...keys) { if (keys.length) await (await r()).del(keys) },
    async expire(k) { await (await r()).expire(k, TTL) },
  }
}

let store
export function getStore() {
  if (store) return store
  const env = process.env
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN
  if (url && token) store = upstashStore(url, token)
  else if (env.REDIS_URL || env.KV_URL) store = redisStore(env.REDIS_URL || env.KV_URL)
  else store = memoryStore()
  return store
}

/** For tests: start from an empty memory store. */
export function resetMemoryStore() { store = memoryStore() }
