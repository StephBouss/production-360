import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowLeft, ArrowUp, BellRing, CheckCircle2, Clock, Link2, Lock, Pencil, Truck, MoreHorizontal, Paperclip, PauseCircle, Send, Trash2, Unlock } from 'lucide-react'
import { supabase, q } from '../lib/supabase'
import { useAsync } from '../lib/useAsync'
import { useSession, nameOf } from '../lib/session'
import { fetchRefs, fetchTasks, projectLabel, taskOrigin, updateTask, isoToLocalInput, localInputToIso } from '../lib/api'
import { CAUSE_LABEL, STATUS_LABEL, quadrant, stageTimes, deadline, isWaiting, pausedSeconds, fmtRemaining, localDateKey, type DelayCause } from '../lib/metrics'
import type { Task } from '../lib/types'
import { Badge, Button, Card, ErrorBox, Field, Loading, QuadrantBadge, Section, Sheet, StatusBadge, cx, fmtDate, fmtMin } from '../components/ui'
import { StageChronos } from '../components/TaskBits'
import { DescriptionField, DictateInput, DictateTextarea } from '../components/Dictation'
import { TaskBillingSection } from '../components/Billing'
import { ClientSelect } from '../components/ClientSelect'

async function loadAll(id: string) {
  const [task, checklist, deps, comments, links, files, time, events, contributors] = await Promise.all([
    q(supabase.from('tasks').select('*').eq('id', id).maybeSingle()),
    q(supabase.from('task_checklist').select('*').eq('task_id', id).order('position')),
    q(supabase.from('task_dependencies').select('*').eq('task_id', id)),
    q(supabase.from('task_comments').select('*').eq('task_id', id).order('created_at')),
    q(supabase.from('task_links').select('*').eq('task_id', id).order('created_at')),
    q(supabase.from('task_files').select('*').eq('task_id', id).order('created_at')),
    q(supabase.from('time_entries').select('*').eq('task_id', id).order('spent_on', { ascending: false })),
    q(supabase.from('task_events').select('*').eq('task_id', id).order('at', { ascending: false })),
    q(supabase.from('task_contributors').select('*').eq('task_id', id)),
  ])
  return { task: task as Task | null, checklist, deps, comments, links, files, time, events, contributors } as any
}

