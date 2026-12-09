import { useState } from 'react'
import { CalendarClock, Lock, User } from 'lucide-react'
import { supabase, q } from '../lib/supabase'
import { useSession, nameOf } from '../lib/session'
import { quadrant, suggestUrgency, isLate, type TaskLike } from '../lib/metrics'
import { projectLabel, localInputToIso, type Refs } from '../lib/api'
import type { Task } from '../lib/types'
import { Badge, Button, ErrorBox, Field, QuadrantBadge, Sheet, StatusBadge, cx, fmtDate } from './ui'

export function TaskCard({ t, refs, compact }: { t: Task; refs: Refs | null; compact?: boolean }) {
  const { profiles, settings } = useSession()
  const now = new Date()
  const late = isLate(t, now)
  const due = t.due_revised ?? t.due_initial
  return (
    <a href={`#/taches/${t.id}`} className="glass block rounded-2xl p-3.5 transition hover:bg-white/90 active:scale-[.99]">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold leading-snug text-slate-900">{t.title}</div>
          {!compact && <div className="truncate text-xs text-slate-500">{projectLabel(refs, t.project_id) ?? (t.is_internal ? 'Travail interne' : 'Sans projet')}</div>}
        </div>
        <StatusBadge s={t.status} />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
        <QuadrantBadge q={quadrant(t, now, settings?.urgency_threshold_hours)} />
        {t.blocked && <Badge tone="rose"><Lock className="size-3" />Bloquée</Badge>}
        {late && <Badge tone="rose">En retard</Badge>}
        {due && <span className={cx('inline-flex items-center gap-1', late && 'font-semibold text-rose-600')}><CalendarClock className="size-3.5" />{fmtDate(due, true)}{t.due_revised && ' (révisée)'}</span>}
        <span className="inline-flex items-center gap-1"><User className="size-3.5" />{nameOf(profiles, t.assignee_id)}</span>
      </div>
    </a>
  )
}

/** Création rapide : titre, projet, personne, échéance, urgence, importance. */
export function QuickCreate({ open, onClose, refs, onCreated }: { open: boolean; onClose: () => void; refs: Refs | null; onCreated: (t: Task) => void }) {
  const { profiles, profile, isManager, settings } = useSession()
  const [f, setF] = useState({ title: '', project_id: '', assignee_id: profile?.id ?? '', due: '', urgency: '', importance: '' })
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (e: any) => setF({ ...f, [k]: e.target.value })
  const sugg = f.due ? suggestUrgency({ due_initial: localInputToIso(f.due), due_revised: null }, new Date(), settings?.urgency_threshold_hours) : null

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null)
    try {
      const t = await q(supabase.from('tasks').insert({
        title: f.title.trim(), project_id: f.project_id || null, assignee_id: f.assignee_id || null,
        due_initial: localInputToIso(f.due), urgency: f.urgency || null, importance: f.importance || null,
        status: f.due ? 'a_faire' : 'a_planifier',
      }).select().single()) as Task
      onCreated(t); setF({ ...f, title: '', due: '', urgency: '', importance: '' }); onClose()
    } catch (err: any) { setError(err.message) } finally { setBusy(false) }
  }
  const assignable = isManager ? profiles.filter((p) => p.active && p.role !== 'finance') : profiles.filter((p) => p.id === profile?.id)
  return (
    <Sheet open={open} onClose={onClose} title="Nouvelle tâche">
      <form onSubmit={submit} className="space-y-3">
        <Field label="Titre *"><input className="input" autoFocus required value={f.title} onChange={set('title')} placeholder="Ex. Déclinaisons affiche 4x3" /></Field>
        <Field label="Projet">
          <select className="input" value={f.project_id} onChange={set('project_id')}>
            <option value="">— Aucun / interne —</option>
            {refs?.projects.filter((p) => !p.archived).map((p) => <option key={p.id} value={p.id}>{projectLabel(refs, p.id)}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Personne affectée">
            <select className="input" value={f.assignee_id} onChange={set('assignee_id')}>
              {isManager && <option value="">— À affecter —</option>}
              {assignable.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
            </select>
          </Field>
          <Field label="Échéance"><input className="input" type="datetime-local" value={f.due} onChange={set('due')} /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Urgence" hint={sugg && !f.urgency ? `Suggestion : ${sugg === 'urgent' ? 'urgente' : 'non urgente'} (seuil ${settings?.urgency_threshold_hours ?? 48} h)` : undefined}>
            <select className="input" value={f.urgency} onChange={set('urgency')}>
              <option value="">Selon l’échéance</option><option value="urgent">Urgente</option><option value="non_urgent">Non urgente</option>
            </select>
          </Field>
          <Field label="Importance" hint="Impact client, engagements, objectifs, risques.">
            <select className="input" value={f.importance} onChange={set('importance')}>
              <option value="">À qualifier</option><option value="important">Importante</option><option value="peu_important">Peu importante</option>
            </select>
          </Field>
        </div>
        {error && <ErrorBox error={error} />}
        <Button kind="primary" className="w-full" disabled={busy}>{busy ? 'Enregistrement…' : 'Créer la tâche'}</Button>
        <p className="text-center text-xs text-slate-500">Les autres détails (brief, checklist, temps…) se complètent dans la fiche.</p>
      </form>
    </Sheet>
  )
}

export const taskMatches = (t: TaskLike & { title: string }, s: string) => t.title.toLowerCase().includes(s.trim().toLowerCase())
