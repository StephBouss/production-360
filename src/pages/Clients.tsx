import { useMemo, useState } from 'react'
import { Building2, ChevronRight, Plus } from 'lucide-react'
import { supabase, q } from '../lib/supabase'
import { useSession, nameOf } from '../lib/session'
import { useAsync } from '../lib/useAsync'
import { fetchRefs, fetchTasks, removeRow, type Refs } from '../lib/api'
import { go } from '../lib/router'
import Providers from '../components/Providers'
import { DescriptionField, DictateInput } from '../components/Dictation'
import { formatXAF, formatRatio, splitContribution, checkDeliverableAllocation, clientKpis, type ClientKpiInput } from '../lib/metrics'
import type { Client, Deliverable, ServiceLine } from '../lib/types'
import { ClientSheet, ClientsKpiDetail, type ClientKpiKey } from '../components/ClientSheets'
import { Badge, Button, Card, Empty, ErrorBox, Field, Loading, PageHeader, Section, Segmented, Sheet, Stat, cx, fmtDate } from '../components/ui'
import { ClientSelect } from '../components/ClientSelect'

/** Saisie d'un montant FCFA : entier uniquement (espaces tolérés). */
export function parseXaf(s: string): number | null {
  const t = s.replace(/[\s  ]/g, '')
  if (t === '') return null
  if (!/^\d+$/.test(t)) throw new Error('Montant invalide : saisissez un nombre entier de FCFA, sans décimales.')
  const n = Number(t)
  if (!Number.isSafeInteger(n)) throw new Error('Montant trop grand.')
  return n
}

const LINE_STATUS = { devis: 'Devis', acceptee: 'Acceptée', annulee: 'Annulée' } as const
const DELIV_STATUS = { en_cours: 'En cours', valide: 'Validé', livre: 'Livré' } as const

interface Fin { amounts: Record<string, { amount_ht: number; costs_complete: boolean }>; values: Record<string, number> }
interface Split { id: string; deliverable_id: string; profile_id: string; share_bp: number; validated_at: string | null; validated_by: string | null }

export default function Clients({ tab = 'clients' }: { tab?: 'clients' | 'prestataires' }) {
  const { isManager, financeRead } = useSession()
  const canProviders = isManager || financeRead
  return (
    <div className="space-y-4">
      {canProviders && <Segmented value={tab} onChange={(v) => go(v === 'clients' ? '/clients' : '/clients/prestataires')}
        options={[{ value: 'clients', label: 'Clients & prestations' }, { value: 'prestataires', label: 'Prestataires' }]} />}
      {tab === 'prestataires' && canProviders ? <Providers /> : <ClientsTab />}
    </div>
  )
}