export default function TaskDetail({ id }: { id: string }) {
  const { profile, profiles, isManager, isAdmin, settings } = useSession()
  const d = useAsync(() => loadAll(id), [id])
  const refs = useAsync(fetchRefs, [])
  const others = useAsync(fetchTasks, [])
  const [err, setErr] = useState<string | null>(null)
  const [sheet, setSheet] = useState<null | 'retour' | 'livrer' | 'bloquer' | 'reviser'>(null)
  const [returnFrom, setReturnFrom] = useState<DelayCause>('production')

  if (d.error) return <ErrorBox error={d.error} onRetry={d.reload} />
  if (!d.data) return <Loading />
  const t: Task | null = d.data.task
  if (!t) return <ErrorBox error="Tâche introuvable ou non autorisée." />

  const canEdit = isManager || t.assignee_id === profile!.id || t.created_by === profile!.id ||
    d.data.contributors.some((c: any) => c.profile_id === profile!.id)
  const act = async (patch: Partial<Task>) => {
    setErr(null)
    try { await updateTask(t.id, patch); await d.reload(); setSheet(null) } catch (e: any) { setErr(e.message) }
  }
  const removeTask = async () => {
    if (!confirm(`Supprimer définitivement la tâche « ${t.title} » ?\n\nSes commentaires, pièces jointes, temps passés et son historique seront aussi supprimés. Cette action est irréversible.`)) return
    setErr(null)
    try {
      // les occurrences d'une tâche récurrente ne doivent pas bloquer la suppression
      await q(supabase.from('tasks').update({ recurrence_parent_id: null }).eq('recurrence_parent_id', t.id))
      const gone = await q(supabase.from('tasks').delete().eq('id', t.id).select('id')) as any[]
      if (!gone.length) throw new Error('Suppression refusée : seule la direction peut supprimer une tâche.')
      const paths = d.data.files.map((f: any) => f.storage_path)
      if (paths.length) await supabase.storage.from('attachments').remove(paths)
      location.hash = '#/taches'
    } catch (e: any) { setErr(e.message) }
  }
  const now = new Date()
  const totalTime = d.data.time.reduce((s: number, x: any) => s + x.minutes, 0)
  const chrono = stageTimes(t, d.data.events, now)
  const waiting = isWaiting(t.status)
  const due = deadline(t, now)?.toISOString() ?? null
  const paused = pausedSeconds(t, now)

  return (
    <div className="space-y-4">
      <a href="#/taches" className="no-print inline-flex min-h-10 items-center gap-1 text-sm text-slate-600"><ArrowLeft className="size-4" />Tâches</a>
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold leading-tight text-slate-900 md:text-2xl">{t.title}</h1>
            <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-500">
              <span>{taskOrigin(refs.data, t)}</span>
              <span>{nameOf(profiles, t.assignee_id)}</span>
              {due && !waiting && <span>Échéance {fmtDate(due, true)}</span>}
            </div>
          </div>
          <div className="flex items-center gap-1.5"><QuadrantBadge q={quadrant(t, now, settings?.urgency_threshold_hours)} /><StatusBadge s={t.status} /></div>
        </div>
        {t.brief && <p className="mt-3 max-w-prose whitespace-pre-line text-sm leading-relaxed text-slate-700">{t.brief}</p>}
        {(t.blocked || chrono.retouches > 0 || t.status === 'a_corriger') && (
          <div className="mt-3 flex flex-wrap gap-1.5 text-sm">
            {t.blocked && <Badge tone="rose"><Lock className="size-3" />Bloquée{t.waiting_on ? `, en attente de ${t.waiting_on}` : ''}</Badge>}
            {(chrono.retouches > 0 || t.status === 'a_corriger') && <Badge tone="rose">{chrono.retouches} retouche{chrono.retouches > 1 ? 's' : ''}{t.status === 'a_corriger' ? ' (en cours)' : ''}</Badge>}
          </div>
        )}

        {waiting && <WaitingPanel t={t} now={now} canEdit={canEdit} onSave={(v) => act({ return_expected_on: v } as Partial<Task>)} />}

        {/* Étapes : reçue → travail terminé → vérification interne → transmise au client → (fournisseur) → clôturée */}
        <ol className={cx('mt-5 grid gap-1.5', t.needs_supplier ? 'grid-cols-6' : 'grid-cols-5')} aria-label="Avancement">
          {([
            ['Reçue', t.received_at, true],
            ['Terminée', t.work_done_at, !!t.work_done_at],
            ['Vérifiée', t.internal_validated_at, !!t.internal_validated_at],
            ['Client', chrono.sentToClientAt, !!chrono.sentToClientAt],
            ...(t.needs_supplier ? [['Fournisseur', t.supplier_sent_at, !!t.supplier_sent_at]] : []),
            ['Clôturée', t.delivered_at, t.status === 'livree'],
          ] as [string, string | null, boolean][]).map(([l, v, ok], i) => (
            <li key={i} className="min-w-0">
              <div className={cx('h-1 rounded-full', ok ? 'bg-brand-500' : 'bg-slate-200')} />
              <div className={cx('mt-2 truncate text-xs font-medium', ok ? 'text-slate-800' : 'text-slate-400')}>{l}</div>
              <div className="num truncate text-[11px] text-slate-500">{ok && v ? fmtDate(v) : '\u00a0'}</div>
            </li>
          ))}
        </ol>

        {err && <div className="mt-3"><ErrorBox error={err} /></div>}
        <div className="no-print mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
          {canEdit && ['a_planifier', 'a_faire'].includes(t.status) && <Button kind="primary" onClick={() => act({ status: 'en_cours' })}>Démarrer la production</Button>}
          {canEdit && ['en_cours', 'a_corriger'].includes(t.status) && <Button kind="primary" onClick={() => act({ status: 'en_validation' })}><CheckCircle2 className="size-4" />{t.status === 'a_corriger' ? 'Retouche terminée' : 'Travail terminé'}</Button>}
          {isManager && t.status === 'en_validation' && <Button kind="primary" onClick={() => act(t.internal_validated_at ? { status: 'en_attente_client' } : { internal_validated_at: new Date().toISOString(), status: 'en_attente_client' })}><Send className="size-4" />Transmettre au client</Button>}
          {isManager && t.status === 'en_validation' && <Button onClick={() => { setReturnFrom('production'); setSheet('retour') }}>Demander une retouche</Button>}
          {isManager && t.status === 'en_attente_client' && <Button kind="primary" onClick={t.needs_supplier ? () => act({ status: 'chez_fournisseur' }) : () => t.internal_validated_at ? act({ status: 'livree' }) : setSheet('livrer')}>Validée par le client</Button>}
          {canEdit && t.status === 'chez_fournisseur' && !t.supplier_sent_at && <Button kind="primary" onClick={() => act({ supplier_sent_at: new Date().toISOString() })}><Truck className="size-4" />Fichiers transmis au fournisseur</Button>}
          {isManager && t.status === 'chez_fournisseur' && <Button kind={t.supplier_sent_at ? 'primary' : 'soft'} onClick={() => t.internal_validated_at ? act({ status: 'livree' }) : setSheet('livrer')}>Clôturer</Button>}
          {isManager && t.status === 'en_attente_client' && <Button onClick={() => { setReturnFrom('client'); setSheet('retour') }}>Retouche client</Button>}
          {isManager && t.status === 'suspendue' && <Button kind="primary" onClick={() => act({ status: 'a_faire' })}>Reprendre</Button>}
          {canEdit && t.blocked && !['livree', 'annulee'].includes(t.status) && <Button onClick={() => act({ blocked: false })}><Unlock className="size-4" />Débloquer</Button>}
          <MoreActions items={[
            canEdit && !t.blocked && !['livree', 'annulee'].includes(t.status) && { label: 'Signaler un blocage', run: () => setSheet('bloquer') },
            isManager && !['livree', 'annulee', 'en_attente_client', 'chez_fournisseur'].includes(t.status) && { label: 'Clôturer directement', run: () => setSheet('livrer') },
            isManager && !['livree', 'annulee', 'suspendue'].includes(t.status) && { label: 'Suspendre', run: () => act({ status: 'suspendue' }) },
            isManager && !['livree', 'annulee'].includes(t.status) && { label: 'Annuler la tâche', danger: true, run: () => confirm('Annuler cette tâche ? Elle restera consultable.') && act({ status: 'annulee' }) },
            isAdmin && { label: 'Supprimer la tâche', danger: true, run: removeTask },
          ]} />
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-4">
          <DetailsForm t={t} canEdit={canEdit} refs={refs.data} onSave={act} contributors={d.data.contributors} reload={d.reload} />
          <Section title="Échéances" info="L’échéance initiale est conservée définitivement ; les révisions sont historisées avec leur motif.">
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-xs text-slate-400">Échéance initiale (création)</dt><dd className="text-slate-400">{fmtDate(t.due_initial, true)}</dd></div>
              <div><dt className="text-xs text-slate-500">Échéance révisée</dt><dd className="font-medium">{t.due_revised ? fmtDate(t.due_revised, true) : '—'}</dd></div>
              {paused > 0 && <>
                <div><dt className="text-xs text-slate-500">Temps en pause (attente de retour)</dt><dd className="font-medium">{fmtRemaining(paused * 1000)}{waiting && ' (en cours)'}</dd></div>
                <div><dt className="text-xs text-slate-500">Échéance à tenir</dt><dd className="font-medium">{waiting ? 'En pause' : fmtDate(due, true)}</dd></div>
              </>}
              {t.due_change_reason && <div className="col-span-2"><dt className="text-xs text-slate-500">Motif de la modification</dt><dd>{t.due_change_reason}</dd></div>}
            </dl>
            {canEdit && <div className="flex flex-wrap gap-2">
              {!t.due_initial && <InitialDue onSet={(v) => act({ due_initial: v })} />}
              {t.due_initial && <Button onClick={() => setSheet('reviser')}>Réviser l’échéance</Button>}
            </div>}
          </Section>
          <Checklist taskId={t.id} items={d.data.checklist} canEdit={canEdit} reload={d.reload} />
          <Comments taskId={t.id} items={d.data.comments} reload={d.reload} />
        </div>
        <div className="space-y-4">
          <StageChronos t={t} events={d.data.events} />
          <TaskBillingSection task={t} refs={refs.data} />
          <TimeBox taskId={t.id} items={d.data.time} total={totalTime} estimate={t.estimate_minutes} reload={d.reload} />
          <Links taskId={t.id} items={d.data.links} canEdit={canEdit} reload={d.reload} />
          <Files taskId={t.id} items={d.data.files} canEdit={canEdit} reload={d.reload} />
          <Deps taskId={t.id} deps={d.data.deps} all={others.data ?? []} canEdit={canEdit} reload={d.reload} />
          <Section title="Historique" collapsible defaultOpen={false} meta={d.data.events.length}>
            <ul className="max-h-80 space-y-2 overflow-y-auto text-sm">
              {d.data.events.map((e: any) => (
                <li key={e.id} className="border-l-2 border-line pl-3">
                  <div className="text-xs text-slate-500">{fmtDate(e.at, true)} · {nameOf(profiles, e.actor_id)}</div>
                  <div>{eventLabel(e, profiles)}</div>
                </li>
              ))}
            </ul>
          </Section>
        </div>
      </div>

      <Sheet open={sheet === 'retour'} onClose={() => setSheet(null)} title="Demander une retouche">
        <ReturnForm key={returnFrom} initial={returnFrom} onSubmit={(cause) => act({ status: 'a_corriger', return_cause: cause })} />
      </Sheet>
      <Sheet open={sheet === 'livrer'} onClose={() => setSheet(null)} title="Livraison finale">
        <DeliverForm validated={!!t.internal_validated_at} onSubmit={(proof) => act({ status: 'livree', delivery_proof: proof || t.delivery_proof })} />
      </Sheet>
      <Sheet open={sheet === 'bloquer'} onClose={() => setSheet(null)} title="Signaler un blocage">
        <BlockForm onSubmit={(reason, who) => act({ blocked: true, blocked_reason: reason, waiting_on: who })} />
      </Sheet>
      <Sheet open={sheet === 'reviser'} onClose={() => setSheet(null)} title="Réviser l’échéance">
        <ReviseForm t={t} onSubmit={(due, reason, cause) => act({ due_revised: due, due_change_reason: reason, delay_cause: cause })} />
      </Sheet>
    </div>
  )
}

