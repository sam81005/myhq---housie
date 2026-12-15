import { useEffect, useState } from 'react'
import { Analytics } from '@vercel/analytics/react'
import Join from './pages/Join.jsx'
import Player from './pages/Player.jsx'
import Host from './pages/Host.jsx'
import Admin from './pages/Admin.jsx'
import Screen from './pages/Screen.jsx'

function usePath() {
  const [path, setPath] = useState(location.pathname)
  useEffect(() => {
    const on = () => setPath(location.pathname)
    addEventListener('popstate', on)
    return () => removeEventListener('popstate', on)
  }, [])
  return path
}

export default function App() {
  const path = usePath()
  const [, page, code] = path.split('/')
  const c = (code || '').toUpperCase()
  if (page === 'play' && c) return <><Player code={c} key={c} /><Analytics /></>
  if (page === 'admin' && c) return <><Admin code={c} key={c} /><Analytics /></>
  if (page === 'screen' && c) return <><Screen code={c} key={c} /><Analytics /></>
  if (page === 'host') return <><Host /><Analytics /></>
  return <><Join initialCode={page === 'join' ? c : new URLSearchParams(location.search).get('code') || ''} /><Analytics /></>
}
