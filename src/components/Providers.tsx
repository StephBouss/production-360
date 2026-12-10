import { useMemo, useState } from 'react'
import { Mail, MapPin, Phone, Plus, Search, Star } from 'lucide-react'
import { supabase, q } from '../lib/supabase'
import { useSession } from '../lib/session'
import { useAsync } from '../lib/useAsync'
import { fetchRefs, fetchTasks, projectLabel, removeRow, taskOrigin } from '../lib/api'
import { formatXAF, localDateKey, providerStats, OPEN_STATUSES, STATUS_LABEL, type ProviderCost } from '../lib/metrics'
import type { Provider, RateUnit } from '../lib/types'
import { Badge, Button, Card, DeleteButton, Empty, ErrorBox, Field, Loading, PageHeader, Section, Segmented, Sheet, Stat, cx, fmtDate } from './ui'
import { parseXaf } from '../pages/Clients'
import { MovementForm } from '../pages/Finance'
import { DictateTextarea } from './Dictation'

export const RATE_UNIT: Record<RateUnit, string> = { heure: 'heure', jour: 'jour', forfait: 'forfait', unite: 'unité' }
const fetchProviders = () => q(supabase.from('providers').select('*').order('name')) as Promise<Provider[]>

/** Onglet « Prestataires » : sous-traitants et fournisseurs externes, ce qu'ils coûtent et ce qu'ils font. */
export default function Providers() {
  const { isManager, financeRead, financeWrite, settings } = useSession()
  const canEdit = isManager || financeWrite
  const tz = settings?.timezone ?? 'Africa/Libreville'
  const providers = useAsync(fetchProviders, [])
  const costs = useAsync(async () => financeRead ? (await q(supabase.from('direct_costs').select('id, provider_id, project_id, label, amount_ht, incurred_on').not('provider_id', 'is', null).order('incurred_on', { ascending: false }))) as (ProviderCost & { id: string; label: string })[] : null, [financeRead])
  const tasks = useAsync(fetchTasks, [])
  const refs = useAsync(fetchRefs, [])
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'actifs' | 'tous'>('actifs')
  const [edit, setEdit] = useState<Provider | 'new' | null>(null)
  const [open, setOpen] = useState<string | null>(null)

  const today = localDateKey(new Date(), tz)
  const monthStart = today.slice(0, 8) + '01'
  const stats = useMemo(() => Object.fromEntries((providers.data ?? []).map((p) => [p.id, providerStats(p.id, costs.data ?? [], tasks.data ?? [], monthStart)])),
    [providers.data, costs.data, tasks.data, monthStart])

  if (providers.loading) return <Loading />
  if (providers.error) return <ErrorBox error={providers.error} onRetry={providers.reload} />
  const all = providers.data ?? []
  const shown = all.filter((p) => (filter === 'tous' || p.active) &&
    (!query.trim() || [p.name, p.specialty, p.contact_name, p.city].some((x) => x?.toLowerCase().includes(query.trim().toLowerCase()))))
  const vals = Object.values(stats)
  const monthTotal = vals.reduce((a, s) => a + s.periodeHt, 0)
  const total = vals.reduce((a, s) => a + s.totalHt, 0)
  const missions = vals.reduce((a, s) => a + s.tachesEnCours, 0)
  const top = all.map((p) => ({ p, v: stats[p.id]?.totalHt ?? 0 })).sort((a, b) => b.v - a.v)[0]
  const current = all.find((p) => p.id === open) ?? null

  return (
    <div className="space-y-4">
      <PageHeader title="Prestataires" subtitle="Sous-traitants et fournisseurs externes : coordonnées, tarifs, missions et dépenses"
        actions={canEdit && <Button kind="primary" onClick={() => setEdit('new')}><Plus className="size-4" /> Prestataire</Button>} />

      <div className="stat-grid lg:grid-cols-4">
        <Stat label="Prestataires actifs" value={all.filter((p) => p.active).length} hint={`${all.length} au total`} />
        <Stat label="Missions en cours" value={missions} hint="tâches ouvertes confiées" tone="sky" />
        {financeRead ? <>
          <Stat label="Dépenses du mois HT" value={formatXAF(monthTotal)} hint={`depuis le ${fmtDate(monthStart)}`} tone="rose" />
          <Stat label="Dépenses totales HT" value={formatXAF(total)} hint={top && top.v > 0 ? `1er : ${top.p.name}` : 'aucune dépense'} />
        </> : <Card className="col-span-2 text-sm text-slate-500">Les montants dépensés sont visibles des profils ayant accès aux finances.</Card>}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
          <input className="input pl-9" placeholder="Rechercher un nom, une spécialité, une ville…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Rechercher un prestataire" />
        </div>
        <Segmented value={filter} onChange={setFilter} options={[{ value: 'actifs', label: 'Actifs' }, { value: 'tous', label: 'Tous' }]} />
      </div>

      {shown.length === 0 ? <Empty title={all.length ? 'Aucun prestataire ne correspond' : 'Aucun prestataire'} hint={all.length ? undefined : 'Ajoutez vos photographes, imprimeurs, monteurs, studios…'}
        action={canEdit && !all.length && <Button kind="primary" onClick={() => setEdit('new')}><Plus className="size-4" /> Prestataire</Button>} /> : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((p) => {
            const st = stats[p.id]
            return (
              <Card key={p.id} onClick={() => setOpen(p.id)} className={cx('space-y-2', !p.active && 'opacity-60')}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{p.name}</div>
                    <div className="text-xs text-slate-500">{[p.specialty, p.city].filter(Boolean).join(' · ') || '—'}</div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {p.rating && <Rating n={p.rating} />}
                    {!p.active && <Badge>Inactif</Badge>}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1">
                  {p.rate_ht !== null && <Badge tone="indigo">{formatXAF(p.rate_ht)} HT / {RATE_UNIT[p.rate_unit]}</Badge>}
                  {st?.tachesEnCours ? <Badge tone="sky">{st.tachesEnCours} mission(s) en cours</Badge> : null}
                  {financeRead && st?.totalHt ? <Badge tone="amber">{formatXAF(st.totalHt)} dépensés</Badge> : null}
                </div>
              </Card>
            )
          })}
        </div>
      )}

      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit === 'new' ? 'Nouveau prestataire' : 'Modifier le prestataire'}>
        {edit && <ProviderForm p={edit === 'new' ? null : edit} onDone={(id) => { setEdit(null); providers.reload(); if (id) setOpen(id) }} />}
      </Sheet>
      <Sheet open={!!current} onClose={() => setOpen(null)} title={current?.name ?? ''}>
        {current && <ProviderDetail p={current} canEdit={canEdit} costs={(costs.data ?? []).filter((c) => c.provider_id === current.id)}
          tasks={(tasks.data ?? []).filter((t) => t.provider_id === current.id)} refs={refs.data} today={today}
          stats={stats[current.id]} onEdit={() => { setEdit(current); setOpen(null) }} onChange={() => { costs.reload(); providers.reload() }}
          onRemoved={() => { setOpen(null); providers.reload(); costs.reload(); tasks.reload() }} />}
      </Sheet>
    </div>
  )
}

