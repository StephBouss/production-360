import { useMemo, useState } from 'react'
import { FileDown, FileText, Link2, Paperclip, Plus, Receipt, Trash2 } from 'lucide-react'
import { supabase, q } from '../lib/supabase'
import { useSession } from '../lib/session'
import { useAsync } from '../lib/useAsync'
import { fetchBilling, fetchTasks, projectLabel, type Billing, type Refs } from '../lib/api'
import { formatXAF, localDateKey, projectFamily, taskEarnings, unallocated, type QuoteStatus } from '../lib/metrics'
import type { Task } from '../lib/types'
import { Badge, Button, ErrorBox, Field, Loading, Section, Sheet, cx, fmtDate } from './ui'
import { parseXaf } from '../pages/Clients'

export const QUOTE_STATUS: Record<QuoteStatus, string> = { brouillon: 'Brouillon', envoye: 'Envoyé', accepte: 'Accepté', refuse: 'Refusé' }
export const QUOTE_TONE: Record<QuoteStatus, string> = { brouillon: 'slate', envoye: 'sky', accepte: 'mint', refuse: 'rose' }
const TVA_GABON = 0.18
const PDF_MAX = 10 * 1024 * 1024

function checkPdf(file: File) {
  if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) throw new Error('Choisissez un fichier PDF.')
  if (file.size > PDF_MAX) throw new Error('Le PDF dépasse 10 Mo.')
}

/** Envoie le PDF d'une facture ou d'un devis dans le bucket privé, puis remplace l'éventuel ancien fichier. */
export async function uploadDocPdf(kind: 'facture' | 'devis', id: string, file: File, previous?: string | null) {
  checkPdf(file)
  const table = kind === 'facture' ? 'invoices' : 'quotes'
  const path = `${table}/${id}/${Date.now()}.pdf`
  const { error } = await supabase.storage.from('billing').upload(path, file, { contentType: 'application/pdf' })
  if (error) throw error
  try { await q(supabase.from(table).update({ file_path: path }).eq('id', id)) }
  catch (e) { await supabase.storage.from('billing').remove([path]); throw e }
  if (previous) await supabase.storage.from('billing').remove([previous])
}

/** Ouvre le PDF via un lien signé de courte durée (le bucket est privé). */
export async function openDocPdf(path: string) {
  const w = window.open('', '_blank') // ouvert tout de suite, sinon bloqué sur mobile
  const { data, error } = await supabase.storage.from('billing').createSignedUrl(path, 120)
  if (error) { w?.close(); alert(error.message); return }
  if (w) w.location.href = data.signedUrl; else window.location.href = data.signedUrl
}

/** Bouton « PDF » (ouvrir) et, avec le droit d'écriture, « Joindre / Remplacer le PDF ». */
export function DocPdf({ kind, doc, canWrite, onChange }: { kind: 'facture' | 'devis'; doc: { id: string; file_path?: string | null }; canWrite: boolean; onChange: () => void }) {
  const [busy, setBusy] = useState(false)
  async function pick(file: File) {
    setBusy(true)
    try { await uploadDocPdf(kind, doc.id, file, doc.file_path); onChange() }
    catch (e: any) { alert(e.message) } finally { setBusy(false) }
  }
  return (
    <span className="inline-flex items-center gap-1">
      {doc.file_path && <button type="button" className="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-brand-700 ring-1 ring-brand-200 hover:bg-brand-50"
        onClick={() => openDocPdf(doc.file_path!)} title="Ouvrir le PDF"><FileDown className="size-4" />PDF</button>}
      {canWrite && <label className="inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs text-slate-500 hover:text-brand-700" title={doc.file_path ? 'Remplacer le PDF' : 'Joindre le PDF'}>
        <Paperclip className="size-4" />{busy ? 'Envoi…' : doc.file_path ? 'Remplacer' : 'Joindre le PDF'}
        <input type="file" accept="application/pdf,.pdf" className="hidden" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) pick(f) }} />
      </label>}
    </span>
  )
}

/** Répartit `rest` entre `n` parts entières (la dernière reçoit l'arrondi). */
function share(rest: number, n: number) {
  const base = Math.floor(rest / n)
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? rest - base * (n - 1) : base))
}

