import { useCallback, useEffect, useRef, useState } from 'react'

/** Chargement de données avec états explicites (chargement, erreur, vide) et rechargement. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const seq = useRef(0)
  const run = useCallback(async () => {
    const id = ++seq.current
    setLoading(true)
    try { const d = await fn(); if (id === seq.current) { setData(d); setError(null) } }
    catch (e: any) { if (id === seq.current) setError(e?.message ?? 'Erreur inconnue') }
    finally { if (id === seq.current) setLoading(false) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  useEffect(() => { run() }, [run])
  return { data, error, loading, reload: run, setData }
}

export function useOnline() {
  const [on, setOn] = useState(navigator.onLine)
  useEffect(() => {
    const a = () => setOn(true), b = () => setOn(false)
    window.addEventListener('online', a); window.addEventListener('offline', b)
    return () => { window.removeEventListener('online', a); window.removeEventListener('offline', b) }
  }, [])
  return on
}

/** Signale qu'une nouvelle version de l'application est en ligne (app restée ouverte, ex. sur téléphone). */
export function useNewVersion() {
  const [stale, setStale] = useState(false)
  useEffect(() => {
    if (!import.meta.env.PROD) return
    const mine = (document.querySelector('script[type="module"][src*="/assets/"]') as HTMLScriptElement | null)?.getAttribute('src')
    if (!mine) return
    let last = 0
    async function check() {
      if (document.visibilityState !== 'visible' || Date.now() - last < 60_000) return
      last = Date.now()
      try {
        const html = await (await fetch('/index.html', { cache: 'no-store' })).text()
        const live = html.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/)?.[1]
        if (live && live !== mine) setStale(true)
      } catch { /* hors connexion : on réessaiera */ }
    }
    const timer = setInterval(check, 15 * 60_000)
    document.addEventListener('visibilitychange', check)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', check) }
  }, [])
  return stale
}