function Rating({ n }: { n: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" role="img" aria-label={`Note ${n} sur 5`}>
      {[1, 2, 3, 4, 5].map((i) => <Star key={i} className={cx('size-3.5', i <= n ? 'fill-amber-400 text-amber-400' : 'text-slate-300')} />)}
    </span>
  )
}

function ProviderDetail({ p, canEdit, costs, tasks, refs, today, stats, onEdit, onChange, onRemoved }: {
  p: Provider; canEdit: boolean; costs: (ProviderCost & { id: string; label: string })[]; tasks: any[]; refs: any; today: string
  stats?: ReturnType<typeof providerStats>; onEdit: () => void; onChange: () => void; onRemoved: () => void
}) {
  const { financeRead, financeWrite } = useSession()
  const [adding, setAdding] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  async function run(f: () => Promise<boolean>, after: () => void) {
    setErr(null)
    try { if (await f()) after() } catch (e: any) { setErr(e.message) }
  }
  const removeProvider = () => run(() => removeRow('providers', p.id,
    `le prestataire « ${p.name} »${tasks.length || costs.length ? ` (ses ${tasks.length} mission(s) et ${costs.length} dépense(s) sont conservées, sans prestataire)` : ''}`), onRemoved)
  const openTasks = tasks.filter((t) => OPEN_STATUSES.includes(t.status))
  return (
    <div className="space-y-4">
      <div className="space-y-1 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          {p.specialty && <Badge tone="indigo">{p.specialty}</Badge>}
          {p.rating && <Rating n={p.rating} />}
          {!p.active && <Badge>Inactif</Badge>}
        </div>
        {p.contact_name && <div>Contact : <b>{p.contact_name}</b></div>}
        {p.phone && <a className="flex items-center gap-2 text-brand-600" href={`tel:${p.phone.replace(/\s/g, '')}`}><Phone className="size-4" />{p.phone}</a>}
        {p.email && <a className="flex items-center gap-2 text-brand-600" href={`mailto:${p.email}`}><Mail className="size-4" />{p.email}</a>}
        {p.city && <div className="flex items-center gap-2 text-slate-600"><MapPin className="size-4" />{p.city}</div>}
        {p.rate_ht !== null && <div>Tarif : <b>{formatXAF(p.rate_ht)} HT</b> / {RATE_UNIT[p.rate_unit]}</div>}
        {p.note && <p className="whitespace-pre-wrap rounded-xl bg-slate-50 p-2 text-slate-600">{p.note}</p>}
      </div>

      {stats && <div className="grid grid-cols-2 gap-2">
        <Mini label="Missions en cours" value={String(stats.tachesEnCours)} />
        <Mini label="Missions confiées" value={String(stats.tachesTotal)} />
        {financeRead && <>
          <Mini label="Dépensé ce mois HT" value={formatXAF(stats.periodeHt)} />
          <Mini label="Dépensé au total HT" value={formatXAF(stats.totalHt)} hint={stats.derniere ? `dernière le ${fmtDate(stats.derniere)} · ${stats.projets} projet(s)` : undefined} />
        </>}
      </div>}

      <Section title="Missions (tâches confiées)">
        {tasks.length === 0 ? <p className="text-sm text-slate-500">Aucune tâche confiée. Rattachez une tâche depuis sa fiche (« Prestataire externe »).</p> : (
          <ul className="divide-y divide-slate-100 text-sm">{[...openTasks, ...tasks.filter((t) => !OPEN_STATUSES.includes(t.status))].slice(0, 30).map((t) => (
            <li key={t.id}><a href={`#/taches/${t.id}`} className="flex flex-wrap items-center gap-2 py-2 hover:text-brand-600">
              <span className="font-medium">{t.title}</span>
              <Badge tone={OPEN_STATUSES.includes(t.status) ? 'sky' : 'slate'}>{STATUS_LABEL[t.status as keyof typeof STATUS_LABEL]}</Badge>
              <span className="text-xs text-slate-500">{taskOrigin(refs, t)}</span>
            </a></li>))}</ul>
        )}
      </Section>

      {financeRead && <Section title="Dépenses" action={financeWrite && p.active && <Button onClick={() => setAdding(true)}><Plus className="size-4" /> Dépense</Button>}>
        {adding && refs ? <MovementForm kind="cout" refs={refs} today={today} providerId={p.id} onDone={() => { setAdding(false); onChange() }} /> :
          costs.length === 0 ? <p className="text-sm text-slate-500">Aucune dépense enregistrée.</p> : (
            <ul className="divide-y divide-slate-100 text-sm">{costs.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2 py-2">
                <b>{c.label}</b><span className="text-xs text-slate-500">{projectLabel(refs, c.project_id)} · {fmtDate(c.incurred_on)}</span>
                <span className="ml-auto">{formatXAF(Number(c.amount_ht))} HT</span>
                {financeWrite && <DeleteButton label={`Supprimer la dépense ${c.label}`} onClick={() => run(() => removeRow('direct_costs', c.id, `la dépense « ${c.label} »`), onChange)} />}
              </li>))}</ul>
          )}
      </Section>}

      {err && <ErrorBox error={err} />}
      {canEdit && <Button className="w-full" onClick={onEdit}>Modifier la fiche</Button>}
      {canEdit && <Button kind="danger" className="w-full" onClick={removeProvider}>Supprimer le prestataire</Button>}
    </div>
  )
}