/**
 * Devis ou facture, avec import des tâches : chaque tâche cochée reçoit une part du montant HT.
 * Parts laissées vides : le reste du montant leur est réparti à parts égales.
 */
export function DocForm({ kind, refs, tasks, initialProjectId, initialTaskIds = [], onDone }: {
  kind: 'facture' | 'devis'; refs: Refs; tasks: Task[]; initialProjectId?: string | null; initialTaskIds?: string[]; onDone: () => void
}) {
  const { settings } = useSession()
  const today = localDateKey(new Date(), settings?.timezone ?? 'Africa/Libreville')
  const projects = refs.projects.filter((p) => !p.archived || p.id === initialProjectId)
  const [project, setProject] = useState(initialProjectId ?? projects[0]?.id ?? '')
  const [number, setNumber] = useState(''); const [credit, setCredit] = useState(false)
  const [status, setStatus] = useState<QuoteStatus>('envoye'); const [validUntil, setValidUntil] = useState('')
  const [amount, setAmount] = useState(''); const [tax, setTax] = useState('0'); const [date, setDate] = useState(today)
  const [note, setNote] = useState(''); const [pdf, setPdf] = useState<File | null>(null)
  const [picked, setPicked] = useState<Record<string, string>>(Object.fromEntries(initialTaskIds.map((id) => [id, ''])))
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null)

  const family = project ? projectFamily(refs.projects, project) : []
  const candidates = useMemo(() => {
    const inFamily = tasks.filter((t) => t.project_id && family.includes(t.project_id) && t.status !== 'annulee')
    const extra = tasks.filter((t) => picked[t.id] !== undefined && !inFamily.includes(t))
    return [...extra, ...inFamily]
  }, [tasks, project, picked])

  const toggle = (id: string) => setPicked((p) => { const n = { ...p }; if (n[id] === undefined) n[id] = ''; else delete n[id]; return n })
  const importAll = () => setPicked((p) => ({ ...Object.fromEntries(candidates.map((t) => [t.id, ''])), ...p }))

  // Aperçu de la répartition
  let preview: { total: number | null; parts: Record<string, number>; error: string | null } = { total: null, parts: {}, error: null }
  try {
    const ids = Object.keys(picked)
    const fixed = ids.map((id) => parseXaf(picked[id]))
    const sumFixed = fixed.reduce<number>((a, x) => a + (x ?? 0), 0)
    const blanks = ids.filter((_, i) => fixed[i] === null)
    const total = parseXaf(amount) ?? (ids.length ? sumFixed : null)
    const parts: Record<string, number> = {}
    ids.forEach((id, i) => { if (fixed[i] !== null) parts[id] = fixed[i]! })
    if (total !== null && sumFixed > total) throw new Error('La somme des parts dépasse le montant HT.')
    if (blanks.length && total !== null) share(total - sumFixed, blanks.length).forEach((v, i) => { parts[blanks[i]] = v })
    preview = { total, parts, error: null }
  } catch (e: any) { preview.error = e.message }

  async function submit() {
    setBusy(true); setErr(null)
    try {
      if (preview.error) throw new Error(preview.error)
      if (!number.trim()) throw new Error('Saisissez le numéro.')
      if (pdf) checkPdf(pdf)
      const total = preview.total
      if (total === null || total <= 0) throw new Error('Saisissez le montant HT, ou les parts des tâches.')
      const t = parseXaf(tax) ?? 0
      const base = { project_id: project, number: number.trim(), amount_ht: total, tax_amount: t, issued_on: date, note: note.trim() || null }
      const doc = kind === 'facture'
        ? await q(supabase.from('invoices').insert({ ...base, is_credit_note: credit }).select().single()) as any
        : await q(supabase.from('quotes').insert({ ...base, status, valid_until: validUntil || null }).select().single()) as any
      const rows = Object.entries(preview.parts).map(([task_id, amount_ht]) => ({ task_id, amount_ht, [kind === 'facture' ? 'invoice_id' : 'quote_id']: doc.id }))
      if (rows.length) {
        try { await q(supabase.from('task_billing').insert(rows)) }
        catch (e) { await supabase.from(kind === 'facture' ? 'invoices' : 'quotes').delete().eq('id', doc.id); throw e }
      }
      if (pdf) {
        try { await uploadDocPdf(kind, doc.id, pdf) }
        catch (e: any) { alert(`Le document est enregistré, mais le PDF n'a pas pu être envoyé : ${e.message}. Vous pourrez le joindre depuis la liste.`) }
      }
      onDone()
    } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }

  const taxPreview = () => { const a = preview.total; if (a) setTax(String(Math.round(a * TVA_GABON))) }
  return (
    <div className="space-y-3">
      <Field label="Projet ou campagne">
        <select className="input" value={project} onChange={(e) => setProject(e.target.value)}>
          {projects.map((p) => <option key={p.id} value={p.id}>{projectLabel(refs, p.id)}</option>)}
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Numéro *"><input className="input" value={number} onChange={(e) => setNumber(e.target.value)} placeholder={kind === 'facture' ? 'F-2026-001' : 'D-2026-001'} /></Field>
        <Field label="Date"><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
      {kind === 'facture'
        ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={credit} onChange={(e) => setCredit(e.target.checked)} /> C'est un avoir (vient en déduction)</label>
        : <div className="grid grid-cols-2 gap-3">
            <Field label="Statut"><select className="input" value={status} onChange={(e) => setStatus(e.target.value as QuoteStatus)}>
              {Object.entries(QUOTE_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="Valable jusqu'au"><input type="date" className="input" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} /></Field>
          </div>}

      <div className="rounded-xl bg-white/60 p-3 ring-1 ring-slate-200">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Tâches concernées</h3>
          {candidates.length > 0 && <Button type="button" kind="ghost" className="!min-h-8" onClick={importAll}><Plus className="size-4" />Importer toutes les tâches</Button>}
        </div>
        {candidates.length === 0 ? <p className="text-sm text-slate-500">Aucune tâche dans ce projet.</p> : (
          <ul className="max-h-64 space-y-1 overflow-y-auto">
            {candidates.map((t) => {
              const on = picked[t.id] !== undefined
              return (
                <li key={t.id} className={cx('flex items-center gap-2 rounded-lg px-2 py-1', on && 'bg-brand-50')}>
                  <input type="checkbox" checked={on} onChange={() => toggle(t.id)} aria-label={t.title} />
                  <span className="min-w-0 flex-1 truncate text-sm">{t.title}</span>
                  {on && <input className="input !min-h-8 !w-32 text-right" inputMode="numeric" placeholder={preview.parts[t.id] !== undefined ? String(preview.parts[t.id]) : 'Part HT'}
                    value={picked[t.id]} onChange={(e) => setPicked({ ...picked, [t.id]: e.target.value })} aria-label={`Part HT de ${t.title}`} />}
                </li>
              )
            })}
          </ul>
        )}
        <p className="mt-2 text-xs text-slate-500">Une part laissée vide reçoit le reste du montant, à parts égales. Sans montant HT saisi, le document vaut la somme des parts.</p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Montant HT (FCFA)"><input className="input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)}
          placeholder={preview.total !== null ? String(preview.total) : ''} /></Field>
        <Field label="TVA (FCFA)" hint={<button type="button" className="font-semibold text-brand-700" onClick={taxPreview}>Calculer 18 %</button>}>
          <input className="input" inputMode="numeric" value={tax} onChange={(e) => setTax(e.target.value)} /></Field>
      </div>
      <Field label="Note"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <Field label={kind === 'facture' ? 'PDF de la facture (facultatif)' : 'PDF du devis (facultatif)'} hint="PDF, 10 Mo maximum.">
        <label className="tap flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-slate-300 px-3 text-sm text-slate-600">
          <Paperclip className="size-4 shrink-0" /><span className="min-w-0 flex-1 truncate">{pdf ? pdf.name : 'Choisir le fichier PDF'}</span>
          {pdf && <button type="button" className="text-xs text-rose-600" onClick={(e) => { e.preventDefault(); setPdf(null) }}>Retirer</button>}
          <input type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => { const f = e.target.files?.[0] ?? null; e.target.value = ''; setPdf(f) }} />
        </label>
      </Field>
      {preview.total !== null && !preview.error && (
        <p className="text-sm text-slate-600">Total : <b>{formatXAF(preview.total)} HT</b>{Object.keys(picked).length > 0 && ` · ${Object.keys(picked).length} tâche${Object.keys(picked).length > 1 ? 's' : ''} rattachée${Object.keys(picked).length > 1 ? 's' : ''}`}</p>
      )}
      {(err || preview.error) && <ErrorBox error={(err ?? preview.error)!} />}
      <Button kind="primary" className="w-full" disabled={busy || !project} onClick={submit}>{busy ? 'Enregistrement…' : kind === 'facture' ? (credit ? 'Enregistrer l’avoir' : 'Enregistrer la facture') : 'Enregistrer le devis'}</Button>
    </div>
  )
}

