import { supabase, q } from './supabase'
import type { Client, Deliverable, Project, ServiceLine, ServiceType, Task } from './types'
import type { StatusEvent } from './metrics'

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
export const projectLabel = (r: Refs | null, id: string | null) => {
  if (!r || !id) return null
  const p = r.projects.find((x) => x.id === id)
  if (!p) return null
  const c = r.clients.find((x) => x.id === p.client_id)
  return c ? `${c.name} · ${p.name}` : p.name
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
