import { useMemo, useState } from 'react'
import { Plus, Search, ChevronLeft, ChevronRight } from 'lucide-react'
import { useAsync } from '../lib/useAsync'
import { fetchRefs, fetchStatusEvents, fetchTasks, updateTask } from '../lib/api'
import { useSession } from '../lib/session'
import { STATUS_LABEL, OPEN_STATUSES, quadrant, isLate, localDateKey, effectiveDue, type TaskStatus, type Quadrant } from '../lib/metrics'
import type { Task } from '../lib/types'
import { Button, Empty, ErrorBox, Loading, PageHeader, Segmented, cx } from '../components/ui'
import { GlobalChronos, QuickCreate, TaskCard, taskMatches } from '../components/TaskBits'

type View = 'liste' | 'kanban' | 'calendrier'

export default function Tasks() {
  const { profile, profiles, isManager, settings } = useSession()
  const tasks = useAsync(fetchTasks, [])
  const refs = useAsync(fetchRefs, [])
  const events = useAsync(fetchStatusEvents, [])
  const [view, setView] = useState<View>('liste')
  const [search, setSearch] = useState('')
  const [who, setWho] = useState<string>(isManager ? 'all' : profile!.id)
  const [status, setStatus] = useState<'ouvertes' | 'toutes' | TaskStatus>('ouvertes')
  const [quad, setQuad] = useState<'all' | Quadrant>('all')
  const [special, setSpecial] = useState<'all' | 'retard' | 'bloquees'>('all')
  const [creating, setCreating] = useState(false)

  const now = new Date()
  const list = useMemo(() => (tasks.data ?? []).filter((t) =>
    (search === '' || taskMatches(t, search)) &&
    (who === 'all' || t.assignee_id === who) &&
    (status === 'toutes' || (status === 'ouvertes' ? OPEN_STATUSES.includes(t.status) : t.status === status)) &&
    (quad === 'all' || quadrant(t, now, settings?.urgency_threshold_hours) === quad) &&
    (special === 'all' || (special === 'retard' ? isLate(t, now) : t.blocked))
  ), [tasks.data, search, who, status, quad, special])

  return (
    <div>
      <PageHeader title="Tâches" subtitle="Demandes, prestations et travaux internes."
        actions={<Button kind="primary" onClick={() => setCreating(true)}><Plus className="size-4" />Nouvelle tâche</Button>} />

      <div className="surface mb-4 space-y-3 rounded-xl p-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <input className="input !pl-9" placeholder="Rechercher une tâche…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Rechercher" />
          </label>
          <Segmented value={view} onChange={setView} options={[{ value: 'liste', label: 'Liste' }, { value: 'kanban', label: 'Kanban' }, { value: 'calendrier', label: 'Calendrier' }]} />
        </div>
        <div className="no-scrollbar flex gap-2 overflow-x-auto">
          {isManager && (
            <select className="input !w-auto !py-2 text-sm" value={who} onChange={(e) => setWho(e.target.value)} aria-label="Personne">
              <option value="all">Toute l’équipe</option>
              <option value={profile!.id}>Mes tâches</option>
              {profiles.filter((p) => p.id !== profile!.id && p.active).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
            </select>
          )}
          <select className="input !w-auto !py-2 text-sm" value={status} onChange={(e) => setStatus(e.target.value as any)} aria-label="Statut">
            <option value="ouvertes">Ouvertes</option><option value="toutes">Tous statuts</option>
            {(Object.keys(STATUS_LABEL) as TaskStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
          <select className="input !w-auto !py-2 text-sm" value={quad} onChange={(e) => setQuad(e.target.value as any)} aria-label="Priorité">
            <option value="all">Toutes priorités</option><option value="Q1">Q1 · Urgent & important</option><option value="Q2">Q2 · Planifier</option>
            <option value="Q3">Q3 · Déléguer / négocier</option><option value="Q4">Q4 · Réexaminer</option><option value="A_QUALIFIER">À qualifier</option>
          </select>
          <select className="input !w-auto !py-2 text-sm" value={special} onChange={(e) => setSpecial(e.target.value as any)} aria-label="Alerte">
            <option value="all">Sans filtre d’alerte</option><option value="retard">En retard</option><option value="bloquees">Bloquées</option>
          </select>
        </div>
      </div>

      {events.data && list.length > 0 && <GlobalChronos tasks={list} events={events.data} />}

      {tasks.error ? <ErrorBox error={tasks.error} onRetry={tasks.reload} /> : tasks.loading && !tasks.data ? <Loading /> :
        list.length === 0 ? <Empty title="Aucune tâche" hint="Aucune tâche ne correspond à ces filtres." action={<Button kind="primary" onClick={() => setCreating(true)}>Créer une tâche</Button>} /> :
        view === 'liste' ? (
          <div className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">{list.map((t) => <TaskCard key={t.id} t={t} refs={refs.data} events={events.data?.[t.id] ?? (events.data ? [] : undefined)} />)}</div>
        ) : view === 'kanban' ? <Kanban tasks={list} onMove={async (t, s) => {
          try { const u = await updateTask(t.id, { status: s }); tasks.setData((tasks.data ?? []).map((x) => (x.id === u.id ? u : x))); events.reload() }
          catch (e: any) { alert(e.message) }
        }} /> : <Calendar tasks={list} />}

      <QuickCreate open={creating} onClose={() => setCreating(false)} refs={refs.data} onCreated={(t) => tasks.setData([t, ...(tasks.data ?? [])])} />
    </div>
  )
}

const KANBAN: TaskStatus[] = ['a_planifier', 'a_faire', 'en_cours', 'en_validation', 'a_corriger', 'en_attente_client', 'chez_fournisseur', 'livree']
function Kanban({ tasks, onMove }: { tasks: Task[]; onMove: (t: Task, s: TaskStatus) => void }) {
  // Changement de statut via un sélecteur : fiable au doigt (pas de glisser-déposer). Les règles (livraison, validation) restent appliquées par le serveur.
  return (
    <div className="no-scrollbar -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2">
      {KANBAN.map((s) => {
        const col = tasks.filter((t) => t.status === s)
        return (
          <div key={s} className="w-[78vw] max-w-[290px] shrink-0 snap-start rounded-2xl bg-slate-200/40 p-2.5">
            <div className="mb-2 flex items-center justify-between px-1 text-sm font-semibold text-slate-700">{STATUS_LABEL[s]}<span className="text-xs text-slate-500">{col.length}</span></div>
            <div className="space-y-2">
              {col.map((t) => (
                <div key={t.id} className="surface rounded-xl p-3">
                  <a href={`#/taches/${t.id}`} className="block text-sm font-semibold leading-snug">{t.title}</a>
                  {effectiveDue(t) && <div className="mt-1 text-xs text-slate-500">Échéance {new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: 'short' }).format(effectiveDue(t)!)}</div>}
                  <select aria-label="Changer le statut" className="input mt-2 !py-1.5 text-xs" value={t.status} onChange={(e) => onMove(t, e.target.value as TaskStatus)}>
                    {(Object.keys(STATUS_LABEL) as TaskStatus[]).map((x) => <option key={x} value={x}>{STATUS_LABEL[x]}</option>)}
                  </select>
                </div>
              ))}
              {col.length === 0 && <p className="px-1 py-3 text-xs text-slate-400">Vide</p>}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function Calendar({ tasks }: { tasks: Task[] }) {
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1) })
  const [day, setDay] = useState<string | null>(localDateKey(new Date()))
  const byDay = useMemo(() => {
    const m = new Map<string, Task[]>()
    tasks.forEach((t) => { const d = effectiveDue(t); if (d) { const k = localDateKey(d); m.set(k, [...(m.get(k) ?? []), t]) } })
    return m
  }, [tasks])
  const first = (month.getDay() + 6) % 7 // lundi = 0
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const key = (d: number) => `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  const today = localDateKey(new Date())
  const undated = tasks.filter((t) => !effectiveDue(t)).length
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
      <div className="surface rounded-xl p-3">
        <div className="mb-2 flex items-center justify-between">
          <button aria-label="Mois précédent" className="tap flex items-center justify-center rounded-lg hover:bg-white" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft className="size-5" /></button>
          <div className="font-semibold capitalize">{new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' }).format(month)}</div>
          <button aria-label="Mois suivant" className="tap flex items-center justify-center rounded-lg hover:bg-white" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight className="size-5" /></button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-slate-400">{['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d, i) => <div key={i}>{d}</div>)}</div>
        <div className="mt-1 grid grid-cols-7 gap-1">
          {Array.from({ length: first }).map((_, i) => <div key={'e' + i} />)}
          {Array.from({ length: days }).map((_, i) => {
            const k = key(i + 1), n = byDay.get(k)?.length ?? 0
            return (
              <button key={k} onClick={() => setDay(k)} aria-label={`${i + 1} : ${n} tâche(s)`}
                className={cx('flex aspect-square flex-col items-center justify-center rounded-xl text-sm transition', day === k ? 'bg-brand-500 text-white' : k === today ? 'bg-brand-50 font-semibold text-brand-700' : 'hover:bg-white')}>
                {i + 1}
                {n > 0 && <span className={cx('mt-0.5 rounded-full px-1.5 text-[10px] font-bold', day === k ? 'bg-white/30' : 'bg-brand-100 text-brand-700')}>{n}</span>}
              </button>
            )
          })}
        </div>
        {undated > 0 && <p className="mt-2 text-xs text-slate-500">{undated} tâche(s) sans échéance n’apparaissent pas dans le calendrier.</p>}
      </div>
      <div className="space-y-2">
        <h3 className="px-1 text-sm font-semibold text-slate-600">{day ? new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(day + 'T12:00:00')) : 'Choisissez un jour'}</h3>
        {(day && byDay.get(day)?.length) ? byDay.get(day)!.map((t) => <TaskCard key={t.id} t={t} refs={null} compact />) : <Empty title="Rien à cette date" />}
      </div>
    </div>
  )
}
