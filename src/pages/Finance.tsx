import { useState } from 'react'
import { Plus } from 'lucide-react'
import { supabase, q } from '../lib/supabase'
import { useSession } from '../lib/session'
import { useAsync } from '../lib/useAsync'
import { fetchRefs, fetchTasks, projectLabel, removeRow } from '../lib/api'
import { DocForm, DocPdf, QUOTE_STATUS, QUOTE_TONE } from '../components/Billing'
import { formatXAF, zonedToUtc, localDateKey } from '../lib/metrics'
import { Badge, Bars, Button, Card, DeleteButton, Empty, ErrorBox, Field, Loading, PageHeader, Section, Segmented, Sheet, fmtDate } from '../components/ui'
import { parseXaf } from './Clients'

function monthPeriod(y: number, m: number, tz: string) {
  const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1
  const pad = (n: number) => String(n).padStart(2, '0')
  return {
    start: zonedToUtc(y, m, 1, 0, tz), end: zonedToUtc(ny, nm, 1, 0, tz),
    startDate: `${y}-${pad(m)}-01`, endDate: `${ny}-${pad(nm)}-01`,
    label: new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 15))),
    short: new Intl.DateTimeFormat('fr-FR', { month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 15))),
  }
}

export default function Finance() {
  const { financeRead, financeWrite, settings } = useSession()
  const tz = settings?.timezone ?? 'Africa/Libreville'
  const today = localDateKey(new Date(), tz)
  const months = Array.from({ length: 12 }, (_, i) => {
    let y = +today.slice(0, 4), m = +today.slice(5, 7) - i
    while (m <= 0) { m += 12; y -= 1 }
    return monthPeriod(y, m, tz)
  })
  const [idx, setIdx] = useState(0)
  const [tab, setTab] = useState<'devis' | 'factures' | 'encaissements' | 'couts'>('factures')
  const [form, setForm] = useState<null | 'devis' | 'facture' | 'encaissement' | 'cout'>(null)
  const P = months[idx]

  const summary = useAsync(async () => {
    if (!financeRead) return null
    const six = months.slice(idx, idx + 6)
    const res = await Promise.all(six.map((m) => q(supabase.rpc('finance_summary', { p_start: m.start.toISOString(), p_end: m.end.toISOString() })) as Promise<any>))
    return { current: res[0], trend: six.map((m, i) => ({ label: m.short, livre: Number(res[i]?.livre_ht ?? 0) })).reverse() }
  }, [idx, financeRead])

  const refs = useAsync(fetchRefs, [])
  const rows = useAsync(async () => {
    if (!financeRead) return null
    const [inv, quo, links, pay, dc] = await Promise.all([
      q(supabase.from('invoices').select('*').gte('issued_on', P.startDate).lt('issued_on', P.endDate).order('issued_on', { ascending: false })),
      q(supabase.from('quotes').select('*').gte('issued_on', P.startDate).lt('issued_on', P.endDate).order('issued_on', { ascending: false })),
      q(supabase.from('task_billing').select('invoice_id, quote_id')),
      q(supabase.from('payments').select('*').gte('received_on', P.startDate).lt('received_on', P.endDate).order('received_on', { ascending: false })),
      q(supabase.from('direct_costs').select('*, providers(name)').gte('incurred_on', P.startDate).lt('incurred_on', P.endDate).order('incurred_on', { ascending: false })),
    ])
    const count = (k: 'invoice_id' | 'quote_id', id: string) => (links as any[]).filter((l) => l[k] === id).length
    return { inv: inv as any[], quo: quo as any[], pay: pay as any[], dc: dc as any[], count }
  }, [idx, financeRead])
  const tasks = useAsync(fetchTasks, [])

  if (!financeRead) return <Empty title="Accès réservé" hint="Les finances ne sont visibles que des profils disposant d'un droit de lecture financière." />
  const f = summary.data?.current
  const reload = () => { summary.reload(); rows.reload() }
  const [delErr, setDelErr] = useState<string | null>(null)
  async function del(table: string, x: any, what: string, opts: Parameters<typeof removeRow>[3] = {}) {
    setDelErr(null)
    try { if (await removeRow(table, x.id, what, opts)) reload() } catch (e: any) { setDelErr(e.message) }
  }
  const docOpts = (x: any) => ({ files: [{ bucket: 'billing', path: x.file_path }], linked: 'des encaissements y sont rattachés' })

  return (
    <div className="space-y-4">
      <PageHeader title="Finances" subtitle="En FCFA. Les quatre indicateurs sont distincts et ne s’additionnent pas."
        actions={<select className="input !w-auto" value={idx} onChange={(e) => setIdx(+e.target.value)} aria-label="Mois">
          {months.map((m, i) => <option key={i} value={i}>{m.label}</option>)}
        </select>} />

      {summary.loading ? <Loading /> : summary.error ? <ErrorBox error={summary.error} onRetry={summary.reload} /> : f && (
        <>
          <div className="stat-grid lg:grid-cols-4">
            <Ind label="Commandé HT" value={f.commande_ht} hint="prestations acceptées dans le mois" />
            <Ind label="Livré HT" value={f.livre_ht} hint="livrables livrés dans le mois" />
            <Ind label="Facturé HT" value={f.facture_ht} hint={`${formatXAF(f.facture_ttc)} TTC, net des avoirs`} />
            <Ind label="Encaissé TTC" value={f.encaisse_ttc} hint="net des remboursements" />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Section title="Marge estimée">
              <p className="text-2xl font-semibold">{formatXAF(f.marge_estimee)}</p>
              {f.marge_incomplete && <Badge tone="amber">Estimation incomplète</Badge>}
              <ul className="text-sm text-slate-600">
                <li>Livré HT : {formatXAF(f.livre_ht)}</li>
                <li>− Coûts directs HT : {formatXAF(f.couts_directs_ht)}</li>
                <li>− Coûts internes (temps × coût horaire) : {formatXAF(f.couts_internes)}</li>
              </ul>
              {f.marge_incomplete && <p className="text-xs text-slate-500">Coût horaire manquant, valeur de livrable non saisie ou coûts directs non confirmés sur une prestation.</p>}
            </Section>
            <Section title="Livré HT — 6 derniers mois">
              <Bars rows={(summary.data?.trend ?? []).map((t) => ({ label: t.label, value: t.livre }))} format={formatXAF} />
            </Section>
          </div>
          <Section title="Contributions (livré HT)">
            {(f.contributions ?? []).length === 0 ? <p className="text-sm text-slate-500">Aucune contribution sur la période.</p> : (
              <ul className="text-sm">{f.contributions.map((c: any) => <li key={c.profil} className="flex justify-between border-b border-slate-100 py-1.5"><span>{c.profil}</span><b>{formatXAF(c.montant)}</b></li>)}</ul>
            )}
            <p className="text-sm text-slate-600">Non attribué : <b>{formatXAF(f.non_attribue_ht)}</b></p>
          </Section>
        </>
      )}

      <Section title="Mouvements du mois" action={financeWrite && (
        <Button kind="primary" onClick={() => setForm(tab === 'devis' ? 'devis' : tab === 'factures' ? 'facture' : tab === 'encaissements' ? 'encaissement' : 'cout')}><Plus className="size-4" /> Ajouter</Button>)}>
        <Segmented value={tab} onChange={setTab} options={[{ value: 'devis', label: 'Devis' }, { value: 'factures', label: 'Factures & avoirs' }, { value: 'encaissements', label: 'Encaissements' }, { value: 'couts', label: 'Coûts directs' }]} />
        {delErr && <ErrorBox error={delErr} />}
        {rows.loading ? <Loading /> : rows.error ? <ErrorBox error={rows.error} onRetry={rows.reload} /> : (
          <ul className="divide-y divide-line text-sm">
            {tab === 'devis' && (rows.data!.quo.length === 0 ? <li className="py-3 text-slate-500">Aucun devis ce mois-ci.</li> :
              rows.data!.quo.map((x) => <li key={x.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-3">
                <Badge tone={QUOTE_TONE[x.status as keyof typeof QUOTE_TONE]}>Devis · {QUOTE_STATUS[x.status as keyof typeof QUOTE_STATUS]}</Badge><b>{x.number}</b>
                <span className="min-w-0 basis-full truncate text-slate-500 md:basis-0 md:flex-1">{projectLabel(refs.data, x.project_id)}, {fmtDate(x.issued_on)}</span>
                <TaskCount n={rows.data!.count('quote_id', x.id)} />
                <DocPdf kind="devis" doc={x} canWrite={financeWrite} onChange={rows.reload} />
                {financeWrite && <select className="input !min-h-8 !w-auto text-xs" value={x.status} aria-label="Statut du devis"
                  onChange={async (e) => { await q(supabase.from('quotes').update({ status: e.target.value }).eq('id', x.id)); rows.reload() }}>
                  {Object.entries(QUOTE_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}
                <span className="num ml-auto text-right"><b className="font-medium text-slate-900">{formatXAF(Number(x.amount_ht))} HT</b><span className="block text-xs text-slate-400">TVA {formatXAF(Number(x.tax_amount))}</span></span>
                {financeWrite && <DeleteButton label={`Supprimer le devis ${x.number}`} onClick={() => del('quotes', x, `le devis « ${x.number} »${rows.data!.count('quote_id', x.id) ? ' (il sera détaché de ses tâches)' : ''}`, docOpts(x))} />}</li>))}
            {tab === 'factures' && (rows.data!.inv.length === 0 ? <li className="py-3 text-slate-500">Aucune facture ce mois-ci.</li> :
              rows.data!.inv.map((x) => <li key={x.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-3">
                {x.is_credit_note ? <Badge tone="rose">Avoir</Badge> : <Badge tone="indigo">Facture</Badge>}<b>{x.number}</b>
                <span className="min-w-0 basis-full truncate text-slate-500 md:basis-0 md:flex-1">{projectLabel(refs.data, x.project_id)}, {fmtDate(x.issued_on)}</span>
                <TaskCount n={rows.data!.count('invoice_id', x.id)} />
                <DocPdf kind="facture" doc={x} canWrite={financeWrite} onChange={rows.reload} />
                <span className="num ml-auto text-right"><b className="font-medium text-slate-900">{x.is_credit_note ? '−' : ''}{formatXAF(Number(x.amount_ht))} HT</b><span className="block text-xs text-slate-400">TVA {formatXAF(Number(x.tax_amount))}</span></span>
                {financeWrite && <DeleteButton label={`Supprimer ${x.is_credit_note ? "l'avoir" : 'la facture'} ${x.number}`} onClick={() => del('invoices', x, `${x.is_credit_note ? "l'avoir" : 'la facture'} « ${x.number} »${rows.data!.count('invoice_id', x.id) ? ' (elle sera détachée de ses tâches)' : ''}`, docOpts(x))} />}</li>))}
            {tab === 'encaissements' && (rows.data!.pay.length === 0 ? <li className="py-3 text-slate-500">Aucun encaissement ce mois-ci.</li> :
              rows.data!.pay.map((x) => <li key={x.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-3">
                {x.is_refund ? <Badge tone="rose">Remboursement</Badge> : <Badge tone="mint">Encaissement</Badge>}
                <span className="text-slate-500">{projectLabel(refs.data, x.project_id)} · {fmtDate(x.received_on)}</span>
                <span className="ml-auto">{x.is_refund ? '−' : ''}{formatXAF(Number(x.amount_ttc))} TTC</span>
                {financeWrite && <DeleteButton label={`Supprimer ${x.is_refund ? 'ce remboursement' : 'cet encaissement'}`} onClick={() => del('payments', x, `${x.is_refund ? 'le remboursement' : "l'encaissement"} de ${formatXAF(Number(x.amount_ttc))} du ${fmtDate(x.received_on)}`)} />}</li>))}
            {tab === 'couts' && (rows.data!.dc.length === 0 ? <li className="py-3 text-slate-500">Aucun coût direct ce mois-ci.</li> :
              rows.data!.dc.map((x) => <li key={x.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-3">
                <b>{x.label}</b>{x.providers?.name && <Badge tone="amber">{x.providers.name}</Badge>}<span className="text-slate-500">{projectLabel(refs.data, x.project_id)} · {fmtDate(x.incurred_on)}</span>
                <span className="ml-auto">{formatXAF(Number(x.amount_ht))} HT</span>
                {financeWrite && <DeleteButton label={`Supprimer le coût ${x.label}`} onClick={() => del('direct_costs', x, `le coût direct « ${x.label} »`)} />}</li>))}
          </ul>
        )}
      </Section>

      <Sheet open={!!form} onClose={() => setForm(null)} title={form === 'devis' ? 'Nouveau devis' : form === 'facture' ? 'Facture ou avoir' : form === 'encaissement' ? 'Encaissement ou remboursement' : 'Coût direct'}>
        {(form === 'devis' || form === 'facture') && refs.data && <DocForm key={form} kind={form} refs={refs.data} tasks={tasks.data ?? []} onDone={() => { setForm(null); reload() }} />}
        {(form === 'encaissement' || form === 'cout') && refs.data && <MovementForm kind={form} refs={refs.data} today={today} onDone={() => { setForm(null); reload() }} />}
      </Sheet>
    </div>
  )
}

const TaskCount = ({ n }: { n: number }) => <Badge tone={n ? 'violet' : 'slate'}>{n ? `${n} tâche${n > 1 ? 's' : ''}` : 'Aucune tâche'}</Badge>

function Ind({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <div className="bg-white p-4">
      <div className="text-[13px] text-slate-500">{label}</div>
      <div className="num mt-1 text-lg font-semibold text-slate-900 md:text-xl">{formatXAF(value)}</div>
      <div className="mt-1 text-xs text-slate-400">{hint}</div>
    </div>
  )
}

export function MovementForm({ kind, refs, today, onDone, providerId }: { kind: 'facture' | 'encaissement' | 'cout'; refs: any; today: string; onDone: () => void; providerId?: string }) {
  const [project, setProject] = useState(refs.projects.find((p: any) => !p.archived)?.id ?? refs.projects[0]?.id ?? '')
  const [provider, setProvider] = useState(providerId ?? '')
  const providers = useAsync(async () => kind === 'cout' ? (await q(supabase.from('providers').select('id, name, active').order('name'))) as { id: string; name: string; active: boolean }[] : [], [kind])
  const [neg, setNeg] = useState(false)
  const [number, setNumber] = useState(''); const [label, setLabel] = useState('')
  const [amount, setAmount] = useState(''); const [tax, setTax] = useState('0')
  const [date, setDate] = useState(today); const [line, setLine] = useState('')
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null)

  async function submit() {
    setBusy(true); setErr(null)
    try {
      const a = parseXaf(amount); if (a === null || a <= 0) throw new Error('Saisissez un montant.')
      if (kind === 'facture') {
        const t = parseXaf(tax) ?? 0
        await q(supabase.from('invoices').insert({ project_id: project, number: number.trim(), is_credit_note: neg, amount_ht: a, tax_amount: t, issued_on: date }))
      } else if (kind === 'encaissement') {
        await q(supabase.from('payments').insert({ project_id: project, is_refund: neg, amount_ttc: a, received_on: date }))
      } else {
        await q(supabase.from('direct_costs').insert({ project_id: project, service_line_id: line || null, label: label.trim(), amount_ht: a, incurred_on: date, provider_id: provider || null }))
      }
      onDone()
    } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }
  return (
    <div className="space-y-3">
      <Field label="Projet"><select className="input" value={project} onChange={(e) => setProject(e.target.value)}>
        {refs.projects.map((p: any) => <option key={p.id} value={p.id}>{projectLabel(refs, p.id)}</option>)}</select></Field>
      {kind === 'facture' && <>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={neg} onChange={(e) => setNeg(e.target.checked)} /> C'est un avoir</label>
        <Field label="Numéro"><input className="input" value={number} onChange={(e) => setNumber(e.target.value)} /></Field>
        <Field label="Montant HT (FCFA)"><input className="input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label="Taxes (FCFA)"><input className="input" inputMode="numeric" value={tax} onChange={(e) => setTax(e.target.value)} /></Field>
      </>}
      {kind === 'encaissement' && <>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={neg} onChange={(e) => setNeg(e.target.checked)} /> C'est un remboursement</label>
        <Field label="Montant TTC (FCFA)"><input className="input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
      </>}
      {kind === 'cout' && <>
        <Field label="Libellé"><input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Ex. location de matériel" /></Field>
        <Field label="Prestataire externe (facultatif)"><select className="input" value={provider} onChange={(e) => setProvider(e.target.value)} disabled={!!providerId}>
          <option value="">—</option>{(providers.data ?? []).filter((x) => x.active || x.id === provider).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <Field label="Prestation (facultatif)"><select className="input" value={line} onChange={(e) => setLine(e.target.value)}>
          <option value="">—</option>{refs.lines.filter((l: any) => l.project_id === project).map((l: any) => <option key={l.id} value={l.id}>{l.label}</option>)}</select></Field>
        <Field label="Montant HT (FCFA)"><input className="input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
      </>}
      <Field label="Date"><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      {err && <ErrorBox error={err} />}
      <Button kind="primary" className="w-full" disabled={busy || !project || (kind === 'facture' && !number.trim()) || (kind === 'cout' && !label.trim())} onClick={submit}>Enregistrer</Button>
    </div>
  )
}
