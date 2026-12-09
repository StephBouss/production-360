import { useMemo, useState } from 'react'
import { useAsync } from '../lib/useAsync'
import { fetchTasks, updateTask } from '../lib/api'
import { useSession } from '../lib/session'
import { OPEN_STATUSES as ACTIONABLE_FOR_MATRIX, QUADRANTS, quadrant, suggestUrgency, type Quadrant } from '../lib/metrics'
import type { Task } from '../lib/types'
import { Badge, Empty, ErrorBox, Loading, PageHeader, Segmented, StatusBadge, cx, fmtDate } from '../components/ui'

const ORDER: Quadrant[] = ['Q1', 'Q2', 'Q3', 'Q4']
const TONE: Record<Quadrant, string> = {
  Q1: 'border-rose-200 bg-rose-50/60', Q2: 'border-emerald-200 bg-emerald-50/60', Q3: 'border-yellow-300 bg-yellow-50/70',
  Q4: 'border-slate-200 bg-slate-100/60', A_QUALIFIER: 'border-dashed border-slate-300 bg-slate-50/50',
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

  const Column = ({ q, wide }: { q: Quadrant; wide?: boolean }) => (
    <div className={cx('h-full rounded-2xl border p-3', TONE[q])}>
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <div>
          <h2 className="font-semibold text-slate-900">{q !== 'A_QUALIFIER' && `${q} · `}{QUADRANTS[q].title}</h2>
          <p className="text-xs text-slate-600">{QUADRANTS[q].action}</p>
        </div>
        <span className="text-sm font-semibold text-slate-600">{groups[q].length}</span>
      </div>
      <div className={cx(wide ? 'grid gap-2 md:grid-cols-2 xl:grid-cols-3' : 'space-y-2')}>
        {groups[q].length === 0 && <p className="col-span-full py-4 text-center text-sm text-slate-500">{q === 'A_QUALIFIER' ? 'Toutes les tâches sont classées.' : 'Aucune tâche'}</p>}
        {groups[q].map((t) => <MatrixCard key={t.id} t={t} th={th} onQualify={qualify} />)}
      </div>
    </div>
  )

  return (
    <div>
      <PageHeader title="Priorités" subtitle={`Matrice d’Eisenhower — urgence suggérée si l’échéance est à moins de ${th} h. Aucune tâche n’est déléguée ni supprimée automatiquement.`}
        actions={isManager ? <Segmented value={scope} onChange={setScope} options={[{ value: 'moi', label: 'Mes tâches' }, { value: 'equipe', label: 'Équipe' }]} /> : undefined} />

      {/* Mobile : onglets */}
      <div className="md:hidden">
        <div className="no-scrollbar -mx-4 mb-3 flex gap-2 overflow-x-auto px-4">
          {[...ORDER, 'A_QUALIFIER' as Quadrant].map((q) => (
            <button key={q} onClick={() => setTab(q)} aria-pressed={tab === q}
              className={cx('min-h-11 shrink-0 rounded-xl border px-3 text-sm font-semibold', tab === q ? 'border-brand-500 bg-brand-500 text-white' : 'border-slate-200 bg-white/80 text-slate-700')}>
              {q === 'A_QUALIFIER' ? 'À qualifier' : q} <span className="opacity-70">({groups[q].length})</span>
            </button>
          ))}
        </div>
        <Column q={tab} />
      </div>

      {/* Ordinateur : matrice 2 × 2 */}
      <div className="hidden space-y-4 md:block">
        <div className="grid grid-cols-[auto_1fr_1fr] gap-x-4 gap-y-3">
          <span />
          <span className="text-center text-xs font-semibold uppercase tracking-wider text-slate-400">Urgent</span>
          <span className="text-center text-xs font-semibold uppercase tracking-wider text-slate-400">Non urgent</span>
          <span className="flex items-center justify-center text-xs font-semibold uppercase tracking-wider text-slate-400 [writing-mode:vertical-rl] rotate-180">Important</span>
          <Column q="Q1" /><Column q="Q2" />
          <span className="flex items-center justify-center text-xs font-semibold uppercase tracking-wider text-slate-400 [writing-mode:vertical-rl] rotate-180">Peu important</span>
          <Column q="Q3" /><Column q="Q4" />
        </div>
        <div className="pl-8"><Column q="A_QUALIFIER" wide /></div>
      </div>
      {Object.values(groups).every((g) => g.length === 0) && <div className="mt-4"><Empty title="Aucune tâche active" hint="Les tâches livrées, suspendues ou annulées n’apparaissent pas ici." /></div>}
    </div>
  )
}

function MatrixCard({ t, th, onQualify }: { t: Task; th: number; onQualify: (t: Task, p: Partial<Task>) => void }) {
  const sugg = suggestUrgency(t, new Date(), th)
  const due = t.due_revised ?? t.due_initial
  return (
    <div className="glass rounded-xl p-3">
      <a href={`#/taches/${t.id}`} className="block font-semibold leading-snug">{t.title}</a>
      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
        <StatusBadge s={t.status} />{due && <span>{fmtDate(due, true)}</span>}
        {!t.urgency && sugg && <Badge tone="sky">Urgence suggérée</Badge>}{t.blocked && <Badge tone="rose">Bloquée</Badge>}
      </div>
      <div className="mt-2 grid grid-cols-2 gap-1.5">
        <select className="input !py-1.5 text-xs" aria-label="Urgence" value={t.urgency ?? ''} onChange={(e) => onQualify(t, { urgency: (e.target.value || null) as any })}>
          <option value="">Urgence : auto</option><option value="urgent">Urgente</option><option value="non_urgent">Non urgente</option>
        </select>
        <select className="input !py-1.5 text-xs" aria-label="Importance" value={t.importance ?? ''} onChange={(e) => onQualify(t, { importance: (e.target.value || null) as any })}>
          <option value="">Importance ?</option><option value="important">Importante</option><option value="peu_important">Peu importante</option>
        </select>
      </div>
    </div>
  )
}
