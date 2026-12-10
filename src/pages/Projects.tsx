import { useMemo, useState } from 'react'
import { ArrowLeft, Archive, FileText, FolderKanban, Megaphone, Pencil, Plus, Receipt, Search, Trash2 } from 'lucide-react'
import { supabase, q } from '../lib/supabase'
import { useSession } from '../lib/session'
import { useAsync } from '../lib/useAsync'
import { go } from '../lib/router'
import { fetchBilling, fetchRefs, fetchStatusEvents, fetchTasks, projectLabel, removeRow, taskOrigin, type Billing, type Refs } from '../lib/api'
import { OPEN_STATUSES, formatXAF, isLate, projectEarnings, projectFamily } from '../lib/metrics'
import type { Project, Task } from '../lib/types'
import { Badge, Button, Card, DeleteButton, Empty, ErrorBox, Field, Loading, PageHeader, Section, Segmented, Sheet, cx, fmtDate } from '../components/ui'
import { GlobalChronos, QuickCreate, TaskCard, taskMatches } from '../components/TaskBits'
import { DescriptionField, DictateInput } from '../components/Dictation'
import { DocForm, DocPdf, QUOTE_STATUS, QUOTE_TONE } from '../components/Billing'

const KIND_LABEL = { projet: 'Projet', campagne: 'Campagne' } as const

/** Avancement d'un ensemble de tâches (les tâches annulées ne comptent pas). */
function progress(tasks: Task[], now: Date) {
  const live = tasks.filter((t) => t.status !== 'annulee')
  const closed = live.filter((t) => t.status === 'livree').length
  return {
    total: live.length, closed, pct: live.length ? Math.round((closed / live.length) * 100) : 0,
    late: live.filter((t) => isLate(t, now)).length, blocked: live.filter((t) => t.blocked && OPEN_STATUSES.includes(t.status)).length,
  }
}

function KindIcon({ kind, className }: { kind: Project['kind']; className?: string }) {
  return kind === 'campagne' ? <Megaphone className={cx('text-violet-600', className)} /> : <FolderKanban className={cx('text-brand-600', className)} />
}

function ProgressBar({ pct }: { pct: number }) {
  return (
    <div className="h-2 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className={cx('h-full rounded-full', pct === 100 ? 'bg-emerald-500' : 'bg-brand-500')} style={{ width: `${pct}%` }} />
    </div>
  )
}

function useData() {
  const { financeRead } = useSession()
  const refs = useAsync(fetchRefs, [])
  const tasks = useAsync(fetchTasks, [])
  const billing = useAsync<Billing | null>(async () => (financeRead ? fetchBilling() : null), [financeRead])
  return { refs, tasks, billing, reload: () => { refs.reload(); tasks.reload(); billing.reload() } }
}

