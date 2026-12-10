import { useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import { useAsync } from '../lib/useAsync'
import { fetchRefs, fetchTasks } from '../lib/api'
import { useSession } from '../lib/session'
import { localDateKey, OPEN_STATUSES, quadrant, isLate, type Quadrant } from '../lib/metrics'
import { holidayMap } from '../lib/holidays'
import type { Task } from '../lib/types'
import { Badge, Button, Empty, ErrorBox, Loading, PageHeader, QuadrantBadge, Section, Segmented, fmtDate } from '../components/ui'
import { QuickCreate } from '../components/TaskBits'
import { DayAgenda, MONTHS, MonthGrid, ymOf } from '../components/MonthGrid'

const pad = (n: number) => String(n).padStart(2, '0')
const dueKey = (t: Task) => { const d = t.due_revised ?? t.due_initial; return d ? localDateKey(new Date(d)) : null }

export default function Calendar() {
  const { profile, isManager, settings } = useSession()
  const th = settings?.urgency_threshold_hours ?? 48
  const now = new Date()
  const today = localDateKey(now)
  const [ym, setYm] = useState(() => ymOf(today))
  const [selected, setSelected] = useState<string>(today)
  const [scope, setScope] = useState<'moi' | 'equipe'>('moi')
  const [creating, setCreating] = useState(false)
  const tasks = useAsync(fetchTasks, [])
  const refs = useAsync(fetchRefs, [])
  const holidays = useMemo(() => holidayMap([ym.y - 1, ym.y, ym.y + 1]), [ym.y])

  const open = useMemo(() => (tasks.data ?? []).filter((t) => OPEN_STATUSES.includes(t.status) && (scope === 'equipe' || t.assignee_id === profile!.id)), [tasks.data, scope])
  const byDay = useMemo(() => {
    const m = new Map<string, Task[]>()
    open.forEach((t) => { const k = dueKey(t); if (k) m.set(k, [...(m.get(k) ?? []), t]) })
    const rank: Record<Quadrant, number> = { Q1: 0, Q2: 1, A_QUALIFIER: 2, Q3: 3, Q4: 4 }
    m.forEach((l) => l.sort((a, b) => rank[quadrant(a, now, th)] - rank[quadrant(b, now, th)]))
    return m
  }, [open, th])
  const noDue = open.filter((t) => !dueKey(t))

  if (tasks.error) return <ErrorBox error={tasks.error} onRetry={tasks.reload} />
  if (!tasks.data) return <Loading />

  const monthHolidays = [...holidays.entries()].filter(([k]) => k.startsWith(`${ym.y}-${pad(ym.m)}`)).flatMap(([, h]) => h)
  const dayTasks = byDay.get(selected) ?? []
  const dayHolidays = holidays.get(selected) ?? []
  const lateCount = open.filter((t) => isLate(t, now)).length

  return (
    <div className="space-y-4">
      <PageHeader title="Calendrier" subtitle="Tâches à faire classées par échéance, avec les jours fériés du Gabon."
        actions={<>
          {isManager && <Segmented value={scope} onChange={setScope} options={[{ value: 'moi', label: 'Mes tâches' }, { value: 'equipe', label: 'Équipe' }]} />}
          <Button kind="primary" onClick={() => setCreating(true)}><Plus className="size-4" />Tâche</Button>
        </>} />

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <MonthGrid ym={ym} onYm={setYm} today={today} selected={selected} onSelect={(k) => { setSelected(k); if (!k.startsWith(`${ym.y}-${pad(ym.m)}`)) setYm(ymOf(k)) }} byDay={byDay} holidays={holidays} />

        <div className="space-y-4">
          <DayAgenda day={selected} tasks={dayTasks}>
            {dayHolidays.map((h) => (
              <p key={h.name} className="border-b border-line bg-violet-50 px-4 py-2 text-sm text-violet-800">
                <span className="font-medium">{h.name}</span>{h.indicative && ' (date indicative, à confirmer)'}
                {dayTasks.length > 0 && <span className="block text-xs">Jour férié : pensez à avancer ou décaler ces échéances.</span>}
              </p>
            ))}
          </DayAgenda>

          <Section title={`Jours fériés de ${MONTHS[ym.m - 1]}`}>
            {monthHolidays.length === 0 ? <p className="text-sm text-slate-500">Aucun ce mois-ci.</p> : (
              <ul className="space-y-1 text-sm">
                {monthHolidays.map((h) => (
                  <li key={h.date + h.name} className="flex justify-between gap-2">
                    <button className="text-left font-medium text-slate-700 hover:text-brand-700" onClick={() => setSelected(h.date)}>{h.name}</button>
                    <span className="shrink-0 text-slate-500">{fmtDate(`${h.date}T12:00:00+01:00`)}{h.indicative && ' *'}</span>
                  </li>
                ))}
              </ul>
            )}
            {monthHolidays.some((h) => h.indicative) && <p className="text-xs text-slate-500">* Fête religieuse lunaire : date confirmée par annonce officielle.</p>}
          </Section>

          <Section title={`Sans échéance (${noDue.length})`}>
            {noDue.length === 0 ? <p className="text-sm text-slate-500">Toutes les tâches ont une échéance.</p>
              : <div className="space-y-2">{noDue.slice(0, 8).map((t) => (
                <a key={t.id} href={`#/taches/${t.id}`} className="flex items-center justify-between gap-2 rounded-xl bg-white/70 px-3 py-2 text-sm ring-1 ring-slate-200 hover:ring-brand-300">
                  <span className="truncate font-medium">{t.title}</span><QuadrantBadge q={quadrant(t, now, th)} />
                </a>))}
                {noDue.length > 8 && <a href="#/taches" className="block text-xs font-semibold text-brand-700">Voir toutes les tâches</a>}
              </div>}
          </Section>
          {lateCount > 0 && <Badge tone="rose">{lateCount} tâche(s) en retard</Badge>}
        </div>
      </div>
      {open.length === 0 && <Empty title="Aucune tâche à faire" hint="Les tâches livrées, suspendues ou annulées n’apparaissent pas dans le calendrier." />}
      <QuickCreate open={creating} onClose={() => setCreating(false)} refs={refs.data} onCreated={() => tasks.reload()} />
    </div>
  )
}