/** Menu « Plus d’actions » : les actions rares restent accessibles sans encombrer l’en-tête. */
/** Attente de retour (vérification interne ou client) : temps en pause, date de retour et relances. */
function WaitingPanel({ t, now, canEdit, onSave }: { t: Task; now: Date; canEdit: boolean; onSave: (v: string | null) => void }) {
  const [editing, setEditing] = useState(false)
  const [v, setV] = useState(t.return_expected_on ?? '')
  const today = localDateKey(now)
  const due = deadline(t, now)
  const left = due ? due.getTime() - now.getTime() : null
  const overdue = !!t.return_expected_on && t.return_expected_on < today
  const who = t.status === 'en_validation' ? 'la vérification interne' : 'le client'
  return (
    <div className="mt-4 space-y-2 rounded-lg border border-sky-100 bg-sky-50 p-3 text-sm text-sky-900">
      <p className="flex items-start gap-2"><PauseCircle className="mt-0.5 size-4 shrink-0" />
        <span>Temps en pause jusqu’au retour de {who}.{left !== null && <> Il restera <b>{left > 0 ? fmtRemaining(left) : 'aucun délai'}</b> avant l’échéance à la reprise.</>}</span></p>
      {!editing ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pl-6">
          {t.return_expected_on
            ? <span className={cx(overdue && 'font-medium text-rose-700')}><BellRing className="mr-1 inline size-3.5" />Retour attendu le {fmtDate(t.return_expected_on)}{overdue ? ' : relance tous les 2 jours' : t.return_expected_on === today ? ' : relance aujourd’hui' : ''}</span>
            : <span className="text-sky-800">Aucune date de retour : pas de relance.</span>}
          {canEdit && <button type="button" className="min-h-9 font-medium text-brand-700 underline" onClick={() => { setV(t.return_expected_on ?? ''); setEditing(true) }}>{t.return_expected_on ? 'Modifier' : 'Fixer la date de retour'}</button>}
        </div>
      ) : (
        <form className="flex flex-wrap items-end gap-2 pl-6" onSubmit={(e) => { e.preventDefault(); onSave(v || null); setEditing(false) }}>
          <label className="text-xs text-slate-600">Date de retour attendue
            <input type="date" className="input mt-1 block" min={today} value={v} onChange={(e) => setV(e.target.value)} autoFocus />
          </label>
          <Button kind="primary" disabled={!v}>Enregistrer</Button>
          {t.return_expected_on && <Button type="button" onClick={() => { onSave(null); setEditing(false) }}>Retirer</Button>}
          <Button type="button" kind="ghost" onClick={() => setEditing(false)}>Annuler</Button>
          <p className="w-full text-xs text-slate-600">Vous recevrez une relance ce jour-là, puis tous les 2 jours tant que le retour n’a pas eu lieu.</p>
        </form>
      )}
    </div>
  )
}