export default function Projects() {
  const { isManager, financeWrite, financeRead } = useSession()
  const canEdit = isManager || financeWrite
  const { refs, tasks, billing, reload } = useData()
  const [kind, setKind] = useState<'tous' | Project['kind']>('tous')
  const [search, setSearch] = useState('')
  const [archived, setArchived] = useState(false)
  const [creating, setCreating] = useState<null | Project['kind']>(null)

  if (refs.loading || tasks.loading) return <Loading />
  if (refs.error) return <ErrorBox error={refs.error} onRetry={refs.reload} />
  if (tasks.error) return <ErrorBox error={tasks.error} onRetry={tasks.reload} />
  const r = refs.data!, all = tasks.data!
  const now = new Date()
  const list = r.projects
    .filter((p) => (kind === 'tous' || p.kind === kind) && p.archived === archived &&
      (search === '' || `${p.name} ${p.reference ?? ''} ${projectLabel(r, p.id)}`.toLowerCase().includes(search.trim().toLowerCase())))
    // chaque projet rattaché à une campagne s'affiche juste après elle
    .sort((a, b) => (a.parent_id ?? a.id).localeCompare(b.parent_id ?? b.id) || Number(!!a.parent_id) - Number(!!b.parent_id) || a.name.localeCompare(b.name))

  return (
    <div className="space-y-4">
      <PageHeader title="Projets & campagnes" subtitle="Chaque projet ou campagne regroupe plusieurs tâches."
        actions={canEdit && r.clients.length > 0 && <div className="flex gap-2">
          <Button onClick={() => setCreating('campagne')}><Plus className="size-4" />Campagne</Button>
          <Button kind="primary" onClick={() => setCreating('projet')}><Plus className="size-4" />Projet</Button>
        </div>} />

      <div className="surface flex flex-wrap items-center gap-2 rounded-xl p-3">
        <label className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
          <input className="input !pl-9" placeholder="Rechercher…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Rechercher" />
        </label>
        <Segmented value={kind} onChange={setKind} options={[{ value: 'tous', label: 'Tous' }, { value: 'campagne', label: 'Campagnes' }, { value: 'projet', label: 'Projets' }]} />
        <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />Archivés</label>
      </div>

      {r.clients.length === 0 ? <Empty title="Aucun client" hint="Créez d'abord un client dans « Clients & prestations »." /> :
        list.length === 0 ? <Empty title={archived ? 'Aucun élément archivé' : 'Aucun projet ni campagne'} hint={canEdit ? 'Créez une campagne ou un projet, puis ajoutez-y des tâches.' : undefined} /> : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {list.map((p) => {
              const fam = projectFamily(r.projects, p.id)
              const pr = progress(all.filter((t) => t.project_id && fam.includes(t.project_id)), now)
              const money = billing.data ? projectEarnings(fam, billing.data.invoices, billing.data.quotes) : null
              const client = r.clients.find((c) => c.id === p.client_id)
              const parent = p.parent_id ? r.projects.find((x) => x.id === p.parent_id) : null
              const children = r.projects.filter((x) => x.parent_id === p.id && !x.archived).length
              return (
                <Card key={p.id} onClick={() => go(`/projets/${p.id}`)} className={cx('cursor-pointer !p-4 hover:ring-2 hover:ring-brand-200', p.parent_id && 'border-l-4 border-l-violet-200')}>
                  <div className="flex items-start gap-2">
                    <KindIcon kind={p.kind} className="mt-0.5 size-5 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold leading-snug">{p.name}</div>
                      <div className="truncate text-xs text-slate-500">{client?.name}{parent && ` · campagne ${parent.name}`}{p.reference && ` · ${p.reference}`}</div>
                    </div>
                    <Badge tone={p.kind === 'campagne' ? 'violet' : 'indigo'}>{KIND_LABEL[p.kind]}</Badge>
                  </div>
                  <div className="mt-3 flex items-center justify-between text-xs text-slate-600">
                    <span>{pr.closed}/{pr.total} tâche{pr.total > 1 ? 's' : ''} clôturée{pr.closed > 1 ? 's' : ''}{p.kind === 'campagne' && ` · ${children} projet${children > 1 ? 's' : ''}`}</span>
                    <b>{pr.pct} %</b>
                  </div>
                  <div className="mt-1"><ProgressBar pct={pr.pct} /></div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {pr.late > 0 && <Badge tone="rose">{pr.late} en retard</Badge>}
                    {pr.blocked > 0 && <Badge tone="amber">{pr.blocked} bloquée{pr.blocked > 1 ? 's' : ''}</Badge>}
                    {(p.start_on || p.end_on) && <Badge>{p.start_on ? fmtDate(p.start_on) : '…'} → {p.end_on ? fmtDate(p.end_on) : '…'}</Badge>}
                  </div>
                  {financeRead && money && (
                    <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-2 text-xs">
                      <div><div className="text-slate-500">Rapporté (facturé HT)</div><div className="font-semibold text-emerald-700">{formatXAF(money.invoiced)}</div></div>
                      <div><div className="text-slate-500">Devisé HT</div><div className="font-semibold">{formatXAF(money.quoted)}</div></div>
                    </div>
                  )}
                </Card>
              )
            })}
          </div>
        )}

      <Sheet open={!!creating} onClose={() => setCreating(null)} title={creating === 'campagne' ? 'Nouvelle campagne' : 'Nouveau projet'}>
        {creating && <ProjectEditForm key={creating} refs={r} kind={creating} onDone={(id) => { setCreating(null); reload(); go(`/projets/${id}`) }} />}
      </Sheet>
    </div>
  )
}