/** Rattacher une facture ou un devis existant à une tâche. */
function AttachForm({ task, billing, refs, onDone }: { task: Task; billing: Billing; refs: Refs; onDone: () => void }) {
  const family = task.project_id ? projectFamily(refs.projects, refs.projects.find((p) => p.id === task.project_id)?.parent_id ?? task.project_id) : []
  const docs = [
    ...billing.quotes.map((d) => ({ key: `q:${d.id}`, kind: 'quote' as const, d, label: `Devis ${d.number}`, rest: unallocated(d, billing.links, 'quote') })),
    ...billing.invoices.map((d) => ({ key: `i:${d.id}`, kind: 'invoice' as const, d, label: `${d.is_credit_note ? 'Avoir' : 'Facture'} ${d.number}`, rest: unallocated(d, billing.links, 'invoice') })),
  ].filter((x) => !billing.links.some((l) => l.task_id === task.id && (x.kind === 'quote' ? l.quote_id : l.invoice_id) === x.d.id))
    .sort((a, b) => Number(family.includes(b.d.project_id)) - Number(family.includes(a.d.project_id)))
  const [key, setKey] = useState(docs[0]?.key ?? '')
  const sel = docs.find((x) => x.key === key)
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null)
  if (docs.length === 0) return <p className="text-sm text-slate-500">Aucun devis ni facture à rattacher. Créez-en un.</p>
  return (
    <div className="space-y-3">
      <Field label="Document">
        <select className="input" value={key} onChange={(e) => { setKey(e.target.value); setAmount('') }}>
          {docs.map((x) => <option key={x.key} value={x.key}>{x.label} · {projectLabel(refs, x.d.project_id)} · reste {formatXAF(x.rest)}</option>)}
        </select>
      </Field>
      <Field label="Part HT de cette tâche (FCFA)" hint={sel && `Montant du document : ${formatXAF(sel.d.amount_ht)} HT · reste à attribuer : ${formatXAF(sel.rest)}`}>
        <input className="input" inputMode="numeric" value={amount} placeholder={sel ? String(sel.rest) : ''} onChange={(e) => setAmount(e.target.value)} />
      </Field>
      {err && <ErrorBox error={err} />}
      <Button kind="primary" className="w-full" disabled={busy || !sel} onClick={async () => {
        setBusy(true); setErr(null)
        try {
          const a = parseXaf(amount) ?? sel!.rest
          await q(supabase.from('task_billing').insert({ task_id: task.id, amount_ht: a, [sel!.kind === 'quote' ? 'quote_id' : 'invoice_id']: sel!.d.id }))
          onDone()
        } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
      }}>Rattacher</Button>
    </div>
  )
}