function MoreActions({ items }: { items: (false | { label: string; run: () => unknown; danger?: boolean })[] }) {
  const list = items.filter(Boolean) as { label: string; run: () => unknown; danger?: boolean }[]
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [open])
  if (!list.length) return null
  return (
    <div ref={ref} className="relative">
      <Button type="button" kind="ghost" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}><MoreHorizontal className="size-4" />Plus d’actions</Button>
      {open && (
        <div role="menu" className="absolute left-0 z-30 mt-1 min-w-52 rounded-lg border border-line bg-white py-1 shadow-lg">
          {list.map((x) => (
            <button key={x.label} role="menuitem" type="button" onClick={() => { setOpen(false); x.run() }}
              className={cx('flex min-h-10 w-full items-center px-3 text-left text-sm hover:bg-slate-50', x.danger ? 'text-rose-700' : 'text-slate-700')}>{x.label}</button>
          ))}
        </div>
      )}
    </div>
  )
}

function eventLabel(e: any, profiles: any[]) {
  const x = e.data ?? {}
  switch (e.kind) {
    case 'creation': return 'Tâche créée'
    case 'statut': return `Statut : ${STATUS_LABEL[x.avant as keyof typeof STATUS_LABEL] ?? x.avant} → ${STATUS_LABEL[x.apres as keyof typeof STATUS_LABEL] ?? x.apres}`
    case 'echeance_revisee': return `Échéance révisée au ${fmtDate(x.apres, true)} — ${x.motif ?? ''}`
    case 'validation_interne': return 'Validation interne'
    case 'affectation': return `Affectée à ${nameOf(profiles, x.apres)}`
    case 'bloquee': return `Bloquée : ${x.motif ?? ''}${x.attente ? ` (attente : ${x.attente})` : ''}`
    case 'debloquee': return 'Débloquée'
    case 'prestataire': return x.apres ? 'Confiée à un prestataire externe' : 'Reprise en interne'
    default: return e.kind
  }
}

