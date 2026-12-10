import { useState } from 'react'
import { Plus } from 'lucide-react'
import { supabase, q } from '../lib/supabase'
import { useSession } from '../lib/session'
import type { Client } from '../lib/types'
import { Button, ErrorBox } from './ui'

const NEW = '__nouveau__'

/** Choix du client, avec création sur place quand il n'existe pas encore en base.
 *  Si un client du même nom existe déjà, il est sélectionné au lieu d'en créer un doublon. */
export function ClientSelect({ clients, value, onChange, onCreated, required, disabled, emptyLabel = 'Choisir le client', allowNone }: {
  clients: Client[]; value: string; onChange: (id: string) => void; onCreated?: (c: Client) => void
  required?: boolean; disabled?: boolean; emptyLabel?: string; allowNone?: boolean
}) {
  const { isManager, financeWrite } = useSession()
  const canCreate = isManager || financeWrite
  const [added, setAdded] = useState<Client[]>([])
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const all = [...clients, ...added.filter((a) => !clients.some((c) => c.id === a.id))]

  async function create() {
    const n = name.trim().replace(/\s+/g, ' ')
    if (!n) return
    setErr(null)
    const same = all.find((c) => c.name.trim().toLowerCase() === n.toLowerCase())
    if (same) { onChange(same.id); setCreating(false); setName(''); return }
    setBusy(true)
    try {
      const c = await q(supabase.from('clients').insert({ name: n }).select().single()) as Client
      setAdded((a) => [...a, c]); onChange(c.id); onCreated?.(c)
      setCreating(false); setName('')
    } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }

  return (
    <div className="space-y-2">
      <select className="input" aria-label="Client" required={required && !creating} disabled={disabled} value={creating ? NEW : value}
        onChange={(e) => { if (e.target.value === NEW) { setCreating(true); setErr(null) } else { setCreating(false); onChange(e.target.value) } }}>
        <option value="" disabled={!allowNone}>{allowNone ? '— Aucun —' : emptyLabel}</option>
        {all.map((c) => <option key={c.id} value={c.id}>{c.name}{c.is_internal ? ' (interne)' : ''}</option>)}
        {canCreate && <option value={NEW}>+ Nouveau client…</option>}
      </select>
      {creating && (
        <div className="space-y-2 rounded-xl bg-brand-50 p-2 ring-1 ring-brand-200">
          <div className="flex gap-2">
            <input className="input flex-1" autoFocus placeholder="Nom du nouveau client" aria-label="Nom du nouveau client" value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); create() } if (e.key === 'Escape') { e.preventDefault(); setCreating(false) } }} />
            <Button type="button" kind="primary" disabled={busy || !name.trim()} onClick={create}><Plus className="size-4" />{busy ? 'Création…' : 'Créer'}</Button>
          </div>
          <button type="button" className="text-xs text-slate-500 hover:text-slate-700" onClick={() => { setCreating(false); setErr(null) }}>Annuler</button>
          {err && <ErrorBox error={err} />}
        </div>
      )}
      {!canCreate && !disabled && <p className="text-xs text-slate-500">Client absent de la liste ? Demandez à un responsable de le créer.</p>}
    </div>
  )
}