function ClientsTab() {
  const { isManager, financeRead, financeWrite, profiles } = useSession()
  const canEdit = isManager || financeWrite
  const refs = useAsync(fetchRefs, [])
  const fin = useAsync<Fin>(async () => {
    if (!financeRead) return { amounts: {}, values: {} }
    const [a, v] = await Promise.all([
      q(supabase.from('service_line_amounts').select('*')) as Promise<any[]>,
      q(supabase.from('deliverable_values').select('*')) as Promise<any[]>,
    ])
    return { amounts: Object.fromEntries(a.map((x) => [x.service_line_id, x])), values: Object.fromEntries(v.map((x) => [x.deliverable_id, Number(x.value_ht)])) }
  }, [financeRead])
  const splits = useAsync(async () => (await q(supabase.from('contribution_splits').select('*'))) as Split[], [])
  const tasks = useAsync(fetchTasks, [])
  const invoices = useAsync(async () => financeRead ? (await q(supabase.from('invoices').select('project_id, amount_ht, is_credit_note'))) as any[] : null, [financeRead])

  const [projectId, setProjectId] = useState<string | null>(null)
  const [sheet, setSheet] = useState<null | 'client' | 'project' | 'line' | { deliverableLine: ServiceLine } | { deliverable: Deliverable } | { line: ServiceLine }>(null)
  const reloadAll = () => { refs.reload(); fin.reload(); splits.reload() }
  const [delErr, setDelErr] = useState<string | null>(null)
  const [clientSel, setClientSel] = useState<Client | null>(null)
  const [kpiSel, setKpiSel] = useState<ClientKpiKey | null>(null)
  const openProject = (id: string) => { setClientSel(null); setKpiSel(null); setProjectId(id) }
  async function removeClient(id: string, name: string) {
    setDelErr(null)
    const nProj = refs.data!.projects.filter((p) => p.client_id === id).length
    const nTask = (tasks.data ?? []).filter((t) => t.client_id === id).length
    if (nProj || nTask) {
      setDelErr(`Impossible de supprimer « ${name} » : il a encore ${[nProj && `${nProj} projet(s)`, nTask && `${nTask} tâche(s)`].filter(Boolean).join(' et ')}. Supprimez-les ou rattachez-les à un autre client d’abord.`)
      return
    }
    if (!confirm(`Supprimer définitivement le client « ${name} » ?`)) return
    try {
      const gone = await q(supabase.from('clients').delete().eq('id', id).select('id')) as any[]
      if (!gone.length) throw new Error('Suppression refusée : droits insuffisants.')
      reloadAll(); tasks.reload()
    } catch (e: any) {
      setDelErr(/foreign key|23503/i.test(e.message) ? `Impossible de supprimer « ${name} » : des projets ou des tâches y sont encore rattachés.` : e.message)
    }
  }

  if (refs.loading) return <Loading />
  if (refs.error) return <ErrorBox error={refs.error} onRetry={refs.reload} />
  const r = refs.data!
  const project = r.projects.find((p) => p.id === projectId) ?? null
  const now = new Date()
  const kin: ClientKpiInput = {
    clients: r.clients, projects: r.projects, lines: r.lines, deliverables: r.deliverables, tasks: tasks.data ?? [],
    amounts: financeRead && fin.data ? Object.fromEntries(Object.entries(fin.data.amounts).map(([k, v]) => [k, Number(v.amount_ht)])) : undefined,
    invoices: invoices.data ?? undefined,
  }
  const k = clientKpis(kin, now)

  return (
    <div className="space-y-4">
      <PageHeader title="Clients & prestations" subtitle="Client → Projet → Prestations → Livrables"
        actions={canEdit && <div className="flex gap-2">
          <Button onClick={() => setSheet('client')}><Plus className="size-4" /> Client</Button>
          <Button kind="primary" onClick={() => setSheet('project')} disabled={r.clients.length === 0}><Plus className="size-4" /> Projet</Button>
        </div>} />

      <div className="stat-grid lg:grid-cols-4">
        <Stat onClick={() => setKpiSel('clients')} label="Clients actifs" value={`${k.clientsActifs} / ${k.clients}`} hint={`${k.projetsActifs} projet(s) en cours`} />
        <Stat onClick={() => setKpiSel('prestations')} label="Prestations" value={k.prestations} hint={`${k.acceptees} acceptée(s) · ${k.enDevis} en devis · ${k.annulees} annulée(s)`} tone="sky" />
        <Stat onClick={() => setKpiSel('acceptation')} label="Taux d'acceptation" value={formatRatio(k.tauxAcceptation)} hint="acceptées / (acceptées + annulées)" tone="mint" />
        <Stat onClick={() => setKpiSel('livrables')} label="Livrables livrés" value={formatRatio(k.tauxLivraison)} hint={`${k.livres} / ${k.livrables} livrable(s)`} tone="mint" />
        <Stat onClick={() => setKpiSel('taches')} label="Tâches clients ouvertes" value={k.tachesOuvertes} hint="hors clients internes" />
        <Stat onClick={() => setKpiSel('retard')} label="Tâches en retard" value={k.tachesEnRetard} tone="rose" hint="échéance dépassée" />
        {financeRead && <>
          <Stat onClick={() => setKpiSel('commande')} label="Commandé HT" value={formatXAF(k.commandeHt)} hint={`${formatXAF(k.enDevisHt)} encore en devis`} />
          <Stat onClick={() => setKpiSel('facturer')} label="Reste à facturer HT" value={formatXAF(k.resteAFacturerHt)} hint={`facturé : ${formatXAF(k.factureHt)}`} tone={k.resteAFacturerHt ? 'rose' : 'mint'} />
        </>}
      </div>

      {delErr && <ErrorBox error={delErr} />}
      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <div className={cx('space-y-2', project && 'hidden lg:block')}>
          {r.clients.length === 0 ? <Empty title="Aucun client" hint="Créez un premier client pour rattacher des projets." /> :
            r.clients.map((c) => (
              <Card key={c.id} className="!p-3">
                <button type="button" onClick={() => setClientSel(c)} title="Ouvrir la fiche client"
                  className="group -m-1 mb-0 flex w-[calc(100%+0.5rem)] items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-slate-50">
                  <Building2 className="size-4 text-brand-500" />
                  <span className="min-w-0 truncate font-semibold group-hover:text-brand-600">{c.name}</span>
                  {c.is_internal && <Badge>Interne</Badge>}
                  {(c.contact || c.city) && <span className="hidden min-w-0 truncate text-xs text-slate-400 sm:inline">{[c.contact, c.city].filter(Boolean).join(" · ")}</span>}
                  <span className="ml-auto flex shrink-0 items-center gap-0.5 text-xs text-slate-400 group-hover:text-brand-600">Fiche <ChevronRight className="size-3.5" /></span>
                </button>
                <ClientMini k={clientKpis(kin, now, c.id)} financeRead={financeRead} />
                {r.projects.filter((p) => p.client_id === c.id).map((p) => (
                  <button key={p.id} onClick={() => setProjectId(p.id)}
                    className={cx('tap flex w-full items-center justify-between rounded-xl px-2 text-left text-sm', p.id === projectId ? 'bg-brand-50 text-brand-700' : 'hover:bg-slate-50')}>
                    <span>{p.name}{p.reference && <span className="ml-1 text-slate-400">· {p.reference}</span>}</span>
                    <ChevronRight className="size-4" />
                  </button>
                ))}
              </Card>
            ))}
        </div>

        <div className="space-y-3">
          {!project ? <Card className="hidden lg:block"><Empty title="Sélectionnez un projet" /></Card> : (
            <ProjectPanel r={r} projectId={project.id} fin={fin.data} splits={splits.data ?? []} canEdit={canEdit}
              financeRead={financeRead} financeWrite={financeWrite} isManager={isManager} profiles={profiles}
              onBack={() => setProjectId(null)} onSheet={setSheet} />
          )}
        </div>
      </div>

      <ClientSheet client={clientSel} r={r} tasks={tasks.data ?? []} canEdit={canEdit} onClose={() => setClientSel(null)}
        onSaved={() => { refs.reload() }} onProject={openProject}
        onDelete={(c) => { setClientSel(null); removeClient(c.id, c.name) }} />
      <ClientsKpiDetail kpi={kpiSel} onClose={() => setKpiSel(null)} r={r} tasks={tasks.data ?? []}
        amounts={kin.amounts} invoices={kin.invoices} onProject={openProject}
        onClient={(c) => { setKpiSel(null); setClientSel(c) }} />
      <Sheet open={sheet === 'client'} onClose={() => setSheet(null)} title="Nouveau client">
        <ClientForm onDone={() => { setSheet(null); reloadAll() }} />
      </Sheet>
      <Sheet open={sheet === 'project'} onClose={() => setSheet(null)} title="Nouveau projet">
        <ProjectForm r={r} onDone={(id) => { setSheet(null); reloadAll(); setProjectId(id) }} />
      </Sheet>
      <Sheet open={sheet === 'line'} onClose={() => setSheet(null)} title="Nouvelle prestation">
        {project && <LineForm r={r} projectId={project.id} financeWrite={financeWrite} onDone={() => { setSheet(null); reloadAll() }} />}
      </Sheet>
      {sheet && typeof sheet === 'object' && 'line' in sheet && (
        <Sheet open onClose={() => setSheet(null)} title={`Prestation · ${sheet.line.label}`}>
          <LineEdit line={sheet.line} fin={fin.data} financeWrite={financeWrite} canEdit={canEdit} profiles={profiles}
            onDone={() => { setSheet(null); reloadAll() }} />
        </Sheet>
      )}
      {sheet && typeof sheet === 'object' && 'deliverableLine' in sheet && (
        <Sheet open onClose={() => setSheet(null)} title="Nouveau livrable">
          <DeliverableForm line={sheet.deliverableLine} fin={fin.data} r={r} financeWrite={financeWrite} onDone={() => { setSheet(null); reloadAll() }} />
        </Sheet>
      )}
      {sheet && typeof sheet === 'object' && 'deliverable' in sheet && (
        <Sheet open onClose={() => setSheet(null)} title={sheet.deliverable.title}>
          <DeliverablePanel d={sheet.deliverable} r={r} fin={fin.data} splits={(splits.data ?? []).filter((s) => s.deliverable_id === sheet.deliverable.id)}
            isManager={isManager} financeRead={financeRead} financeWrite={financeWrite} profiles={profiles} onChange={reloadAll}
            onClose={() => setSheet(null)} />
        </Sheet>
      )}
    </div>
  )
}