function DetailsForm({ t, canEdit, refs, onSave, contributors, reload }: any) {
  const { profiles, isManager, financeWrite } = useSession()
  const canProvider = isManager || financeWrite
  const providers = useAsync(async () => canProvider ? (await q(supabase.from('providers').select('id, name, specialty, active').order('name'))) as any[] : [], [canProvider])
  const [f, setF] = useState<any>(t)
  const [unlock, setUnlock] = useState(false)
  useEffect(() => { setF(t); setUnlock(false) }, [t])
  const subcontracted = (lineId: string | null) => {
    const typeId = refs?.lines.find((l: any) => l.id === lineId)?.service_type_id
    return !!refs?.types.find((x: any) => x.id === typeId)?.subcontracted
  }
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value === '' ? null : e.target.value })
  const lines = refs?.lines.filter((l: any) => l.project_id === f.project_id) ?? []
  const dels = refs?.deliverables.filter((x: any) => x.service_line_id === f.service_line_id) ?? []
  const dis = !canEdit
  async function toggleContrib(pid: string, on: boolean) {
    try {
      if (on) await q(supabase.from('task_contributors').insert({ task_id: t.id, profile_id: pid }))
      else await q(supabase.from('task_contributors').delete().eq('task_id', t.id).eq('profile_id', pid))
      reload()
    } catch (e: any) { alert(e.message) }
  }
  return (
    <Section title="Fiche" collapsible defaultOpen={false}>
      <fieldset disabled={dis} className="grid gap-3 md:grid-cols-2">
        {!unlock ? (
          <div className="flex items-start justify-between gap-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-400 md:col-span-2">
            <dl className="grid min-w-0 gap-1.5 sm:grid-cols-3 sm:gap-3">
              <div className="min-w-0"><dt className="text-xs">Titre</dt><dd className="truncate">{t.title}</dd></div>
              <div className="min-w-0"><dt className="text-xs">Client</dt><dd className="truncate">{refs?.clients.find((c: any) => c.id === t.client_id)?.name ?? '—'}</dd></div>
              <div className="min-w-0"><dt className="text-xs">Échéance</dt><dd>{t.due_initial ? fmtDate(t.due_initial, true) : '—'}</dd></div>
            </dl>
            {canEdit && <button type="button" className="tap flex shrink-0 items-center gap-1 text-xs font-medium text-slate-500 hover:text-brand-700" onClick={() => setUnlock(true)} aria-label="Modifier le titre et le client"><Pencil className="size-3.5" />Modifier</button>}
          </div>
        ) : <>
        <DictateInput label="Titre" value={f.title ?? ''} onChange={(v) => setF({ ...f, title: v })} />
        <Field label="Client">
          <ClientSelect clients={refs?.clients ?? []} allowNone value={f.client_id ?? ''} onChange={(id) => {
            const client_id = id || null
            const keep = refs?.projects.find((p: any) => p.id === f.project_id)?.client_id === client_id
            setF({ ...f, client_id, ...(keep ? {} : { project_id: null, service_line_id: null, deliverable_id: null }) })
          }} />
        </Field>
        </>}
        <Field label="Projet ou campagne (facultatif)" hint="Utile pour rattacher la tâche à une prestation facturée.">
          <select className="input" value={f.project_id ?? ''} onChange={(e) => setF({ ...f, project_id: e.target.value || null, service_line_id: null, deliverable_id: null })}>
            <option value="">— Aucun —</option>{refs?.projects.filter((p: any) => !f.client_id || p.client_id === f.client_id).map((p: any) => <option key={p.id} value={p.id}>{projectLabel(refs, p.id)}</option>)}
          </select>
        </Field>
        <Field label="Prestation associée">
          <select className="input" value={f.service_line_id ?? ''} onChange={(e) => { const id = e.target.value || null; setF({ ...f, service_line_id: id, deliverable_id: null, ...(subcontracted(id) ? { needs_supplier: true } : {}) }) }}>
            <option value="">— Aucune —</option>{lines.map((l: any) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
        </Field>
        <Field label="Livrable associé">
          <select className="input" value={f.deliverable_id ?? ''} onChange={set('deliverable_id')}>
            <option value="">— Aucun —</option>{dels.map((x: any) => <option key={x.id} value={x.id}>{x.title}</option>)}
          </select>
        </Field>
        <Field label="Demandeur"><input className="input" value={f.requester ?? ''} onChange={set('requester')} placeholder="Ex. Direction générale" /></Field>
        <Field label="Reçue le"><input className="input" type="datetime-local" value={isoToLocalInput(f.received_at)} onChange={(e) => setF({ ...f, received_at: localInputToIso(e.target.value) })} /></Field>
        <Field label="Responsable principal">
          <select className="input" value={f.assignee_id ?? ''} onChange={set('assignee_id')} disabled={!isManager}>
            <option value="">— À affecter —</option>{profiles.filter((p: any) => p.active).map((p: any) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        </Field>
        {canProvider && <Field label="Prestataire externe" hint="Si la tâche est sous-traitée (photographe, imprimeur…).">
          <select className="input" value={f.provider_id ?? ''} onChange={(e) => setF({ ...f, provider_id: e.target.value || null, ...(e.target.value ? { needs_supplier: true } : {}) })}>
            <option value="">— Réalisée en interne —</option>
            {(providers.data ?? []).filter((x: any) => x.active || x.id === f.provider_id).map((x: any) => <option key={x.id} value={x.id}>{x.name}{x.specialty ? ` · ${x.specialty}` : ''}</option>)}
          </select>
        </Field>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Durée estimée (min)"><input className="input" type="number" min={0} step={15} value={f.estimate_minutes ?? ''} onChange={set('estimate_minutes')} /></Field>
          <Field label="Complexité">
            <select className="input" value={f.points ?? ''} onChange={set('points')}>
              <option value="">—</option>{[1, 2, 3, 5, 8].map((p) => <option key={p} value={p}>{p} pt{p > 1 ? 's' : ''}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Urgence">
          <select className="input" value={f.urgency ?? ''} onChange={set('urgency')}>
            <option value="">Selon l’échéance</option><option value="urgent">Urgente</option><option value="non_urgent">Non urgente</option>
          </select>
        </Field>
        <Field label="Importance" hint="Impact client, engagements, objectifs, risques — pas le seul montant.">
          <select className="input" value={f.importance ?? ''} onChange={set('importance')}>
            <option value="">À qualifier</option><option value="important">Importante</option><option value="peu_important">Peu importante</option>
          </select>
        </Field>
        <Field label="Récurrence">
          <select className="input" value={f.recurrence} onChange={set('recurrence')}>
            <option value="aucune">Aucune</option><option value="quotidienne">Quotidienne</option><option value="hebdomadaire">Hebdomadaire</option><option value="mensuelle">Mensuelle</option>
          </select>
        </Field>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-brand-500" checked={!!f.is_internal} onChange={set('is_internal')} />Travail interne (non facturable, mais mesuré)</label>
        <label className="flex min-h-11 items-center gap-2 text-sm md:col-span-2"><input type="checkbox" className="size-5 accent-brand-500" checked={!!f.needs_supplier} onChange={set('needs_supplier')} />Sous-traitance : fichiers à transmettre à un fournisseur après validation du client</label>
        <div className="md:col-span-2"><DescriptionField value={f.brief ?? ''} onChange={(v) => setF({ ...f, brief: v || null })} /></div>
      </fieldset>
      <div>
        <span className="label">Contributeurs</span>
        <div className="flex flex-wrap gap-2">
          {profiles.filter((p: any) => p.active && p.id !== t.assignee_id && p.role !== 'finance').map((p: any) => {
            const on = contributors.some((c: any) => c.profile_id === p.id)
            return <button key={p.id} disabled={!isManager} onClick={() => toggleContrib(p.id, !on)} aria-pressed={on}
              className={`min-h-9 rounded-full border px-3 text-sm ${on ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-line bg-white text-slate-600'}`}>{p.full_name}</button>
          })}
        </div>
      </div>
      {canEdit && <Button kind="primary" onClick={() => {
        const { title, client_id, project_id, service_line_id, deliverable_id, requester, received_at, assignee_id, estimate_minutes, points, urgency, importance, recurrence, is_internal, needs_supplier, brief } = f
        onSave({ title, client_id, project_id, service_line_id, deliverable_id, requester, received_at, assignee_id, estimate_minutes: estimate_minutes === null ? null : +estimate_minutes, points: points === null ? null : +points, urgency, importance, recurrence, is_internal, needs_supplier: !!needs_supplier, brief, ...(canProvider ? { provider_id: f.provider_id ?? null } : {}) })
      }}>Enregistrer la fiche</Button>}
    </Section>
  )
}

function InitialDue({ onSet }: { onSet: (v: string | null) => void }) {
  const [v, setV] = useState('')
  return <div className="flex gap-2"><input className="input" type="datetime-local" value={v} onChange={(e) => setV(e.target.value)} aria-label="Échéance initiale" /><Button onClick={() => v && onSet(localInputToIso(v))}>Fixer</Button></div>
}

function ReviseForm({ t, onSubmit }: { t: Task; onSubmit: (due: string | null, reason: string, cause: DelayCause | null) => void }) {
  const [due, setDue] = useState(isoToLocalInput(t.due_revised ?? t.due_initial)), [reason, setReason] = useState(''), [cause, setCause] = useState<string>(t.delay_cause ?? '')
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); onSubmit(localInputToIso(due), reason, (cause || null) as any) }}>
      <Field label="Nouvelle échéance"><input className="input" type="datetime-local" required value={due} onChange={(e) => setDue(e.target.value)} /></Field>
      <DictateTextarea label="Motif *" required value={reason} onChange={setReason} />
      <Field label="Cause du décalage" hint="Un décalage non imputable à la production n’est pas compté contre l’exécutant (le brut reste conservé).">
        <select className="input" value={cause} onChange={(e) => setCause(e.target.value)}>
          <option value="">Non précisée</option>{Object.entries(CAUSE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </Field>
      <Button kind="primary" className="w-full">Enregistrer la révision</Button>
    </form>
  )
}

function ReturnForm({ onSubmit, initial = 'production' }: { onSubmit: (c: DelayCause) => void; initial?: DelayCause }) {
  const [c, setC] = useState<DelayCause>(initial)
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); onSubmit(c) }}>
      <Field label="Cause de la retouche" hint="Seules les erreurs de production comptent dans la qualité de l’exécutant.">
        <select className="input" value={c} onChange={(e) => setC(e.target.value as DelayCause)}>{Object.entries(CAUSE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </Field>
      <Button kind="danger" className="w-full">Passer en retouche</Button>
    </form>
  )
}

function DeliverForm({ validated, onSubmit }: { validated: boolean; onSubmit: (proof: string) => void }) {
  const [p, setP] = useState('')
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); onSubmit(p) }}>
      <p className="text-sm text-slate-600">{validated ? 'La tâche est validée en interne. Vous pouvez ajouter une preuve de livraison.' : 'Pas de validation interne : une preuve de livraison est obligatoire.'}</p>
      <Field label={validated ? 'Preuve de livraison (facultatif)' : 'Preuve de livraison *'}><input className="input" required={!validated} value={p} onChange={(e) => setP(e.target.value)} placeholder="Lien, n° de BL, email de validation client…" /></Field>
      <Button kind="primary" className="w-full">Confirmer la livraison</Button>
    </form>
  )
}

