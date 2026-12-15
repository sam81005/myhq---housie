// Local server: serves the built app (dist/) and /api/room with the in-memory store.
// `npm run build && npm start`, then open http://localhost:8787
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { handle } from '../lib/server.js'

const PORT = Number(process.env.PORT || 8787)
const DIST = new URL('../dist/', import.meta.url).pathname
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' }

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x')
  if (url.pathname === '/api/room') {
    let raw = ''
    for await (const chunk of req) raw += chunk
    let body = {}
    try { body = raw ? JSON.parse(raw) : {} } catch {}
    const out = await handle({ method: req.method, query: Object.fromEntries(url.searchParams), body, ip: req.socket.remoteAddress, origin: req.headers.origin || '', host: req.headers.host || '' })
    res.writeHead(out.status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    return res.end(JSON.stringify(out.body))
  }
  let file = join(DIST, url.pathname)
  if (!extname(url.pathname)) file = join(DIST, 'index.html')
  try {
    const data = await readFile(file)
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' })
    res.end(data)
  } catch {
    res.writeHead(404); res.end('Not found')
  }
}).listen(PORT, () => console.log(`Housie on http://localhost:${PORT}`))
