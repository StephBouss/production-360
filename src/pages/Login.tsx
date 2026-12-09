import { useState } from 'react'
import { supabase, configured } from '../lib/supabase'
import { Button, ErrorBox, Field } from '../components/ui'
import { Logo } from '../components/Layout'

export default function Login() {
  const [mode, setMode] = useState<'in' | 'up'>('in')
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [name, setName] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [info, setInfo] = useState<string | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null); setInfo(null)
    const r = mode === 'in'
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({ email, password, options: { data: { full_name: name } } })
    setBusy(false)
    if (r.error) setError(/Invalid login/.test(r.error.message) ? 'Email ou mot de passe incorrect.' : r.error.message)
    else if (mode === 'up' && !r.data.session) setInfo('Compte créé. Confirmez votre adresse via l’email reçu, puis connectez-vous.')
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <form onSubmit={submit} className="surface w-full max-w-sm space-y-4 rounded-xl p-6">
        <Logo />
        <div>
          <h1 className="text-xl font-semibold">{mode === 'in' ? 'Connexion' : 'Créer un compte'}</h1>
          <p className="text-sm text-slate-500">Pilotage de la production de l’agence.</p>
        </div>
        {!configured && <ErrorBox error="Application non configurée : renseignez VITE_SUPABASE_URL et VITE_SUPABASE_ANON_KEY dans le fichier .env (voir README)." />}
        {mode === 'up' && <Field label="Nom complet"><input className="input" required value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field>}
        <Field label="Email"><input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></Field>
        <Field label="Mot de passe"><input className="input" type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} /></Field>
        {error && <ErrorBox error={error} />}
        {info && <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{info}</p>}
        <Button kind="primary" className="w-full" disabled={busy || !configured}>{busy ? 'Patientez…' : mode === 'in' ? 'Se connecter' : 'Créer le compte'}</Button>
        <button type="button" className="w-full text-sm text-brand-600" onClick={() => setMode(mode === 'in' ? 'up' : 'in')}>
          {mode === 'in' ? 'Pas encore de compte ? Créer un compte' : 'Déjà un compte ? Se connecter'}
        </button>
        <p className="text-xs text-slate-400">Le premier compte créé devient administrateur.</p>
      </form>
    </div>
  )
}