function ProjectPanel({ r, projectId, fin, splits, canEdit, financeRead, isManager, profiles, onBack, onSheet }: any) {
  const project = r.projects.find((p: any) => p.id === projectId)
  const client = r.clients.find((c: any) => c.id === project.client_id)
  const lines: ServiceLine[] = r.lines.filter((l: ServiceLine) => l.project_id === projectId)
  return (
    <>
      <button className="tap -ml-2 rounded-xl px-2 text-sm text-slate-600 lg:hidden" onClick={onBack}>← Clients</button>
      <Section title={`${client?.name} · ${project.name}`} action={canEdit && <Button kind="primary" onClick={() => onSheet('line')}><Plus className="size-4" /> Prestation</Button>}>
        {lines.length === 0 ? <Empty title="Aucune prestation" hint="Ajoutez une prestation (type, libellé, montant HT)." /> : (
          <div className="space-y-3">
            {lines.map((l) => {
              const type = r.types.find((t: any) => t.id === l.service_type_id)
              const amount = fin?.amounts[l.id]
              const dels: Deliverable[] = r.deliverables.filter((d: Deliverable) => d.service_line_id === l.id)
              const alloc = amount ? checkDeliverableAllocation(Number(amount.amount_ht), dels.map((d) => fin.values[d.id] ?? 0)) : null
              return (
                <div key={l.id} className="rounded-2xl border border-slate-200 bg-white/70 p-3">
                  <button className="flex w-full flex-wrap items-center gap-2 text-left" onClick={() => onSheet({ line: l })}>
                    <span className="font-medium">{l.label}</span>
                    <Badge tone="indigo">{type?.name ?? '—'}</Badge>
                    <Badge tone={l.status === 'acceptee' ? 'mint' : l.status === 'annulee' ? 'slate' : 'amber'}>{LINE_STATUS[l.status]}</Badge>
                    {!l.billable && <Badge>Non facturable</Badge>}
                    {financeRead && <span className="ml-auto text-sm font-semibold">{amount ? formatXAF(Number(amount.amount_ht)) + ' HT' : 'Montant non saisi'}</span>}
                  </button>
                  {financeRead && alloc && (
                    <p className="mt-1 text-xs text-slate-500">Réparti sur livrables : {formatXAF(alloc.allocated)} · reste {formatXAF(alloc.remaining)}
                      {amount && !amount.costs_complete && <Badge tone="amber" className="ml-2">Coûts incomplets</Badge>}</p>
                  )}
                  <ul className="mt-2 space-y-1">
                    {dels.map((d) => {
                      const sp = splits.filter((s: Split) => s.deliverable_id === d.id)
                      const total = sp.reduce((a: number, s: Split) => a + s.share_bp, 0)
                      return (
                        <li key={d.id}>
                          <button onClick={() => onSheet({ deliverable: d })} className="tap flex w-full flex-wrap items-center gap-2 rounded-xl px-2 text-left text-sm hover:bg-slate-50">
                            <span>{d.title}</span>
                            <Badge tone={d.status === 'livre' ? 'mint' : d.status === 'valide' ? 'sky' : 'slate'}>{DELIV_STATUS[d.status]}</Badge>
                            <span className="text-xs text-slate-500">{sp.map((s: Split) => `${nameOf(profiles, s.profile_id)} ${s.share_bp / 100} %`).join(' · ') || 'Répartition non définie'}</span>
                            {total > 0 && total < 10000 && <Badge tone="amber">{(10000 - total) / 100} % non attribué</Badge>}
                            {sp.some((s: Split) => !s.validated_at) && <Badge tone="amber">À valider</Badge>}
                            {financeRead && fin?.values[d.id] !== undefined && <span className="ml-auto text-xs font-semibold">{formatXAF(fin.values[d.id])}</span>}
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                  {isManager && <Button kind="ghost" className="mt-1" onClick={() => onSheet({ deliverableLine: l })}><Plus className="size-4" /> Livrable</Button>}
                </div>
              )
            })}
          </div>
        )}
      </Section>
    </>
  )
}

function useSubmit(onDone: (x?: any) => void) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const run = async (fn: () => Promise<any>) => {
    setBusy(true); setErr(null)
    try { const x = await fn(); onDone(x) } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }
  return { busy, err, run }
}

function ClientForm({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState(''); const [contact, setContact] = useState(''); const [internal, setInternal] = useState(false)
  const s = useSubmit(onDone)
  return (
    <div className="space-y-3">
      <Field label="Nom"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Contact"><input className="input" value={contact} onChange={(e) => setContact(e.target.value)} /></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Client interne (agence)</label>
      {s.err && <ErrorBox error={s.err} />}
      <Button kind="primary" className="w-full" disabled={s.busy || !name.trim()}
        onClick={() => s.run(() => q(supabase.from('clients').insert({ name: name.trim(), contact: contact || null, is_internal: internal })))}>Créer</Button>
    </div>
  )
}

function ProjectForm({ r, onDone }: { r: Refs; onDone: (id: string) => void }) {
  const [client, setClient] = useState(''); const [name, setName] = useState(''); const [ref, setRef] = useState(''); const [desc, setDesc] = useState('')
  const s = useSubmit((x) => onDone(x?.id))
  return (
    <div className="space-y-3">
      <Field label="Client *"><ClientSelect clients={r.clients} required value={client} onChange={setClient} /></Field>
      <DictateInput label="Nom du projet *" value={name} onChange={setName} />
      <Field label="Référence (devis, bon de commande…)"><input className="input" value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
      <DescriptionField value={desc} onChange={setDesc} placeholder="Ce qu’il faut livrer, pour qui, les contraintes…" />
      {s.err && <ErrorBox error={s.err} />}
      <Button kind="primary" className="w-full" disabled={s.busy || !name.trim() || !client}
        onClick={() => s.run(() => q(supabase.from('projects').insert({ client_id: client, name: name.trim(), reference: ref || null, description: desc.trim() || null }).select().single()))}>Créer</Button>
    </div>
  )
}

function LineForm({ r, projectId, financeWrite, onDone }: { r: Refs; projectId: string; financeWrite: boolean; onDone: () => void }) {
  const types = r.types.filter((t) => t.active)
  const [type, setType] = useState(types[0]?.id ?? ''); const [label, setLabel] = useState('')
  const [status, setStatus] = useState<'devis' | 'acceptee'>('devis'); const [amount, setAmount] = useState(''); const [billable, setBillable] = useState(true)
  const s = useSubmit(onDone)
  return (
    <div className="space-y-3">
      <Field label="Type de prestation"><select className="input" value={type} onChange={(e) => setType(e.target.value)}>
        {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
      <Field label="Libellé"><input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Ex. Spot radio 30 s" /></Field>
      <Field label="Statut"><select className="input" value={status} onChange={(e) => setStatus(e.target.value as any)}>
        <option value="devis">Devis</option><option value="acceptee">Acceptée (commande)</option></select></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={billable} onChange={(e) => setBillable(e.target.checked)} /> Facturable</label>
      {financeWrite && <Field label="Montant HT (FCFA, entier)"><input className="input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>}
      {s.err && <ErrorBox error={s.err} />}
      <Button kind="primary" className="w-full" disabled={s.busy || !label.trim() || !type} onClick={() => s.run(async () => {
        const amt = financeWrite ? parseXaf(amount) : null
        const line = (await q(supabase.from('service_lines').insert({ project_id: projectId, service_type_id: type, label: label.trim(), status, billable }).select().single())) as ServiceLine
        if (amt !== null) await q(supabase.from('service_line_amounts').insert({ service_line_id: line.id, amount_ht: amt }))
      })}>Créer</Button>
    </div>
  )
}

function LineEdit({ line, fin, financeWrite, canEdit, profiles, onDone }: any) {
  const cur = fin?.amounts[line.id]
  const [status, setStatus] = useState(line.status)
  const [owner, setOwner] = useState(line.sales_owner_id ?? '')
  const [amount, setAmount] = useState(cur ? String(cur.amount_ht) : '')
  const [complete, setComplete] = useState(!!cur?.costs_complete)
  const s = useSubmit(onDone)
  if (!canEdit) return <p className="text-sm text-slate-600">Accepté le {fmtDate(line.accepted_at)}. Lecture seule.</p>
  return (
    <div className="space-y-3">
      <Field label="Statut"><select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
        {Object.entries(LINE_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      <Field label="Apport commercial (distinct de la production)"><select className="input" value={owner} onChange={(e) => setOwner(e.target.value)}>
        <option value="">—</option>{profiles.map((p: any) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></Field>
      {financeWrite && <>
        <Field label="Montant HT (FCFA)" hint="Ne peut pas être inférieur à la somme déjà répartie sur les livrables.">
          <input className="input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={complete} onChange={(e) => setComplete(e.target.checked)} /> Tous les coûts directs sont saisis</label>
      </>}
      {s.err && <ErrorBox error={s.err} />}
      <Button kind="primary" className="w-full" disabled={s.busy} onClick={() => s.run(async () => {
        await q(supabase.from('service_lines').update({ status, sales_owner_id: owner || null }).eq('id', line.id))
        if (financeWrite) {
          const amt = parseXaf(amount)
          if (amt !== null) await q(supabase.from('service_line_amounts').upsert({ service_line_id: line.id, amount_ht: amt, costs_complete: complete }))
        }
      })}>Enregistrer</Button>
      {canEdit && <DeleteAction label="Supprimer la prestation" what={`la prestation « ${line.label} » et ses livrables`}
        run={(what) => removeRow('service_lines', line.id, what, { linked: 'des tâches, des coûts directs ou des factures y sont rattachés' })} onDone={onDone} />}
    </div>
  )
}

/** Bouton de suppression en bas d'une fiche, avec son propre message d'erreur. */
function DeleteAction({ label, what, run, onDone }: { label: string; what: string; run: (what: string) => Promise<boolean>; onDone: () => void }) {
  const [err, setErr] = useState<string | null>(null)
  return (
    <div className="space-y-2 border-t border-slate-100 pt-3">
      {err && <ErrorBox error={err} />}
      <Button kind="danger" className="w-full" onClick={async () => {
        setErr(null)
        try { if (await run(what)) onDone() } catch (e: any) { setErr(e.message) }
      }}>{label}</Button>
    </div>
  )
}

function DeliverableForm({ line, fin, r, financeWrite, onDone }: any) {
  const [title, setTitle] = useState(''); const [value, setValue] = useState('')
  const amount = fin?.amounts[line.id]?.amount_ht
  const others = r.deliverables.filter((d: Deliverable) => d.service_line_id === line.id).map((d: Deliverable) => fin?.values[d.id] ?? 0)
  const s = useSubmit(onDone)
  return (
    <div className="space-y-3">
      <Field label="Titre du livrable"><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
      {financeWrite && <Field label="Valeur HT (FCFA)" hint={amount !== undefined ? `Reste disponible sur la prestation : ${formatXAF(checkDeliverableAllocation(Number(amount), others).remaining)}` : 'Saisissez d\'abord le montant de la prestation.'}>
        <input className="input" inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} /></Field>}
      {s.err && <ErrorBox error={s.err} />}
      <Button kind="primary" className="w-full" disabled={s.busy || !title.trim()} onClick={() => s.run(async () => {
        const v = financeWrite ? parseXaf(value) : null
        if (v !== null && amount !== undefined && !checkDeliverableAllocation(Number(amount), [...others, v]).ok)
          throw new Error('La somme des livrables dépasserait le montant de la prestation.')
        const d = (await q(supabase.from('deliverables').insert({ service_line_id: line.id, title: title.trim() }).select().single())) as Deliverable
        if (v !== null) await q(supabase.from('deliverable_values').insert({ deliverable_id: d.id, value_ht: v }))
      })}>Créer</Button>
    </div>
  )
}

function DeliverablePanel({ d, fin, splits, isManager, financeRead, financeWrite, profiles, onChange, onClose }: any) {
  const value: number | undefined = fin?.values[d.id]
  const [who, setWho] = useState(''); const [pct, setPct] = useState('')
  const [proof, setProof] = useState(d.delivery_proof ?? '')
  const [val, setVal] = useState(value !== undefined ? String(value) : '')
  const s = useSubmit(onChange)
  const total = splits.reduce((a: number, x: Split) => a + x.share_bp, 0)
  const calc = useMemo(() => {
    if (value === undefined || splits.length === 0) return null
    try { return splitContribution(value, splits.map((x: Split) => ({ profileId: x.profile_id, shareBp: x.share_bp }))) } catch { return null }
  }, [value, splits])

  const addSplit = () => s.run(async () => {
    const bp = Math.round(Number(pct.replace(',', '.')) * 100)
    if (!who || !Number.isInteger(bp) || bp <= 0) throw new Error('Choisissez une personne et une part en %.')
    if (total + bp > 10000) throw new Error(`La répartition dépasserait 100 % (${total / 100} % déjà attribués).`)
    await q(supabase.from('contribution_splits').insert({ deliverable_id: d.id, profile_id: who, share_bp: bp }))
    setWho(''); setPct('')
  })

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 text-sm">
        <Badge tone={d.status === 'livre' ? 'mint' : d.status === 'valide' ? 'sky' : 'slate'}>{DELIV_STATUS[d.status as keyof typeof DELIV_STATUS]}</Badge>
        {d.validated_at && <span className="text-slate-500">validé le {fmtDate(d.validated_at)}</span>}
        {d.delivered_at && <span className="text-slate-500">livré le {fmtDate(d.delivered_at)}</span>}
        {financeRead && <span className="ml-auto font-semibold">{value !== undefined ? formatXAF(value) + ' HT' : 'Valeur non saisie'}</span>}
      </div>

      {financeWrite && (
        <div className="flex items-end gap-2">
          <Field label="Valeur HT (FCFA)"><input className="input" inputMode="numeric" value={val} onChange={(e) => setVal(e.target.value)} /></Field>
          <Button disabled={s.busy} onClick={() => s.run(async () => {
            const v = parseXaf(val); if (v === null) throw new Error('Saisissez une valeur.')
            await q(supabase.from('deliverable_values').upsert({ deliverable_id: d.id, value_ht: v }))
          })}>Enregistrer</Button>
        </div>
      )}

      <div>
        <h3 className="mb-2 text-sm font-semibold">Répartition des contributions</h3>
        {splits.length === 0 ? <p className="text-sm text-slate-500">Aucune répartition.</p> : (
          <ul className="space-y-1 text-sm">
            {splits.map((x: Split) => (
              <li key={x.id} className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{nameOf(profiles, x.profile_id)}</span>
                <span>{x.share_bp / 100} %</span>
                {financeRead && calc && <span className="text-slate-500">{formatXAF(calc.parts.find((p) => p.profileId === x.profile_id)?.amount ?? 0)}</span>}
                {x.validated_at ? <Badge tone="mint">Validée</Badge> : <Badge tone="amber">À valider</Badge>}
                {isManager && !x.validated_at && <Button kind="ghost" className="!min-h-8" onClick={() => s.run(() => q(supabase.from('contribution_splits').update({ validated_at: new Date().toISOString() }).eq('id', x.id)))}>Valider</Button>}
                {isManager && <Button kind="ghost" className="!min-h-8 text-rose-600" onClick={() => s.run(() => q(supabase.from('contribution_splits').delete().eq('id', x.id)))}>Retirer</Button>}
              </li>
            ))}
            <li className="text-slate-500">
              Non attribué : {(10000 - total) / 100} %{financeRead && calc && ` · ${formatXAF(calc.unattributed)}`}
            </li>
          </ul>
        )}
        {isManager && (
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <select className="input !w-auto flex-1" value={who} onChange={(e) => setWho(e.target.value)} aria-label="Personne">
              <option value="">Personne…</option>
              {profiles.filter((p: any) => p.active && !splits.some((x: Split) => x.profile_id === p.id)).map((p: any) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
            </select>
            <input className="input !w-24" inputMode="decimal" placeholder="%" value={pct} onChange={(e) => setPct(e.target.value)} aria-label="Part en %" />
            <Button onClick={addSplit} disabled={s.busy}>Ajouter</Button>
          </div>
        )}
        <p className="mt-1 text-xs text-slate-500">Total ≤ 100 %. Toute modification doit être revalidée ; l'historique est conservé.</p>
      </div>

      {isManager && d.status !== 'livre' && (
        <div className="space-y-2 border-t border-slate-100 pt-3">
          {d.status === 'en_cours' && <Button className="w-full" disabled={s.busy} onClick={() => s.run(() => q(supabase.from('deliverables').update({ status: 'valide' }).eq('id', d.id)))}>Valider le livrable</Button>}
          <Field label="Preuve de livraison (lien, référence d'envoi…)" hint={d.validated_at ? 'Le livrable est validé : la preuve est facultative.' : 'Obligatoire si le livrable n\'est pas validé.'}>
            <input className="input" value={proof} onChange={(e) => setProof(e.target.value)} />
          </Field>
          <Button kind="primary" className="w-full" disabled={s.busy || (!d.validated_at && !proof.trim())}
            onClick={() => s.run(async () => { await q(supabase.from('deliverables').update({ status: 'livre', delivery_proof: proof || null }).eq('id', d.id)); onClose() })}>
            Marquer comme livré
          </Button>
        </div>
      )}
      {s.err && <ErrorBox error={s.err} />}
      {isManager && <DeleteAction label="Supprimer le livrable" what={`le livrable « ${d.title} »`}
        run={(what) => removeRow('deliverables', d.id, what, { linked: 'des tâches ou des coûts y sont rattachés' })} onDone={() => { onChange(); onClose() }} />}
    </div>
  )
}

function ClientMini({ k, financeRead }: { k: ReturnType<typeof clientKpis>; financeRead: boolean }) {
  if (k.prestations === 0 && k.tachesOuvertes === 0) return null
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-0.5 px-1 pb-1 text-xs text-slate-500">
      {k.prestations > 0 && <span>{k.acceptees}/{k.prestations} prestation{k.prestations > 1 ? 's' : ''} acceptée{k.acceptees > 1 ? 's' : ''}</span>}
      {k.livrables > 0 && <span>{k.livres}/{k.livrables} livré{k.livres > 1 ? 's' : ''}</span>}
      {k.tachesOuvertes > 0 && <span>{k.tachesOuvertes} tâche{k.tachesOuvertes > 1 ? 's' : ''} ouverte{k.tachesOuvertes > 1 ? 's' : ''}</span>}
      {k.tachesEnRetard > 0 && <span className="font-medium text-rose-600">{k.tachesEnRetard} en retard</span>}
      {financeRead && k.resteAFacturerHt ? <span className="text-amber-700">{formatXAF(k.resteAFacturerHt)} à facturer</span> : null}
    </div>
  )
}