function BlockForm({ onSubmit }: { onSubmit: (reason: string, who: string) => void }) {
  const [r, setR] = useState(''), [w, setW] = useState('')
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); onSubmit(r, w) }}>
      <DictateTextarea label="Motif du blocage *" required value={r} onChange={setR} />
      <Field label="Action attendue de"><input className="input" value={w} onChange={(e) => setW(e.target.value)} placeholder="Ex. Client — validation du logo" /></Field>
      <Button kind="primary" className="w-full">Signaler</Button>
    </form>
  )
}

function Checklist({ taskId, items, canEdit, reload }: any) {
  const [label, setLabel] = useState('')
  const run = async (p: PromiseLike<any>) => { try { await q(p as any); reload() } catch (e: any) { alert(e.message) } }
  // Échange avec l’étape voisine ; les positions sont renumérotées pour rester distinctes.
  const move = async (from: number, to: number) => {
    const order = [...items]; const [x] = order.splice(from, 1); order.splice(to, 0, x)
    try {
      await Promise.all(order.map((it: any, i: number) => it.position === i ? null : q(supabase.from('task_checklist').update({ position: i }).eq('id', it.id))))
      reload()
    } catch (e: any) { alert(e.message) }
  }
  const done = items.filter((i: any) => i.done).length
  return (
    <Section title="Checklist" meta={items.length ? `${done}/${items.length}` : undefined}>
      <ul className="space-y-1">
        {items.map((i: any, n: number) => (
          <li key={i.id} className="flex min-h-11 items-center gap-3">
            <input type="checkbox" className="size-5 accent-brand-500" disabled={!canEdit} checked={i.done} aria-label={i.label}
              onChange={() => run(supabase.from('task_checklist').update({ done: !i.done }).eq('id', i.id))} />
            <span className={cx('min-w-0 flex-1', i.done && 'text-slate-400 line-through')}>{i.label}</span>
            {canEdit && items.length > 1 && <span className="flex shrink-0">
              <button type="button" className="tap flex items-center justify-center text-slate-400 hover:text-slate-700 disabled:opacity-30" disabled={n === 0} onClick={() => move(n, n - 1)} aria-label={`Monter l’étape « ${i.label} »`}><ArrowUp className="size-4" /></button>
              <button type="button" className="tap flex items-center justify-center text-slate-400 hover:text-slate-700 disabled:opacity-30" disabled={n === items.length - 1} onClick={() => move(n, n + 1)} aria-label={`Descendre l’étape « ${i.label} »`}><ArrowDown className="size-4" /></button>
            </span>}
          </li>
        ))}
      </ul>
      {canEdit && <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (label.trim()) { run(supabase.from('task_checklist').insert({ task_id: taskId, label, position: items.length ? Math.max(...items.map((i: any) => i.position ?? 0)) + 1 : 0 })); setLabel('') } }}>
        <input className="input" placeholder="Ajouter une étape" value={label} onChange={(e) => setLabel(e.target.value)} /><Button>Ajouter</Button>
      </form>}
    </Section>
  )
}