/** Fiche tâche : devis et factures rattachés, et ce que la tâche rapporte. */
export function TaskBillingSection({ task, refs }: { task: Task; refs: Refs | null }) {
  const { financeRead, financeWrite } = useSession()
  const billing = useAsync(async () => (financeRead ? fetchBilling() : null), [financeRead])
  const tasks = useAsync(async () => (financeWrite ? fetchTasks() : [] as Task[]), [financeWrite])
  const [sheet, setSheet] = useState<null | 'facture' | 'devis' | 'lier'>(null)
  if (!financeRead) return null
  const b = billing.data
  const done = () => { setSheet(null); billing.reload() }
  const mine = b?.links.filter((l) => l.task_id === task.id) ?? []
  const e = b ? taskEarnings(mine, b.invoices, b.quotes)[task.id] ?? { invoiced: 0, quoted: 0 } : null

  return (
    <Section title="Facturation" action={financeWrite && <div className="flex gap-1">
      <Button kind="ghost" className="!min-h-8" onClick={() => setSheet('devis')}><FileText className="size-4" />Devis</Button>
      <Button kind="ghost" className="!min-h-8" onClick={() => setSheet('facture')}><Receipt className="size-4" />Facture</Button>
    </div>}>
      {billing.loading ? <Loading /> : billing.error ? <ErrorBox error={billing.error} onRetry={billing.reload} /> : b && e && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-emerald-50 p-3 ring-1 ring-emerald-200">
              <div className="text-xs text-emerald-800">Rapporté (facturé HT)</div>
              <div className="text-lg font-semibold text-emerald-900">{formatXAF(e.invoiced)}</div>
            </div>
            <div className="rounded-xl bg-sky-50 p-3 ring-1 ring-sky-200">
              <div className="text-xs text-sky-800">Devisé HT</div>
              <div className="text-lg font-semibold text-sky-900">{formatXAF(e.quoted)}</div>
            </div>
          </div>
          {mine.length === 0 ? <p className="text-sm text-slate-500">Aucun devis ni facture rattaché à cette tâche.</p> : (
            <ul className="divide-y divide-slate-100 text-sm">
              {mine.map((l) => {
                const inv = l.invoice_id ? b.invoices.find((x) => x.id === l.invoice_id) : null
                const quo = l.quote_id ? b.quotes.find((x) => x.id === l.quote_id) : null
                const d = inv ?? quo
                if (!d) return null
                return (
                  <li key={l.id} className="flex flex-wrap items-center gap-2 py-2">
                    {inv ? (inv.is_credit_note ? <Badge tone="rose">Avoir</Badge> : <Badge tone="indigo">Facture</Badge>) : <Badge tone={QUOTE_TONE[quo!.status]}>Devis · {QUOTE_STATUS[quo!.status]}</Badge>}
                    <b>{d.number}</b><span className="text-slate-500">{fmtDate(d.issued_on)}</span>
                    <DocPdf kind={inv ? 'facture' : 'devis'} doc={d} canWrite={financeWrite} onChange={billing.reload} />
                    <span className="ml-auto text-right">{inv?.is_credit_note ? '−' : ''}{formatXAF(l.amount_ht)}<span className="block text-xs text-slate-500">sur {formatXAF(d.amount_ht)} HT</span></span>
                    {financeWrite && <button aria-label="Détacher" title="Détacher de la tâche" className="tap rounded-lg text-slate-400 hover:text-rose-600"
                      onClick={async () => { if (confirm('Détacher ce document de la tâche ? Le document est conservé.')) { await q(supabase.from('task_billing').delete().eq('id', l.id)); billing.reload() } }}>
                      <Trash2 className="size-4" /></button>}
                  </li>
                )
              })}
            </ul>
          )}
          {financeWrite && <Button className="w-full" onClick={() => setSheet('lier')}><Link2 className="size-4" />Rattacher un devis ou une facture existant</Button>}
        </>
      )}
      {refs && b && (
        <>
          <Sheet open={sheet === 'devis' || sheet === 'facture'} onClose={() => setSheet(null)} title={sheet === 'devis' ? 'Nouveau devis' : 'Nouvelle facture'}>
            {(sheet === 'devis' || sheet === 'facture') && <DocForm key={sheet} kind={sheet} refs={refs} tasks={tasks.data ?? [task]} initialProjectId={task.project_id} initialTaskIds={[task.id]} onDone={done} />}
          </Sheet>
          <Sheet open={sheet === 'lier'} onClose={() => setSheet(null)} title="Rattacher un document">
            {sheet === 'lier' && <AttachForm task={task} billing={b} refs={refs} onDone={done} />}
          </Sheet>
        </>
      )}
    </Section>
  )
}
