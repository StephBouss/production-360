import { useState, type ReactNode } from 'react'
import { ChevronRight, Mail, Phone, Trash2 } from 'lucide-react'
import { supabase, q } from '../lib/supabase'
import { go } from '../lib/router'
import { OPEN_STATUSES, STATUS_LABEL, formatXAF, isLate } from '../lib/metrics'
import type { Client, Task } from '../lib/types'
import type { Refs } from '../lib/api'
import { DictateTextarea } from './Dictation'
import { Badge, Button, ErrorBox, Field, Sheet, cx, fmtDate } from './ui'

/* ───────── Fiche client ───────── */

export function ClientSheet({ client, r, tasks, canEdit, onClose, onSaved, onDelete, onProject }: {
  client: Client | null; r: Refs; tasks: Task[]; canEdit: boolean
  onClose: () => void; onSaved: () => void; onDelete: (c: Client) => void; onProject: (id: string) => void
}) {
  return (
    <Sheet open={!!client} onClose={onClose} title={client?.name ?? ''}>
      {client && <ClientBody key={client.id} c={client} r={r} tasks={tasks} canEdit={canEdit} onSaved={onSaved} onDelete={onDelete} onProject={onProject} />}
    </Sheet>
  )
}

function ClientBody({ c, r, tasks, canEdit, onSaved, onDelete, onProject }: {
  c: Client; r: Refs; tasks: Task[]; canEdit: boolean; onSaved: () => void; onDelete: (c: Client) => void; onProject: (id: string) => void
}) {
  const init = {
    name: c.name, contact: c.contact ?? '', phone: c.phone ?? '', email: c.email ?? '', city: c.city ?? '',
    address: c.address ?? '', tax_id: c.tax_id ?? '', note: c.note ?? '', is_internal: c.is_internal,
  }
  const [f, setF] = useState(init)
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState(false)
  const set = (k: keyof typeof f) => (e: any) => { setOk(false); setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }) }
  const dirty = JSON.stringify(f) !== JSON.stringify(init)
  const nul = (s: string) => s.trim() || null

  const projects = r.projects.filter((p) => p.client_id === c.id)
  const pIds = new Set(projects.map((p) => p.id))
  const open = tasks.filter((t) => (t.client_id === c.id || (t.project_id && pIds.has(t.project_id))) && OPEN_STATUSES.includes(t.status))

  async function save() {
    setBusy(true); setErr(null)
    try {
      if (!f.name.trim()) throw new Error('Indiquez le nom du client.')
      if (f.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) throw new Error('Adresse e-mail invalide.')
      const dup = r.clients.find((x) => x.id !== c.id && x.name.trim().toLowerCase() === f.name.trim().toLowerCase())
      if (dup) throw new Error(`Un client « ${dup.name} » existe déjà.`)
      const row = {
        name: f.name.trim(), contact: nul(f.contact), phone: nul(f.phone), email: nul(f.email), city: nul(f.city),
        address: nul(f.address), tax_id: nul(f.tax_id), note: nul(f.note), is_internal: f.is_internal,
      }
      const done = (await q(supabase.from('clients').update(row).eq('id', c.id).select('id'))) as any[]
      if (!done.length) throw new Error('Modification refusée : droits insuffisants.')
      setOk(true); onSaved()
    } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }

  return (
    <div className="space-y-5">
      {(c.phone || c.email) && (
        <div className="flex flex-wrap gap-2">
          {c.phone && <a href={`tel:${c.phone.replace(/\s/g, '')}`} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"><Phone className="size-3.5" />{c.phone}</a>}
          {c.email && <a href={`mailto:${c.email}`} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"><Mail className="size-3.5" />{c.email}</a>}
        </div>
      )}

      <fieldset disabled={!canEdit} className="space-y-3">
        <Field label="Nom ou raison sociale"><input className="input" value={f.name} onChange={set('name')} /></Field>
        <Field label="Personne à contacter"><input className="input" value={f.contact} onChange={set('contact')} /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Téléphone"><input className="input" type="tel" value={f.phone} onChange={set('phone')} placeholder="+241 …" /></Field>
          <Field label="E-mail"><input className="input" type="email" value={f.email} onChange={set('email')} /></Field>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Ville"><input className="input" value={f.city} onChange={set('city')} placeholder="Libreville" /></Field>
          <Field label="NIF / RCCM"><input className="input" value={f.tax_id} onChange={set('tax_id')} /></Field>
        </div>
        <Field label="Adresse"><input className="input" value={f.address} onChange={set('address')} /></Field>
        <DictateTextarea label="Remarques" className="min-h-16" value={f.note} onChange={(v) => { setOk(false); setF({ ...f, note: v }) }} placeholder="Interlocuteurs, habitudes de validation, conditions de paiement…" />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.is_internal} onChange={set('is_internal')} /> Client interne (agence)</label>
      </fieldset>
      {err && <ErrorBox error={err} />}
      {canEdit && (
        <div className="flex items-center gap-2">
          <Button kind="primary" className="flex-1" disabled={busy || !dirty} onClick={save}>{ok && !dirty ? 'Enregistré' : 'Enregistrer'}</Button>
          <Button kind="danger" onClick={() => onDelete(c)}><Trash2 className="size-4" /> Supprimer</Button>
        </div>
      )}

      <div>
        <h3 className="mb-1 text-sm font-semibold text-slate-900">Projets <span className="font-normal text-slate-400">{projects.length}</span></h3>
        {projects.length === 0 ? <p className="text-sm text-slate-400">Aucun projet.</p> : (
          <ul className="divide-y divide-line">{projects.map((p) => (
            <LinkRow key={p.id} onClick={() => onProject(p.id)} title={p.name}
              sub={[p.reference, `${r.lines.filter((l) => l.project_id === p.id).length} prestation(s)`].filter(Boolean).join(' · ')}
              right={p.archived ? <Badge>Archivé</Badge> : undefined} />
          ))}</ul>
        )}
      </div>
      <div>
        <h3 className="mb-1 text-sm font-semibold text-slate-900">Tâches ouvertes <span className="font-normal text-slate-400">{open.length}</span></h3>
        {open.length === 0 ? <p className="text-sm text-slate-400">Aucune tâche ouverte.</p> : <TaskRows list={open} />}
      </div>
    </div>
  )
}

