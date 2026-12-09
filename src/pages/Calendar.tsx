import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useAsync } from '../lib/useAsync'
import { fetchRefs, fetchTasks } from '../lib/api'
import { useSession, nameOf } from '../lib/session'
import { localDateKey, OPEN_STATUSES, quadrant, isLate, type Quadrant } from '../lib/metrics'
import { holidayMap } from '../lib/holidays'
import type { Task } from '../lib/types'
import { Badge, Button, Empty, ErrorBox, Loading, PageHeader, QuadrantBadge, Section, Segmented, cx, fmtDate } from '../components/ui'
import { QuickCreate, TaskCard } from '../components/TaskBits'

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
const DAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim']
const DOT: Record<Quadrant, string> = { Q1: 'bg-rose-500', Q2: 'bg-emerald-500', Q3: 'bg-yellow-400', Q4: 'bg-slate-400', A_QUALIFIER: 'bg-slate-200 ring-1 ring-slate-300' }
const CHIP: Record<Quadrant, string> = {
  Q1: 'bg-rose-50 text-rose-800 ring-rose-200', Q2: 'bg-emerald-50 text-emerald-800 ring-emerald-200', Q3: 'bg-yellow-50 text-yellow-900 ring-yellow-300',
  Q4: 'bg-slate-100 text-slate-700 ring-slate-200', A_QUALIFIER: 'bg-slate-50 text-slate-500 ring-slate-200',
}
const pad = (n: number) => String(n).padStart(2, '0')
const dueKey = (t: Task) => { const d = t.due_revised ?? t.due_initial; return d ? localDateKey(new Date(d)) : null }

export default function Calendar() {
  const { profile, profiles, isManager, settings } = useSession()
  const th = settings?.urgency_threshold_hours ?? 48
  const now = new Date()
  const today = localDateKey(now)
  const [ym, setYm] = useState(() => ({ y: +today.slice(0, 4), m: +today.slice(5, 7) }))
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

  // Grille du mois : semaines du lundi au dimanche.
  const first = new Date(Date.UTC(ym.y, ym.m - 1, 1))
  const offset = (first.getUTCDay() + 6) % 7
  const daysInMonth = new Date(Date.UTC(ym.y, ym.m, 0)).getUTCDate()
  const cells = Array.from({ length: Math.ceil((offset + daysInMonth) / 7) * 7 }, (_, i) => {
    const d = new Date(Date.UTC(ym.y, ym.m - 1, 1 - offset + i))
    return { key: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, day: d.getUTCDate(), inMonth: d.getUTCMonth() === ym.m - 1, weekend: d.getUTCDay() % 6 === 0 }
  })
  const shift = (n: number) => setYm(({ y, m }) => { const t = m - 1 + n; return { y: y + Math.floor(t / 12), m: ((t % 12) + 12) % 12 + 1 } })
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
        <section className="glass rounded-2xl p-3 md:p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <Button kind="ghost" aria-label="Mois précédent" onClick={() => shift(-1)}><ChevronLeft className="size-5" /></Button>
            <div className="text-center">
              <h2 className="text-lg font-semibold capitalize text-slate-900">{MONTHS[ym.m - 1]} {ym.y}</h2>
              <button className="text-xs font-semibold text-brand-700" onClick={() => { setYm({ y: +today.slice(0, 4), m: +today.slice(5, 7) }); setSelected(today) }}>Aujourd’hui</button>
            </div>
            <Button kind="ghost" aria-label="Mois suivant" onClick={() => shift(1)}><ChevronRight className="size-5" /></Button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            {DAYS.map((d) => <div key={d} className="py-1">{d}</div>)}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {cells.map((c) => {
              const list = byDay.get(c.key) ?? [], hol = holidays.get(c.key)
              const late = c.key < today && list.length > 0
              return (
                <button key={c.key} onClick={() => setSelected(c.key)} aria-pressed={selected === c.key}
                  title={hol?.map((h) => h.name).join(' · ')}
                  className={cx('flex min-h-16 flex-col rounded-xl p-1 text-left ring-1 transition md:min-h-24 md:p-1.5',
                    hol ? 'bg-violet-50/80 ring-violet-200' : c.weekend ? 'bg-slate-100/70 ring-slate-200/60' : 'bg-white/70 ring-slate-200/70',
                    !c.inMonth && 'opacity-40', selected === c.key && '!ring-2 !ring-brand-500')}>
                  <span className={cx('flex size-6 items-center justify-center rounded-full text-xs font-semibold',
                    c.key === today ? 'bg-brand-500 text-white' : hol ? 'text-violet-800' : 'text-slate-700')}>{c.day}</span>
                  {hol && <span className="hidden truncate text-[10px] font-semibold leading-tight text-violet-700 md:block">{hol[0].name}</span>}
                  {/* Ordinateur : titres ; mobile : pastilles de couleur */}
                  <span className="mt-0.5 hidden w-full space-y-0.5 md:block">
                    {list.slice(0, 3).map((t) => <span key={t.id} className={cx('block truncate rounded px-1 text-[10px] font-medium ring-1', CHIP[quadrant(t, now, th)])}>{t.title}</span>)}
                    {list.length > 3 && <span className="block text-[10px] font-semibold text-slate-500">+{list.length - 3} autre(s)</span>}
                  </span>
                  <span className="mt-auto flex flex-wrap gap-0.5 md:hidden">
                    {list.slice(0, 4).map((t) => <span key={t.id} className={cx('size-1.5 rounded-full', DOT[quadrant(t, now, th)])} />)}
                    {hol && <span className="size-1.5 rounded-full bg-violet-500" />}
                  </span>
                  {late && <span className="sr-only">Tâches en retard</span>}
                </button>
              )
            })}
          </div>
          <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-rose-500" />Q1 urgent et important</span>
            <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-emerald-500" />Q2 important</span>
            <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-yellow-400" />Q3 urgent</span>
            <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-slate-400" />Q4</span>
            <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-slate-200 ring-1 ring-slate-300" />À qualifier</span>
            <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-violet-500" />Jour férié</span>
          </div>
        </section>

        <div className="space-y-4">
          <Section title={fmtDate(`${selected}T12:00:00+01:00`)}>
            {dayHolidays.map((h) => (
              <p key={h.name} className="rounded-xl bg-violet-50 px-3 py-2 text-sm font-medium text-violet-800">
                Jour férié : {h.name}{h.indicative && ' (date indicative, à confirmer)'}
                {dayTasks.length > 0 && <span className="block text-xs font-normal">{dayTasks.length} tâche(s) tombent un jour férié : pensez à avancer ou décaler l’échéance.</span>}
              </p>
            ))}
            {dayTasks.length === 0 ? <p className="text-sm text-slate-500">Aucune tâche à rendre ce jour-là.</p>
              : <div className="space-y-2">{dayTasks.map((t) => <TaskCard key={t.id} t={t} refs={refs.data} />)}</div>}
            {scope === 'equipe' && dayTasks.length > 0 && <p className="text-xs text-slate-500">Personnes : {[...new Set(dayTasks.map((t) => nameOf(profiles, t.assignee_id)))].join(', ')}</p>}
          </Section>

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
