import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase, q } from './supabase'
import type { Profile, Settings } from './types'

interface Ctx {
  session: Session | null; profile: Profile | null; settings: Settings | null; profiles: Profile[]
  loading: boolean; error: string | null; reload: () => Promise<void>
  isManager: boolean; isAdmin: boolean; financeRead: boolean; financeWrite: boolean
}
const C = createContext<Ctx>(null as any)
export const useSession = () => useContext(C)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  async function load(s: Session | null) {
    setSession(s)
    if (!s) { setProfile(null); setLoading(false); return }
    try {
      const [ps, st] = await Promise.all([
        q(supabase.from('profiles').select('*').order('full_name')),
        q(supabase.from('agency_settings').select('*').single()),
      ])
      setProfiles(ps as Profile[])
      setProfile((ps as Profile[]).find((p) => p.id === s.user.id) ?? null)
      setSettings(st as Settings)
      setError(null)
    } catch (e: any) { setError(e.message) } finally { setLoading(false) }
  }
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => load(data.session))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => { if (s?.access_token !== session?.access_token) load(s) })
    return () => data.subscription.unsubscribe()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const role = profile?.role
  const value: Ctx = {
    session, profile, settings, profiles, loading, error, reload: () => load(session),
    isManager: role === 'admin' || role === 'manager', isAdmin: role === 'admin',
    financeRead: profile?.finance === 'read' || profile?.finance === 'write', financeWrite: profile?.finance === 'write',
  }
  return <C.Provider value={value}>{children}</C.Provider>
}

export const nameOf = (profiles: Profile[], id: string | null | undefined) =>
  id ? profiles.find((p) => p.id === id)?.full_name || 'Sans nom' : 'Non affectée'
