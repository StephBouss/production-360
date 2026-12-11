import { useMemo, useState } from 'react'
import { useAsync } from '../lib/useAsync'
import { fetchTasks, updateTask } from '../lib/api'
import { useSession } from '../lib/session'
import { OPEN_STATUSES as ACTIONABLE_FOR_MATRIX, QUADRANTS, STATUS_LABEL, quadrant, type Quadrant } from '../lib/metrics'
import type { Task } from '../lib/types'
import { Empty, ErrorBox, Loading, PageHeader, Segmented, cx, fmtDate } from '../components/ui'
import { QUAD_COLOR, STATUS_DOT } from '../components/MonthGrid'

const ORDER: Quadrant[] = ['Q1', 'Q2', 'Q3', 'Q4']
const PLACE: Record<Exclude<Quadrant, 'A_QUALIFIER'>, Partial<Task>> = {
  Q1: { urgency: 'urgent', importance: 'important' }, Q2: { urgency: 'non_urgent', importance: 'important' },
  Q3: { urgency: 'urgent', importance: 'peu_important' }, Q4: { urgency: 'non_urgent', importance: 'peu_important' },
}

export default function Priorities() {
  const { profile, isManager, settings } = useSession()
  const tasks = useAsync(fetchTasks, [])
  const [scope, setScope] = useState<'moi' | 'equipe'>('moi')
  const [tab, setTab] = useState<Quadrant>('Q1')
  const th = settings?.urgency_threshold_hours ?? 48
  const now = new Date()

  const groups = useMemo(() => {
    const g: Record<Quadrant, Task[]> = { Q1: [], Q2: [], Q3: [], Q4: [], A_QUALIFIER: [] }
    ;(tasks.data ?? [])
      .filter((t) => ACTIONABLE_FOR_MATRIX.includes(t.status) && (scope === 'equipe' || t.assignee_id === profile!.id))
      .forEach((t) => g[quadrant(t, now, th)].push(t))
    Object.values(g).forEach((l) => l.sort((a, b) => +new Date(a.due_revised ?? a.due_initial ?? 8.64e15) - +new Date(b.due_revised ?? b.due_initial ?? 8.64e15)))
    return g
  }, [tasks.data, scope, th])

  async function qualify(t: Task, patch: Partial<Task>) {
    try { const u = await updateTask(t.id, patch); tasks.setData((tasks.data ?? []).map((x) => (x.id === u.id ? u : x))) }
    catch (e: any) { alert(e.message) }
  }

  if (tasks.error) return <ErrorBox error={tasks.error} onRetry={tasks.reload} />
  if (!tasks.data) return <Loading />

  const Column = ({ q }: { q: Quadrant }) => (
    <section className="surface flex h-full flex-col rounded-xl">
      <header className="flex items-center gap-2 border-b border-line px-4 py-3">
        <span className={cx('size-2 rounded-full', QUAD_COLOR[q])} />
        <h2 className="text-sm font-semibold text-slate-900">{QUADRANTS[q].title}</h2>
        <span className="text-xs text-slate-400">{QUADRANTS[q].action}</span>
        <span className="ml-auto text-xs font-medium tabular-nums text-slate-500">{groups[q].length}</span>
      </header>
      {groups[q].length === 0
        ? <p className="flex-1 px-4 py-6 text-center text-xs text-slate-400">Aucune tâche</p>
        : <ul className="divide-y divide-line">{groups[q].map((t) => <Line key={t.id} t={t} q={q} onQualify={qualify} />)}</ul>}
    </section>
  )

  return (
    <div>
      <PageHeader title="Priorités" subtitle="Urgence et importance de vos tâches en cours."
        actions={isManager ? <Segmented value={scope} onChange={setScope} options={[{ value: 'moi', label: 'Mes tâches' }, { value: 'equipe', label: 'Équipe' }]} /> : undefined} />

      {groups.A_QUALIFIER.length > 0 && (
        <div className="mb-4"><Column q="A_QUALIFIER" /></div>
      )}

      {/* Mobile : onglets */}
      <div className="md:hidden">
        <div className="no-scrollbar -mx-4 mb-3 flex gap-1.5 overflow-x-auto px-4">
          {ORDER.map((q) => (
            <button key={q} onClick={() => setTab(q)} aria-pressed={tab === q}
              className={cx('flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm', tab === q ? 'bg-white font-semibold text-slate-900 shadow-sm ring-1 ring-line' : 'text-slate-500')}>
              <span className={cx('size-2 rounded-full', QUAD_COLOR[q])} />{q}<span className="text-xs text-slate-400">{groups[q].length}</span>
            </button>
          ))}
        </div>
        <Column q={tab} />
      </div>

      {/* Ordinateur : matrice 2 × 2 */}
      <div className="hidden grid-cols-[1.25rem_1fr_1fr] gap-3 md:grid">
        <span />
        <span className="text-center text-[11px] text-slate-400">Urgent</span>
        <span className="text-center text-[11px] text-slate-400">Non urgent</span>
        <span className="flex items-center justify-center text-[11px] text-slate-400 [writing-mode:vertical-rl] rotate-180">Important</span>
        <Column q="Q1" /><Column q="Q2" />
        <span className="flex items-center justify-center text-[11px] text-slate-400 [writing-mode:vertical-rl] rotate-180">Peu important</span>
        <Column q="Q3" /><Column q="Q4" />
      </div>
      {Object.values(groups).every((g) => g.length === 0) && <div className="mt-4"><Empty title="Aucune tâche active" hint="Les tâches clôturées, suspendues ou annulées n’apparaissent pas ici." /></div>}
    </div>
  )
}

function Line({ t, q, onQualify }: { t: Task; q: Quadrant; onQualify: (t: Task, p: Partial<Task>) => void }) {
  const due = t.due_revised ?? t.due_initial
  const late = !!due && new Date(due) < new Date()
  return (
    <li className="group relative flex items-center gap-3 px-4 py-2.5 hover:bg-slate-50">
      <span className={cx('size-1.5 shrink-0 rounded-full', STATUS_DOT[t.status])} title={STATUS_LABEL[t.status]} />
      <a href={`#/taches/${t.id}`} className="min-w-0 flex-1 truncate text-sm text-slate-800 after:absolute after:inset-0">{t.title}</a>
      {t.blocked && <span className="shrink-0 text-xs text-rose-600">Bloquée</span>}
      {due && <span className={cx('shrink-0 text-xs tabular-nums', late ? 'text-rose-600' : 'text-slate-400')}>{fmtDate(due)}</span>}
      <label className="relative z-10 shrink-0 cursor-pointer rounded-md px-1.5 py-0.5 text-xs text-slate-400 opacity-100 hover:bg-slate-100 hover:text-slate-700 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100">
        Classer ▾
        <select aria-label={`Classer « ${t.title} »`} className="absolute inset-0 cursor-pointer opacity-0"
          value={q === 'A_QUALIFIER' ? '' : q}
          onChange={(e) => onQualify(t, e.target.value === 'auto' ? { urgency: null, importance: t.importance } : PLACE[e.target.value as keyof typeof PLACE])}>
          {q === 'A_QUALIFIER' && <option value="" disabled>Classer…</option>}
          {ORDER.map((x) => <option key={x} value={x}>{x} · {QUADRANTS[x].title}</option>)}
          <option value="auto">Urgence automatique (selon l’échéance)</option>
        </select>
      </label>
    </li>
  )
}