function Comments({ taskId, items, reload }: any) {
  const { profiles, profile } = useSession()
  const [body, setBody] = useState('')
  return (
    <Section title="Commentaires">
      {items.length === 0 && <p className="text-sm text-slate-500">Aucun commentaire.</p>}
      <ul className="space-y-3">
        {items.map((c: any) => (
          <li key={c.id} className="rounded-lg bg-slate-50 p-3 text-sm">
            <div className="mb-1 text-xs text-slate-500">{nameOf(profiles, c.author_id)} · {fmtDate(c.created_at, true)}</div>
            <p className="whitespace-pre-wrap">{c.body}</p>
          </li>
        ))}
      </ul>
      <form className="flex gap-2" onSubmit={async (e) => {
        e.preventDefault(); if (!body.trim()) return
        try { await q(supabase.from('task_comments').insert({ task_id: taskId, body, author_id: profile!.id })); setBody(''); reload() } catch (er: any) { alert(er.message) }
      }}>
        <input className="input" placeholder="Écrire un commentaire" value={body} onChange={(e) => setBody(e.target.value)} /><Button kind="primary" aria-label="Envoyer"><Send className="size-4" /></Button>
      </form>
    </Section>
  )
}

function TimeBox({ taskId, items, total, estimate, reload }: any) {
  const { profiles, profile } = useSession()
  const [min, setMin] = useState('60'), [day, setDay] = useState(new Date().toISOString().slice(0, 10)), [note, setNote] = useState('')
  return (
    <Section title="Temps saisi" collapsible defaultOpen={items.length > 0} meta={`${fmtMin(total)} / ${fmtMin(estimate)} prévu`} info="Saisie facultative du temps passé, en complément du chronomètre automatique.">
      <form className="grid grid-cols-[1fr_1fr_auto] gap-2" onSubmit={async (e) => {
        e.preventDefault()
        try { await q(supabase.from('time_entries').insert({ task_id: taskId, profile_id: profile!.id, minutes: +min, spent_on: day, note: note || null })); setNote(''); reload() } catch (er: any) { alert(er.message) }
      }}>
        <select className="input" value={min} onChange={(e) => setMin(e.target.value)} aria-label="Durée">
          {[15, 30, 45, 60, 90, 120, 180, 240, 360, 480].map((m) => <option key={m} value={m}>{fmtMin(m)}</option>)}
        </select>
        <input className="input" type="date" value={day} onChange={(e) => setDay(e.target.value)} aria-label="Date" />
        <Button kind="primary"><Clock className="size-4" />Saisir</Button>
        <input className="input col-span-3" placeholder="Note (facultatif)" value={note} onChange={(e) => setNote(e.target.value)} />
      </form>
      <ul className="divide-y divide-line text-sm">
        {items.map((x: any) => (
          <li key={x.id} className="flex min-h-11 items-center justify-between gap-2">
            <span>{fmtDate(x.spent_on)} · {nameOf(profiles, x.profile_id)}{x.note ? ` — ${x.note}` : ''}</span>
            <span className="num flex items-center gap-2 font-medium">{fmtMin(x.minutes)}
              {x.profile_id === profile!.id && <button aria-label="Supprimer" className="tap flex items-center justify-center text-slate-400" onClick={async () => { await supabase.from('time_entries').delete().eq('id', x.id); reload() }}><Trash2 className="size-4" /></button>}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  )
}

function Links({ taskId, items, canEdit, reload }: any) {
  const [label, setLabel] = useState(''), [url, setUrl] = useState('')
  const nextVersion = (l: string) => 1 + Math.max(0, ...items.filter((i: any) => i.label === l).map((i: any) => i.version))
  return (
    <Section title="Livrables" collapsible defaultOpen={items.length > 0} meta={items.length || undefined} info="Liens vers les fichiers livrés. Un même nom crée une nouvelle version, sans valeur financière supplémentaire.">
      {items.length === 0 && <p className="text-sm text-slate-500">Aucun lien.</p>}
      <ul className="space-y-1 text-sm">
        {items.map((i: any) => <li key={i.id} className="flex min-h-10 items-center gap-2"><Link2 className="size-4 text-slate-400" /><a className="truncate text-brand-600 underline" href={i.url} target="_blank" rel="noreferrer">{i.label}</a><Badge>v{i.version}</Badge><span className="ml-auto text-xs text-slate-500">{fmtDate(i.created_at)}</span></li>)}
      </ul>
      {canEdit && <form className="grid gap-2" onSubmit={async (e) => {
        e.preventDefault()
        try { await q(supabase.from('task_links').insert({ task_id: taskId, label, url, version: nextVersion(label) })); setLabel(''); setUrl(''); reload() } catch (er: any) { alert(er.message) }
      }}>
        <input className="input" required placeholder="Nom (même nom = nouvelle version)" value={label} onChange={(e) => setLabel(e.target.value)} />
        <div className="flex gap-2"><input className="input" required type="url" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} /><Button>Ajouter</Button></div>
      </form>}
    </Section>
  )
}

function Files({ taskId, items, canEdit, reload }: any) {
  const [busy, setBusy] = useState(false)
  async function upload(file: File) {
    setBusy(true)
    try {
      const path = `tasks/${taskId}/${Date.now()}-${file.name.replace(/[^\w.-]+/g, '_')}`
      const { error } = await supabase.storage.from('attachments').upload(path, file)
      if (error) throw error
      await q(supabase.from('task_files').insert({ task_id: taskId, storage_path: path, name: file.name }))
      reload()
    } catch (e: any) { alert(e.message) } finally { setBusy(false) }
  }
  async function open(path: string) {
    // lien signé de courte durée : le bucket est privé
    const { data, error } = await supabase.storage.from('attachments').createSignedUrl(path, 60)
    if (error) alert(error.message); else window.open(data.signedUrl, '_blank')
  }
  return (
    <Section title="Pièces jointes" collapsible defaultOpen={items.length > 0} meta={items.length || undefined}>
      {items.length === 0 && <p className="text-sm text-slate-500">Aucun fichier.</p>}
      <ul className="space-y-1 text-sm">{items.map((f: any) => <li key={f.id}><button className="flex min-h-10 items-center gap-2 text-left text-brand-600 underline" onClick={() => open(f.storage_path)}><Paperclip className="size-4" />{f.name}</button></li>)}</ul>
      {canEdit && <label className="tap inline-flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-slate-300 px-3 text-sm text-slate-600 hover:bg-slate-50">
        <Paperclip className="size-4" />{busy ? 'Envoi…' : 'Ajouter un fichier'}<input type="file" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
      </label>}
    </Section>
  )
}

function Deps({ taskId, deps, all, canEdit, reload }: any) {
  const [sel, setSel] = useState('')
  const title = (id: string) => all.find((t: any) => t.id === id)
  return (
    <Section title="Dépendances" collapsible defaultOpen={deps.length > 0} meta={deps.length || undefined}>
      {deps.length === 0 && <p className="text-sm text-slate-500">Aucune dépendance.</p>}
      <ul className="space-y-1 text-sm">
        {deps.map((d: any) => { const t = title(d.depends_on_id); return <li key={d.depends_on_id} className="flex min-h-10 items-center gap-2"><a className="text-brand-600 underline" href={`#/taches/${d.depends_on_id}`}>{t?.title ?? 'Tâche non visible'}</a>{t && <StatusBadge s={t.status} />}</li> })}
      </ul>
      {canEdit && <div className="flex gap-2">
        <select className="input" value={sel} onChange={(e) => setSel(e.target.value)} aria-label="Tâche dont dépend celle-ci">
          <option value="">Dépend de…</option>{all.filter((t: any) => t.id !== taskId).map((t: any) => <option key={t.id} value={t.id}>{t.title}</option>)}
        </select>
        <Button onClick={async () => { if (!sel) return; try { await q(supabase.from('task_dependencies').insert({ task_id: taskId, depends_on_id: sel })); setSel(''); reload() } catch (e: any) { alert(e.message) } }}>Lier</Button>
      </div>}
    </Section>
  )
}