/* ───────── Détail des indicateurs ───────── */

export type ClientKpiKey = 'clients' | 'prestations' | 'acceptation' | 'livrables' | 'taches' | 'retard' | 'commande' | 'facturer'
const TITLE: Record<ClientKpiKey, string> = {
  clients: 'Clients actifs', prestations: 'Prestations', acceptation: 'Taux d’acceptation', livrables: 'Livrables livrés',
  taches: 'Tâches clients ouvertes', retard: 'Tâches en retard', commande: 'Commandé HT', facturer: 'Reste à facturer HT',
}
const EXPLAIN: Record<ClientKpiKey, string> = {
  clients: 'Un client est actif s’il a au moins un projet non archivé. Les clients internes ne sont pas comptés.',
  prestations: 'Toutes les prestations des clients externes, par statut.',
  acceptation: 'Prestations acceptées sur l’ensemble des prestations tranchées (acceptées ou annulées). Les devis en attente ne comptent pas.',
  livrables: 'Livrables livrés sur l’ensemble des livrables.',
  taches: 'Tâches en cours sur les projets des clients externes.',
  retard: 'Tâches ouvertes dont l’échéance est dépassée (hors attente client ou fournisseur).',
  commande: 'Montant HT des prestations acceptées.',
  facturer: 'Commandé HT moins facturé HT (net des avoirs), par projet.',
}