export function ProjectDetail({ id }: { id: string }) {
  const { isManager, financeRead, financeWrite } = useSession()
  const canEdit = isManager || financeWrite
  const { refs, tasks, billing, reload } = useData()
  const events = useAsync(fetchStatusEvents, [])
  const [filter, setFilter] = useState<'ouvertes' | 'toutes'>('ouvertes')
  const [sheet, setSheet] = useState<null | 'modifier' | 'tache' | 'ajouter' | 'sous-projet' | 'devis' | 'facture'>(null)
  const [delErr, setDelErr] = useState<string | null>(null)

  if (refs.loading || tasks.loading) return <Loading />
  if (refs.error) return <ErrorBox error={refs.error} onRetry={refs.reload} />
  if (tasks.error) return <ErrorBox error={tasks.error} onRetry={tasks.reload} />
  const r = refs.data!, all = tasks.data!
  const p = r.projects.find((x) => x.id === id)
  if (!p) return <ErrorBox error="Projet ou campagne introuvable." />
  const now = new Date()
  const fam = projectFamily(r.projects, p.id)
  const famTasks = all.filter((t) => t.project_id && fam.includes(t.project_id))
  const shown = famTasks.filter((t) => filter === 'toutes' || OPEN_STATUSES.includes(t.status))
  const pr = progress(famTasks, now)
  const client = r.clients.find((c) => c.id === p.client_id)
  const parent = p.parent_id ? r.projects.find((x) => x.id === p.parent_id) : null
  const children = r.projects.filter((x) => x.parent_id === p.id)
  const b = billing.data
  const money = b ? projectEarnings(fam, b.invoices, b.quotes) : null
  const docs = b ? [
    ...b.quotes.filter((d) => fam.includes(d.project_id)).map((d) => ({ kind: 'devis' as const, d, n: b.links.filter((l) => l.quote_id === d.id).length })),
    ...b.invoices.filter((d) => fam.includes(d.project_id)).map((d) => ({ kind: 'facture' as const, d, n: b.links.filter((l) => l.invoice_id === d.id).length })),
  ].sort((x, y) => y.d.issued_on.localeCompare(x.d.issued_on)) : []
  const done = () => { setSheet(null); reload(); events.reload() }
  const what = `${p.kind === 'campagne' ? 'la campagne' : 'le projet'} « ${p.name} »`
  async function removeProject() {
    setDelErr(null)
    const nTask = all.filter((t) => t.project_id === p!.id).length
    const nLine = r.lines.filter((l) => l.project_id === p!.id).length
    if (nTask || nLine) {
      setDelErr(`Impossible de supprimer ${what} : il reste ${[nTask && `${nTask} tâche(s)`, nLine && `${nLine} prestation(s)`].filter(Boolean).join(' et ')}. Supprimez-les ou rattachez-les ailleurs d’abord, ou archivez-le.`)
      return
    }
    try {
      if (await removeRow('projects', p!.id, what + (children.length ? ` (ses ${children.length} projet(s) seront détachés de la campagne)` : ''),
        { linked: 'des devis, factures, encaissements ou coûts y sont encore rattachés' })) { reload(); go(parent ? `/projets/${parent.id}` : '/projets') }
    } catch (e: any) { setDelErr(e.message) }
  }
  async function removeDoc(kind: 'devis' | 'facture', d: any, n: number) {
    setDelErr(null)
    const label = kind === 'devis' ? `le devis « ${d.number} »` : `${d.is_credit_note ? "l'avoir" : 'la facture'} « ${d.number} »`
    try {
      if (await removeRow(kind === 'devis' ? 'quotes' : 'invoices', d.id, label + (n ? ' (détaché de ses tâches)' : ''),
        { files: [{ bucket: 'billing', path: d.file_path }], linked: 'des encaissements y sont rattachés' })) billing.reload()
    } catch (e: any) { setDelErr(e.message) }
  }

  return (
    <div className="space-y-4">
      <a href={parent ? `#/projets/${parent.id}` : '#/projets'} className="no-print inline-flex min-h-10 items-center gap-1 text-sm text-slate-600">
        <ArrowLeft className="size-4" />{parent ? (/^campagne\b/i.test(parent.name) ? parent.name : `Campagne ${parent.name}`) : 'Projets & campagnes'}</a>

      <Card>
        <div className="flex flex-wrap items-start gap-2">
          <KindIcon kind={p.kind} className="mt-1 size-6 shrink-0" />
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-semibold leading-tight md:text-2xl">{p.name}</h1>
            <p className="text-sm text-slate-500">{client?.name}{p.reference && ` · ${p.reference}`}{(p.start_on || p.end_on) && ` · ${p.start_on ? fmtDate(p.start_on) : '…'} → ${p.end_on ? fmtDate(p.end_on) : '…'}`}</p>
          </div>
          <Badge tone={p.kind === 'campagne' ? 'violet' : 'indigo'}>{KIND_LABEL[p.kind]}</Badge>
          {p.archived && <Badge>Archivé</Badge>}
        </div>
        {p.description && <p className="mt-3 whitespace-pre-line text-sm text-slate-700">{p.description}</p>}
        <div className="mt-4 grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
          <Mini label="Tâches" value={String(pr.total)} />
          <Mini label="Clôturées" value={`${pr.closed} · ${pr.pct} %`} />
          <Mini label="En retard" value={String(pr.late)} tone={pr.late ? 'text-rose-700' : undefined} />
          <Mini label="Bloquées" value={String(pr.blocked)} tone={pr.blocked ? 'text-amber-700' : undefined} />
        </div>
        <div className="mt-2"><ProgressBar pct={pr.pct} /></div>
        <div className="no-print mt-4 flex flex-wrap gap-2">
          <Button kind="primary" onClick={() => setSheet('tache')}><Plus className="size-4" />Nouvelle tâche</Button>
          {isManager && <Button onClick={() => setSheet('ajouter')}><Plus className="size-4" />Ajouter des tâches existantes</Button>}
          {canEdit && p.kind === 'campagne' && <Button onClick={() => setSheet('sous-projet')}><FolderKanban className="size-4" />Projet dans la campagne</Button>}
          {canEdit && <Button kind="ghost" onClick={() => setSheet('modifier')}><Pencil className="size-4" />Modifier</Button>}
          {canEdit && <Button kind="ghost" onClick={async () => { await q(supabase.from('projects').update({ archived: !p.archived }).eq('id', p.id)); reload() }}>
            <Archive className="size-4" />{p.archived ? 'Désarchiver' : 'Archiver'}</Button>}
          {canEdit && <Button kind="danger" onClick={removeProject}><Trash2 className="size-4" />Supprimer</Button>}
        </div>
        {delErr && <div className="mt-3"><ErrorBox error={delErr} /></div>}
      </Card>

      {financeRead && money && (
        <Section title="Ce que ça rapporte" action={financeWrite && <div className="flex gap-1">
          <Button kind="ghost" className="!min-h-8" onClick={() => setSheet('devis')}><FileText className="size-4" />Devis</Button>
          <Button kind="ghost" className="!min-h-8" onClick={() => setSheet('facture')}><Receipt className="size-4" />Facture</Button>
        </div>}>
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl bg-emerald-50 p-3 ring-1 ring-emerald-200"><div className="text-xs text-emerald-800">Rapporté (facturé HT)</div><div className="text-lg font-semibold text-emerald-900">{formatXAF(money.invoiced)}</div></div>
            <div className="rounded-xl bg-sky-50 p-3 ring-1 ring-sky-200"><div className="text-xs text-sky-800">Devisé HT</div><div className="text-lg font-semibold text-sky-900">{formatXAF(money.quoted)}</div></div>
            <div className="rounded-xl bg-white/70 p-3 ring-1 ring-slate-200"><div className="text-xs text-slate-600">Devis acceptés HT</div><div className="text-lg font-semibold">{formatXAF(money.accepted)}</div></div>
          </div>
          {p.kind === 'campagne' && <p className="text-xs text-slate-500">Inclut les projets rattachés à la campagne.</p>}
          {docs.length === 0 ? <p className="text-sm text-slate-500">Aucun devis ni facture.</p> : (
            <ul className="divide-y divide-slate-100 text-sm">
              {docs.map(({ kind, d, n }) => (
                <li key={d.id} className="flex flex-wrap items-center gap-2 py-2">
                  {kind === 'devis' ? <Badge tone={QUOTE_TONE[(d as any).status as keyof typeof QUOTE_TONE]}>Devis · {QUOTE_STATUS[(d as any).status as keyof typeof QUOTE_STATUS]}</Badge>
                    : (d as any).is_credit_note ? <Badge tone="rose">Avoir</Badge> : <Badge tone="indigo">Facture</Badge>}
                  <b>{d.number}</b><span className="text-slate-500">{fmtDate(d.issued_on)}</span>
                  <Badge tone={n ? 'violet' : 'slate'}>{n ? `${n} tâche${n > 1 ? 's' : ''}` : 'Aucune tâche'}</Badge>
                  <DocPdf kind={kind} doc={d} canWrite={financeWrite} onChange={billing.reload} />
                  <span className="ml-auto">{(d as any).is_credit_note ? '−' : ''}{formatXAF(d.amount_ht)} HT</span>
                  {financeWrite && <DeleteButton label={`Supprimer ${kind === 'devis' ? 'le devis' : 'la facture'} ${d.number}`} onClick={() => removeDoc(kind, d, n)} />}
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      {p.kind === 'campagne' && (
        <Section title={`Projets de la campagne (${children.length})`}>
          {children.length === 0 ? <p className="text-sm text-slate-500">Aucun projet rattaché. Les tâches peuvent aussi être rattachées directement à la campagne.</p> : (
            <ul className="space-y-2">
              {children.map((c) => {
                const cp = progress(all.filter((t) => t.project_id === c.id), now)
                return (
                  <li key={c.id}><a href={`#/projets/${c.id}`} className="block rounded-xl bg-white/70 p-3 ring-1 ring-slate-200 hover:ring-brand-300">
                    <div className="flex items-center gap-2 text-sm"><FolderKanban className="size-4 text-brand-600" /><b className="flex-1">{c.name}</b>
                      {c.archived && <Badge>Archivé</Badge>}<span className="text-xs text-slate-500">{cp.closed}/{cp.total} · {cp.pct} %</span></div>
                    <div className="mt-1.5"><ProgressBar pct={cp.pct} /></div>
                  </a></li>
                )
              })}
            </ul>
          )}
        </Section>
      )}

      {famTasks.length > 0 && <GlobalChronos tasks={famTasks.filter((t) => t.status !== 'annulee')} events={events.data ?? {}} />}

      <Section title="Tâches" action={<Segmented value={filter} onChange={setFilter} options={[{ value: 'ouvertes', label: 'Ouvertes' }, { value: 'toutes', label: 'Toutes' }]} />}>
        {shown.length === 0 ? <Empty title={famTasks.length ? 'Aucune tâche ouverte' : 'Aucune tâche'} hint="Créez une tâche ou ajoutez des tâches existantes." /> : (
          <div className="space-y-2">
            {shown.map((t) => <TaskCard key={t.id} t={t} refs={r} events={events.data?.[t.id]} />)}
          </div>
        )}
      </Section>

      <QuickCreate open={sheet === 'tache'} onClose={() => setSheet(null)} refs={r} defaultProjectId={p.id} onCreated={() => { tasks.reload(); events.reload() }} />
      <Sheet open={sheet === 'modifier'} onClose={() => setSheet(null)} title={`Modifier ${p.kind === 'campagne' ? 'la campagne' : 'le projet'}`}>
        {sheet === 'modifier' && <ProjectEditForm refs={r} kind={p.kind} project={p} onDone={done} />}
      </Sheet>
      <Sheet open={sheet === 'sous-projet'} onClose={() => setSheet(null)} title="Nouveau projet dans la campagne">
        {sheet === 'sous-projet' && <ProjectEditForm refs={r} kind="projet" parentId={p.id} onDone={(nid) => { done(); go(`/projets/${nid}`) }} />}
      </Sheet>
      <Sheet open={sheet === 'ajouter'} onClose={() => setSheet(null)} title="Ajouter des tâches existantes">
        {sheet === 'ajouter' && <AddTasks refs={r} tasks={all} family={fam} target={p} onDone={done} />}
      </Sheet>
      <Sheet open={sheet === 'devis' || sheet === 'facture'} onClose={() => setSheet(null)} title={sheet === 'devis' ? 'Nouveau devis' : 'Nouvelle facture'}>
        {(sheet === 'devis' || sheet === 'facture') && <DocForm key={sheet} kind={sheet} refs={r} tasks={all} initialProjectId={p.id} onDone={done} />}
      </Sheet>
    </div>
  )
}

function Mini({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return <div className="rounded-xl bg-white/70 p-2.5 ring-1 ring-slate-200"><div className="text-xs text-slate-500">{label}</div><div className={cx('font-semibold', tone)}>{value}</div></div>
}

function ProjectEditForm({ refs, kind: initialKind, project, parentId, onDone }: { refs: Refs; kind: Project['kind']; project?: Project; parentId?: string; onDone: (id: string) => void }) {
  const parentInit = project?.parent_id ?? parentId ?? ''
  const [f, setF] = useState({
    kind: project?.kind ?? initialKind,
    client_id: project?.client_id ?? refs.projects.find((x) => x.id === parentInit)?.client_id ?? '',
    parent_id: parentInit, name: project?.name ?? '', reference: project?.reference ?? '',
    start_on: project?.start_on ?? '', end_on: project?.end_on ?? '', description: project?.description ?? '',
  })
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (e: any) => setF({ ...f, [k]: e.target.value })
  const campaigns = refs.projects.filter((x) => x.kind === 'campagne' && x.client_id === f.client_id && x.id !== project?.id && (!x.archived || x.id === f.parent_id))
  return (
    <div className="space-y-3">
      <Segmented value={f.kind} onChange={(k) => setF({ ...f, kind: k, parent_id: k === 'campagne' ? '' : f.parent_id })}
        options={[{ value: 'projet', label: 'Projet' }, { value: 'campagne', label: 'Campagne' }]} />
      <Field label="Client *"><select className="input" required value={f.client_id} onChange={(e) => setF({ ...f, client_id: e.target.value, parent_id: '' })}>
        <option value="" disabled>Choisir le client</option>
        {refs.clients.map((c) => <option key={c.id} value={c.id}>{c.name}{c.is_internal ? ' (interne)' : ''}</option>)}</select></Field>
      {f.kind === 'projet' && (
        <Field label="Campagne (facultatif)"><select className="input" value={f.parent_id} onChange={set('parent_id')}>
          <option value="">— Aucune —</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      )}
      <DictateInput label="Nom *" value={f.name} onChange={(v) => setF({ ...f, name: v })} placeholder={f.kind === 'campagne' ? 'Ex. Campagne fêtes de fin d’année' : 'Ex. Spot TV 30 s'} />
      <Field label="Référence (devis, bon de commande…)"><input className="input" value={f.reference} onChange={set('reference')} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Début"><input type="date" className="input" value={f.start_on} onChange={set('start_on')} /></Field>
        <Field label="Fin"><input type="date" className="input" value={f.end_on} onChange={set('end_on')} /></Field>
      </div>
      <DescriptionField value={f.description} onChange={(v) => setF({ ...f, description: v })} placeholder={f.kind === 'campagne' ? 'Objectif de la campagne, cible, supports prévus…' : 'Ce qu’il faut livrer, pour qui, les contraintes…'} />
      {err && <ErrorBox error={err} />}
      <Button kind="primary" className="w-full" disabled={busy || !f.name.trim() || !f.client_id} onClick={async () => {
        setBusy(true); setErr(null)
        try {
          if (f.start_on && f.end_on && f.end_on < f.start_on) throw new Error('La date de fin doit suivre la date de début.')
          const row = {
            kind: f.kind, client_id: f.client_id, parent_id: f.kind === 'projet' ? f.parent_id || null : null, name: f.name.trim(),
            reference: f.reference.trim() || null, start_on: f.start_on || null, end_on: f.end_on || null, description: f.description.trim() || null,
          }
          const res = project
            ? await q(supabase.from('projects').update(row).eq('id', project.id).select().single()) as Project
            : await q(supabase.from('projects').insert(row).select().single()) as Project
          onDone(res.id)
        } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
      }}>{project ? 'Enregistrer' : 'Créer'}</Button>
    </div>
  )
}

/** Rattacher des tâches existantes au projet ou à la campagne. */
function AddTasks({ refs, tasks, family, target, onDone }: { refs: Refs; tasks: Task[]; family: string[]; target: Project; onDone: () => void }) {
  const [search, setSearch] = useState('')
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null)
  const list = useMemo(() => tasks
    .filter((t) => !(t.project_id && family.includes(t.project_id)) && t.status !== 'annulee' && (search === '' || taskMatches(t, search)))
    .sort((a, b) => Number(!!a.project_id) - Number(!!b.project_id)), [tasks, family, search])
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  return (
    <div className="space-y-3">
      <input className="input" placeholder="Rechercher une tâche…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Rechercher" />
      {list.length === 0 ? <p className="text-sm text-slate-500">Aucune autre tâche disponible.</p> : (
        <ul className="max-h-[50vh] space-y-1 overflow-y-auto">
          {list.map((t) => (
            <li key={t.id}><label className={cx('flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm', sel.has(t.id) && 'bg-brand-50')}>
              <input type="checkbox" checked={sel.has(t.id)} onChange={() => toggle(t.id)} />
              <span className="min-w-0 flex-1"><span className="block truncate font-medium">{t.title}</span>
                <span className="block truncate text-xs text-slate-500">{taskOrigin(refs, t)}</span></span>
            </label></li>
          ))}
        </ul>
      )}
      <p className="text-xs text-slate-500">Une tâche déjà rattachée ailleurs changera de projet (sa prestation et son livrable éventuels sont retirés).</p>
      {err && <ErrorBox error={err} />}
      <Button kind="primary" className="w-full" disabled={busy || sel.size === 0} onClick={async () => {
        setBusy(true); setErr(null)
        try {
          await q(supabase.from('tasks').update({ project_id: target.id, service_line_id: null, deliverable_id: null }).in('id', [...sel]).select('id'))
          onDone()
        } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
      }}>Ajouter {sel.size || ''} tâche{sel.size > 1 ? 's' : ''} à {target.kind === 'campagne' ? 'la campagne' : 'le projet'}</Button>
    </div>
  )
}