const Mini = ({ label, value, hint }: { label: string; value: string; hint?: string }) => (
  <div className="rounded-xl bg-white/70 p-2 ring-1 ring-slate-200">
    <div className="text-[11px] text-slate-500">{label}</div><div className="font-semibold">{value}</div>
    {hint && <div className="text-[11px] text-slate-500">{hint}</div>}
  </div>
)

function ProviderForm({ p, onDone }: { p: Provider | null; onDone: (id?: string) => void }) {
  const [f, setF] = useState({
    name: p?.name ?? '', specialty: p?.specialty ?? '', contact_name: p?.contact_name ?? '', phone: p?.phone ?? '', email: p?.email ?? '',
    city: p?.city ?? '', rate: p?.rate_ht != null ? String(p.rate_ht) : '', rate_unit: p?.rate_unit ?? 'jour' as RateUnit,
    rating: p?.rating ? String(p.rating) : '', note: p?.note ?? '', active: p?.active ?? true,
  })
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (e: any) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const nul = (s: string) => s.trim() || null

  async function submit() {
    setBusy(true); setErr(null)
    try {
      if (!f.name.trim()) throw new Error('Indiquez le nom.')
      if (f.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) throw new Error('Adresse e-mail invalide.')
      const row = {
        name: f.name.trim(), specialty: nul(f.specialty), contact_name: nul(f.contact_name), phone: nul(f.phone), email: nul(f.email),
        city: nul(f.city), rate_ht: parseXaf(f.rate), rate_unit: f.rate_unit, rating: f.rating ? Number(f.rating) : null, note: nul(f.note), active: f.active,
      }
      if (p) { await q(supabase.from('providers').update(row).eq('id', p.id)); onDone(p.id) }
      else { const r = (await q(supabase.from('providers').insert(row).select('id').single())) as { id: string }; onDone(r.id) }
    } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }
  return (
    <div className="space-y-3">
      <Field label="Nom ou raison sociale"><input className="input" value={f.name} onChange={set('name')} /></Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Spécialité"><input className="input" value={f.specialty} onChange={set('specialty')} placeholder="Photo, impression…" list="prov-spec" /></Field>
        <Field label="Ville"><input className="input" value={f.city} onChange={set('city')} placeholder="Libreville" /></Field>
      </div>
      <datalist id="prov-spec">{['Photographie', 'Vidéo / tournage', 'Montage', 'Impression', 'Sérigraphie', 'Traduction', 'Voix off', 'Développement web', 'Événementiel', 'Location de matériel'].map((x) => <option key={x} value={x} />)}</datalist>
      <Field label="Personne à contacter"><input className="input" value={f.contact_name} onChange={set('contact_name')} /></Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Téléphone"><input className="input" type="tel" value={f.phone} onChange={set('phone')} placeholder="+241 …" /></Field>
        <Field label="E-mail"><input className="input" type="email" value={f.email} onChange={set('email')} /></Field>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Tarif HT (FCFA)"><input className="input" inputMode="numeric" value={f.rate} onChange={set('rate')} /></Field>
        <Field label="Par"><select className="input" value={f.rate_unit} onChange={set('rate_unit')}>
          {Object.entries(RATE_UNIT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      </div>
      <Field label="Note de satisfaction"><select className="input" value={f.rating} onChange={set('rating')}>
        <option value="">Non notée</option>{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{'★'.repeat(n)}{'☆'.repeat(5 - n)} ({n}/5)</option>)}</select></Field>
      <DictateTextarea label="Remarques" className="min-h-16" value={f.note} onChange={(v) => setF({ ...f, note: v })} placeholder="Délais habituels, conditions de paiement…" />
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={set('active')} /> Prestataire actif</label>
      {err && <ErrorBox error={err} />}
      <Button kind="primary" className="w-full" disabled={busy || !f.name.trim()} onClick={submit}>{p ? 'Enregistrer' : 'Créer le prestataire'}</Button>
    </div>
  )
}

