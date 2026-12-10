import { supabase, q } from './supabase'
import type { Client, Deliverable, Project, ServiceLine, ServiceType, Task } from './types'
import type { StatusEvent, BillingLink, InvoiceDoc, QuoteDoc } from './metrics'

export const fetchTasks = () => q(supabase.from('tasks').select('*').order('created_at', { ascending: false })) as Promise<Task[]>
export const fetchReturns = () => q(supabase.from('task_returns').select('task_id, cause, at')) as Promise<{ task_id: string; cause: any; at: string }[]>

export interface Refs { clients: Client[]; projects: Project[]; lines: ServiceLine[]; types: ServiceType[]; deliverables: Deliverable[] }
export async function fetchRefs(): Promise<Refs> {
  const [clients, projects, lines, types, deliverables] = await Promise.all([
    q(supabase.from('clients').select('*').order('name')),
    q(supabase.from('projects').select('*').order('name')),
    q(supabase.from('service_lines').select('*').order('created_at')),
    q(supabase.from('service_types').select('*').order('position')),
    q(supabase.from('deliverables').select('*').order('created_at')),
  ])
  return { clients, projects, lines, types, deliverables } as Refs
}
/** Client et, s'il y en a un, projet ou campagne de la tâche. */
export const taskOrigin = (r: Refs | null, t: { project_id: string | null; client_id?: string | null; is_internal?: boolean }) =>
  projectLabel(r, t.project_id) ?? r?.clients.find((c) => c.id === t.client_id)?.name ?? (t.is_internal ? 'Travail interne' : 'Sans client')

export const projectLabel = (r: Refs | null, id: string | null) => {
  if (!r || !id) return null
  const p = r.projects.find((x) => x.id === id)
  if (!p) return null
  const c = r.clients.find((x) => x.id === p.client_id)
  const parent = p.parent_id ? r.projects.find((x) => x.id === p.parent_id) : null
  const name = p.kind === 'campagne' && !/^campagne\b/i.test(p.name) ? `Campagne ${p.name}` : parent ? `${parent.name} › ${p.name}` : p.name
  return c ? `${c.name} · ${name}` : name
}

export async function updateTask(id: string, patch: Partial<Task>) {
  return q(supabase.from('tasks').update(patch).eq('id', id).select().single()) as Promise<Task>
}

/** Valeur d'un <input type="datetime-local"> (heure locale de l'appareil) → ISO UTC. */
export const localInputToIso = (v: string) => (v ? new Date(v).toISOString() : null)
export const isoToLocalInput = (s: string | null) => {
  if (!s) return ''
  const d = new Date(s); const off = d.getTimezoneOffset() * 60000
  return new Date(d.getTime() - off).toISOString().slice(0, 16)
}

/** Historique des changements de statut, groupé par tâche (sert aux chronomètres par étape). */
export async function fetchStatusEvents(): Promise<Record<string, StatusEvent[]>> {
  const out: Record<string, StatusEvent[]> = {}
  const page = 1000
  for (let from = 0; ; from += page) {
    const rows = await q(supabase.from('task_events').select('task_id, kind, at, data')
      .eq('kind', 'statut').order('at').order('id').range(from, from + page - 1)) as any[]
    for (const r of rows) (out[r.task_id] ??= []).push(r)
    if (rows.length < page) break
  }
  return out
}

/** Factures, devis et leurs rattachements aux tâches (profils avec droit de lecture financière). */
export interface Billing { invoices: InvoiceDoc[]; quotes: QuoteDoc[]; links: BillingLink[] }
export async function fetchBilling(): Promise<Billing> {
  const [invoices, quotes, links] = await Promise.all([
    q(supabase.from('invoices').select('*').order('issued_on', { ascending: false })),
    q(supabase.from('quotes').select('*').order('issued_on', { ascending: false })),
    q(supabase.from('task_billing').select('*')),
  ])
  const num = (x: any) => ({ ...x, amount_ht: Number(x.amount_ht), tax_amount: x.tax_amount === undefined ? undefined : Number(x.tax_amount) })
  return { invoices: (invoices ?? []).map(num), quotes: (quotes ?? []).map(num), links: (links ?? []).map((l: any) => ({ ...l, amount_ht: Number(l.amount_ht) })) } as Billing
}

/** Supprime une ligne après confirmation. Renvoie false si l'utilisateur annule.
 *  Lève une erreur lisible si les droits manquent ou si des éléments y sont encore rattachés. */
export async function removeRow(table: string, id: string, what: string, opts: { linked?: string; files?: { bucket: string; path: string | null | undefined }[] } = {}) {
  if (!confirm(`Supprimer définitivement ${what} ? Cette action est irréversible.`)) return false
  try {
    const gone = await q(supabase.from(table).delete().eq('id', id).select('id')) as any[]
    if (!gone.length) throw new Error('Suppression refusée : vos droits ne le permettent pas.')
  } catch (e: any) {
    if (/foreign key|23503/i.test(e.message)) throw new Error(`Impossible de supprimer ${what} : ${opts.linked ?? 'des éléments y sont encore rattachés'}. Supprimez-les d’abord.`)
    throw e
  }
  for (const f of opts.files ?? []) if (f.path) await supabase.storage.from(f.bucket).remove([f.path])
  return true
}
