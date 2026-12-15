import { handle } from '../lib/server.js'

export default async function handler(req, res) {
  let body = req.body
  if (typeof body === 'string') { try { body = JSON.parse(body) } catch { body = {} } }
  const out = await handle({ method: req.method, query: req.query || {}, body: body || {} })
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  // Only the public room view is shared through the CDN, for one second, so 100 phones
  // polling every second cost about one database read per second.
  res.setHeader('Cache-Control', out.cache ? `public, max-age=0, s-maxage=${out.cache}` : 'no-store')
  if (out.cache) res.setHeader('CDN-Cache-Control', `public, s-maxage=${out.cache}`)
  res.status(out.status).send(JSON.stringify(out.body))
}
