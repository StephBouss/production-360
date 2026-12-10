import { useMemo, useState } from 'react'
import { ChevronDown, Plus, Search } from 'lucide-react'
import { useAsync } from '../lib/useAsync'
import { fetchRefs, fetchStatusEvents, fetchTasks, taskOrigin, updateTask, type Refs } from '../lib/api'
import { holidayMap } from '../lib/holidays'
import { DayAgenda, MonthGrid, QUAD_COLOR, STATUS_DOT, ymOf } from '../components/MonthGrid'
import { useSession, nameOf } from '../lib/session'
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
        ) : view === 'kanban' ? <Kanban tasks={list} refs={refs.data} onMove={async (t, s) => {
          try { const u = await updateTask(t.id, { status: s }); tasks.setData((tasks.data ?? []).map((x) => (x.id === u.id ? u : x))); events.reload() }
          catch (e: any) { alert(e.message) }
        }} /> : <Calendar tasks={list} />}

      <QuickCreate open={creating} onClose={() => setCreating(false)} refs={refs.data} onCreated={(t) => tasks.setData([t, ...(tasks.data ?? [])])} />
    </div>
  )
}

const KANBAN: TaskStatus[] = ['a_planifier', 'a_faire', 'en_cours', 'en_validation', 'a_corriger', 'en_attente_client', 'chez_fournisseur', 'livree']
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'
const shortDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' })

function Kanban({ tasks, refs, onMove }: { tasks: Task[]; refs: Refs | null; onMove: (t: Task, s: TaskStatus) => void }) {
  // Changement de statut via un sélecteur natif : fiable au doigt (pas de glisser-déposer). Les règles (livraison, validation) restent appliquées par le serveur.
  const { profiles, settings } = useSession()
  const th = settings?.urgency_threshold_hours ?? 48
  const now = new Date()
  return (
    <div className="no-scrollbar -mx-4 flex snap-x items-start gap-3 overflow-x-auto px-4 pb-3 md:mx-0 md:px-0">
      {KANBAN.map((s) => {
        const col = tasks.filter((t) => t.status === s)
        return (
          <section key={s} aria-label={STATUS_LABEL[s]} className="flex w-[80vw] max-w-[272px] shrink-0 snap-start flex-col rounded-xl bg-slate-100/70 md:w-[256px]">
            <header className="flex items-center gap-2 px-3 pb-2 pt-3">
              <span className={cx('size-2 rounded-full', STATUS_DOT[s])} />
              <h3 className="text-[13px] font-semibold text-slate-700">{STATUS_LABEL[s]}</h3>
              <span className="num ml-auto rounded-full bg-white px-1.5 text-[11px] font-medium text-slate-500 ring-1 ring-line">{col.length}</span>
            </header>
            <div className="flex flex-col gap-1.5 px-1.5 pb-1.5">
              {col.map((t) => {
                const due = effectiveDue(t), late = isLate(t, now), q = quadrant(t, now, th)
                const who = nameOf(profiles, t.assignee_id)
                return (
                  <article key={t.id} className="group relative rounded-lg border border-line bg-white p-2.5 transition-colors hover:border-slate-300">
                    <a href={`#/taches/${t.id}`} className="line-clamp-2 text-[13px] font-medium leading-snug text-slate-900 after:absolute after:inset-0">{t.title}</a>
                    <p className="mt-0.5 truncate text-xs text-slate-500">{taskOrigin(refs, t)}</p>
                    <div className="mt-2 flex items-center gap-2 text-[11px] text-slate-500">
                      <span className="inline-flex items-center gap-1" title={q === 'A_QUALIFIER' ? 'À qualifier' : q}><span className={cx('size-1.5 rounded-full', QUAD_COLOR[q])} />{q === 'A_QUALIFIER' ? '—' : q}</span>
                      {due && <span className={cx('num', late && 'font-medium text-rose-600')}>{shortDate.format(due)}</span>}
                      {t.blocked && <span className="font-medium text-rose-600">Bloquée</span>}
                      <label className="relative z-10 ml-auto inline-flex min-h-7 cursor-pointer items-center gap-0.5 rounded-md px-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800">
                        Déplacer<ChevronDown className="size-3" />
                        <select aria-label={`Changer le statut de « ${t.title} »`} className="absolute inset-0 cursor-pointer opacity-0" value={t.status} onChange={(e) => onMove(t, e.target.value as TaskStatus)}>
                          {(Object.keys(STATUS_LABEL) as TaskStatus[]).map((x) => <option key={x} value={x}>{STATUS_LABEL[x]}</option>)}
                        </select>
                      </label>
                      <span title={who} className="flex size-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[10px] font-semibold text-slate-600">{initials(who)}</span>
                    </div>
                  </article>
                )
              })}
              {col.length === 0 && <p className="rounded-lg border border-dashed border-slate-300/80 px-3 py-4 text-center text-xs text-slate-400">Aucune tâche</p>}
            </div>
          </section>
        )
      })}
    </div>
  )
}

function Calendar({ tasks }: { tasks: Task[] }) {
  const today = localDateKey(new Date())
  const [ym, setYm] = useState(() => ymOf(today))
  const [day, setDay] = useState<string | null>(today)
  const holidays = useMemo(() => holidayMap([ym.y - 1, ym.y, ym.y + 1]), [ym.y])
  const byDay = useMemo(() => {
    const m = new Map<string, Task[]>()
    tasks.forEach((t) => { const d = effectiveDue(t); if (d) { const k = localDateKey(d); m.set(k, [...(m.get(k) ?? []), t]) } })
    return m
  }, [tasks])
  const undated = tasks.filter((t) => !effectiveDue(t)).length
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[1fr_320px]">
      <div>
        <MonthGrid ym={ym} onYm={setYm} today={today} selected={day} onSelect={(k) => { setDay(k); if (!k.startsWith(`${ym.y}-${String(ym.m).padStart(2, '0')}`)) setYm(ymOf(k)) }} byDay={byDay} holidays={holidays} />
        {undated > 0 && <p className="mt-2 px-1 text-xs text-slate-500">{undated} tâche{undated > 1 ? 's' : ''} sans échéance n’apparai{undated > 1 ? 'ssent' : 't'} pas dans le calendrier.</p>}
      </div>
      <DayAgenda day={day} tasks={day ? byDay.get(day) ?? [] : []} />
    </div>
  )
}