export function ClientsKpiDetail({ kpi, onClose, r, tasks, amounts, invoices, onClient, onProject }: {
  kpi: ClientKpiKey | null; onClose: () => void; r: Refs; tasks: Task[]
  amounts?: Record<string, number>; invoices?: { project_id: string; amount_ht: number; is_credit_note: boolean }[]
  onClient: (c: Client) => void; onProject: (id: string) => void
}) {
  if (!kpi) return null
  const ext = r.clients.filter((c) => !c.is_internal)
  const cIds = new Set(ext.map((c) => c.id))
  const projects = r.projects.filter((p) => cIds.has(p.client_id))
  const pIds = new Set(projects.map((p) => p.id))
  const lines = r.lines.filter((l) => pIds.has(l.project_id))
  const lIds = new Set(lines.map((l) => l.id))
  const dels = r.deliverables.filter((d) => lIds.has(d.service_line_id))
  const open = tasks.filter((t) => t.project_id && pIds.has(t.project_id) && OPEN_STATUSES.includes(t.status))
  const proj = (id: string) => r.projects.find((p) => p.id === id)
  const projLabel = (id: string) => { const p = proj(id); return p ? `${r.clients.find((c) => c.id === p.client_id)?.name ?? ''} · ${p.name}` : '' }
  const amt = (id: string) => amounts?.[id]
  const LS = { devis: ['Devis', 'amber'], acceptee: ['Acceptée', 'mint'], annulee: ['Annulée', 'slate'] } as const

  let body: ReactNode = null
  if (kpi === 'clients') {
    body = <ul className="divide-y divide-line">{ext.map((c) => {
      const act = projects.filter((p) => p.client_id === c.id && !p.archived).length
      return <LinkRow key={c.id} onClick={() => onClient(c)} title={c.name} tone={act ? 'ok' : 'mute'}
        sub={[c.contact, c.city].filter(Boolean).join(' · ') || undefined}
        right={<span className={act ? 'text-emerald-600' : 'text-slate-400'}>{act ? `${act} projet${act > 1 ? 's' : ''} en cours` : 'Inactif'}</span>} />
    })}</ul>
  } else if (kpi === 'prestations' || kpi === 'acceptation' || kpi === 'commande') {
    const list = kpi === 'acceptation' ? lines.filter((l) => l.status !== 'devis') : kpi === 'commande' ? lines.filter((l) => l.status !== 'annulee') : lines
    const order = { acceptee: 0, devis: 1, annulee: 2 }
    body = list.length === 0 ? <Nothing /> : <ul className="divide-y divide-line">{[...list].sort((a, b) => order[a.status] - order[b.status]).map((l) => (
      <LinkRow key={l.id} onClick={() => onProject(l.project_id)} title={l.label} sub={projLabel(l.project_id)}
        tone={l.status === 'acceptee' ? 'ok' : l.status === 'annulee' ? 'ko' : 'mute'}
        right={<span className="flex flex-col items-end gap-0.5"><Badge tone={LS[l.status][1]}>{LS[l.status][0]}</Badge>
          {amounts && <span className="text-slate-500">{amt(l.id) !== undefined ? formatXAF(amt(l.id)!) : 'Montant non saisi'}</span>}</span>} />
    ))}</ul>
  } else if (kpi === 'livrables') {
    const DS = { livre: ['Livré', 'mint'], valide: ['Validé', 'sky'], en_cours: ['En cours', 'slate'] } as const
    body = dels.length === 0 ? <Nothing /> : <ul className="divide-y divide-line">{dels.map((d) => {
      const l = r.lines.find((x) => x.id === d.service_line_id)!
      return <LinkRow key={d.id} onClick={() => onProject(l.project_id)} title={d.title} sub={`${projLabel(l.project_id)} · ${l.label}`}
        tone={d.status === 'livre' ? 'ok' : 'mute'} right={<Badge tone={DS[d.status][1]}>{DS[d.status][0]}</Badge>} />
    })}</ul>
  } else if (kpi === 'taches' || kpi === 'retard') {
    const now = new Date()
    const list = kpi === 'retard' ? open.filter((t) => isLate(t, now)) : open
    body = list.length === 0 ? <Nothing /> : <TaskRows list={list} sub={(t) => projLabel(t.project_id!)} />
  } else if (kpi === 'facturer') {
    const rows = projects.map((p) => {
      const cmd = lines.filter((l) => l.project_id === p.id && l.status === 'acceptee').reduce((s, l) => s + (amt(l.id) ?? 0), 0)
      const fac = (invoices ?? []).filter((i) => i.project_id === p.id).reduce((s, i) => s + (i.is_credit_note ? -1 : 1) * Number(i.amount_ht), 0)
      return { p, cmd, fac, reste: Math.max(0, cmd - fac) }
    }).filter((x) => x.cmd || x.fac).sort((a, b) => b.reste - a.reste)
    body = rows.length === 0 ? <Nothing /> : <ul className="divide-y divide-line">{rows.map(({ p, cmd, fac, reste }) => (
      <LinkRow key={p.id} onClick={() => onProject(p.id)} title={projLabel(p.id)} tone={reste ? 'ko' : 'ok'}
        sub={`commandé ${formatXAF(cmd)} · facturé ${formatXAF(fac)}`}
        right={<b className={reste ? 'text-rose-600' : 'text-emerald-600'}>{reste ? formatXAF(reste) : 'Soldé'}</b>} />
    ))}</ul>
  }

  return (
    <Sheet open onClose={onClose} title={TITLE[kpi]}>
      <div className="space-y-4">
        <p className="text-sm text-slate-600">{EXPLAIN[kpi]}</p>
        {body}
      </div>
    </Sheet>
  )
}

/* ───────── Briques communes ───────── */

const Nothing = () => <p className="rounded-lg border border-dashed border-line py-6 text-center text-sm text-slate-400">Rien à afficher.</p>

function LinkRow({ title, sub, right, tone, onClick }: { title: string; sub?: string; right?: ReactNode; tone?: 'ok' | 'ko' | 'mute'; onClick: () => void }) {
  return (
    <li>
      <button type="button" onClick={onClick} className="group flex w-full items-center gap-3 py-2.5 text-left">
        {tone && <span className={cx('h-8 w-1 shrink-0 rounded-full', tone === 'ok' ? 'bg-emerald-500' : tone === 'ko' ? 'bg-rose-500' : 'bg-slate-200')} />}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-slate-900 group-hover:text-brand-600">{title}</span>
          {sub && <span className="block truncate text-xs text-slate-500">{sub}</span>}
        </span>
        {right && <span className="shrink-0 text-right text-xs">{right}</span>}
        <ChevronRight className="size-4 shrink-0 text-slate-300" />
      </button>
    </li>
  )
}

function TaskRows({ list, sub }: { list: Task[]; sub?: (t: Task) => string }) {
  const now = new Date()
  return (
    <ul className="divide-y divide-line">{list.map((t) => {
      const due = t.due_revised ?? t.due_initial
      const late = isLate(t, now)
      return <LinkRow key={t.id} onClick={() => go(`/taches/${t.id}`)} title={t.title} tone={late ? 'ko' : 'mute'}
        sub={[STATUS_LABEL[t.status], sub?.(t)].filter(Boolean).join(' · ')}
        right={due ? <span className={late ? 'text-rose-600' : 'text-slate-500'}>{fmtDate(due)}</span> : undefined} />
    })}</ul>
  )
}
