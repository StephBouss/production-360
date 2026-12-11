import { ChevronRight } from 'lucide-react'
import { supabase, q } from '../lib/supabase'
import { useSession, nameOf } from '../lib/session'
import { useAsync } from '../lib/useAsync'
import { go } from '../lib/router'
import { CAUSE_LABEL, STATUS_LABEL, type DelayCause, type TaskStatus } from '../lib/metrics'
import { Badge, ErrorBox, Loading, Sheet, cx, fmtDate, fmtMin } from './ui'

export type KpiKey =
  | 'terminees' | 'volume' | 'delais' | 'delais_ajustes' | 'engagements' | 'premier_coup'
  | 'corrections' | 'temps' | 'bloquees'

export const KPI_TITLE: Record<KpiKey, string> = {
  terminees: 'Tâches terminées', volume: 'Volume pondéré', delais: 'Respect des délais',
  delais_ajustes: 'Délais ajustés', engagements: 'Engagements tenus', premier_coup: 'Validées du premier coup',
  corrections: 'Corrections', temps: 'Temps saisi', bloquees: 'Bloquées / ouvertes',
}

const EXPLAIN: Record<KpiKey, string> = {
  terminees: 'Tâches validées en interne (ou livrées) pendant la période.',
  volume: 'Somme des points de complexité des tâches terminées.',
  delais: 'Une tâche est à l’heure si elle a été remise au plus tard à son échéance initiale.',
  delais_ajustes: 'Comme le respect des délais, sans compter les retards dus au client, au brief, à une dépendance ou à une autre personne.',
  engagements: 'Une tâche tient son engagement si elle a été remise au plus tard à son échéance révisée (sinon initiale).',
  premier_coup: 'Tâches terminées sans aucun retour « À corriger ».',
  corrections: 'Retours « À corriger » enregistrés pendant la période, par cause.',
  temps: 'Temps saisi pendant la période, par tâche.',
  bloquees: 'Tâches ouvertes aujourd’hui (ni clôturées, ni annulées, ni suspendues), les bloquées en premier.',
}

type DoneTask = {
  id: string; title: string; status: TaskStatus; assignee_id: string | null
  internal_validated_at: string | null; delivered_at: string | null; submitted_at: string | null; work_done_at: string | null
  due_initial: string | null; due_revised: string | null; delay_cause: DelayCause | null
  points: number | null; estimate_minutes: number | null; task_returns: { id: string }[]
}

const DAY = 86_400_000
const doneAt = (t: DoneTask) => t.internal_validated_at ?? t.delivered_at
const handedAt = (t: DoneTask) => t.submitted_at ?? t.work_done_at ?? t.delivered_at
function lateDays(handed: string | null, due: string | null) {
  if (!handed || !due) return null
  const diff = new Date(handed).getTime() - new Date(due).getTime()
  return diff <= 0 ? 0 : Math.max(1, Math.ceil(diff / DAY))
}
const ymd = (iso: string, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(iso))

export function ReportKpiDetail({ kpi, onClose, start, end, profileId, tz }: {
  kpi: KpiKey | null; onClose: () => void; start: string; end: string; profileId: string | null; tz: string
}) {
  return (
    <Sheet open={!!kpi} onClose={onClose} title={kpi ? KPI_TITLE[kpi] : ''}>
      {kpi && <Body kpi={kpi} start={start} end={end} profileId={profileId} tz={tz} />}
    </Sheet>
  )
}

function Body({ kpi, start, end, profileId, tz }: { kpi: KpiKey; start: string; end: string; profileId: string | null; tz: string }) {
  const { profiles } = useSession()
  const { data, error, loading, reload } = useAsync(async () => {
    if (kpi === 'corrections') {
      let r = supabase.from('task_returns').select('id, cause, at, task_id, tasks!inner(title, assignee_id)')
        .gte('at', start).lt('at', end).order('at')
      if (profileId) r = r.eq('tasks.assignee_id', profileId)
      return { returns: (await q(r)) as any[] }
    }
    if (kpi === 'temps') {
      let r = supabase.from('time_entries').select('minutes, profile_id, task_id, tasks(title)')
        .gte('spent_on', ymd(start, tz)).lt('spent_on', ymd(end, tz))
      if (profileId) r = r.eq('profile_id', profileId)
      return { entries: (await q(r)) as any[] }
    }
    if (kpi === 'bloquees') {
      let r = supabase.from('tasks').select('id, title, status, assignee_id, blocked, blocked_reason, due_initial, due_revised')
        .not('status', 'in', '(livree,annulee,suspendue)')
      if (profileId) r = r.eq('assignee_id', profileId)
      return { open: (await q(r)) as any[] }
    }
    let r = supabase.from('tasks')
      .select('id, title, status, assignee_id, internal_validated_at, delivered_at, submitted_at, work_done_at, due_initial, due_revised, delay_cause, points, estimate_minutes, task_returns(id)')
      .or(`and(internal_validated_at.gte.${start},internal_validated_at.lt.${end}),and(internal_validated_at.is.null,delivered_at.gte.${start},delivered_at.lt.${end})`)
    if (profileId) r = r.eq('assignee_id', profileId)
    const done = ((await q(r)) as DoneTask[]).sort((a, b) => (doneAt(a) ?? '').localeCompare(doneAt(b) ?? ''))
    return { done }
  }, [kpi, start, end, profileId, tz])

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">{EXPLAIN[kpi]}</p>
      {loading ? <Loading /> : error ? <ErrorBox error={error} onRetry={reload} /> : (
        <>
          {data?.done && <DoneDetail kpi={kpi} list={data.done} tz={tz} who={(id) => nameOf(profiles, id)} showWho={!profileId} />}
          {data?.returns && <ReturnsDetail list={data.returns} tz={tz} />}
          {data?.entries && <TimeDetail list={data.entries} who={(id) => nameOf(profiles, id)} showWho={!profileId} />}
          {data?.open && <OpenDetail list={data.open} tz={tz} who={(id) => nameOf(profiles, id)} showWho={!profileId} />}
          <p className="text-xs text-slate-400">
            {kpi === 'bloquees' ? 'État actuel des tâches.' : 'Détail recalculé sur les données actuelles : il peut différer légèrement du rapport figé si une tâche a changé depuis.'}
          </p>
        </>
      )}
    </div>
  )
}

function Row({ id, title, sub, right, tone }: { id: string; title: string; sub?: React.ReactNode; right?: React.ReactNode; tone?: 'ok' | 'ko' | 'mute' }) {
  return (
    <li>
      <button onClick={() => go(`/taches/${id}`)} className="group flex w-full items-center gap-3 py-2.5 text-left">
        <span className={cx('h-8 w-1 shrink-0 rounded-full', tone === 'ok' ? 'bg-emerald-500' : tone === 'ko' ? 'bg-rose-500' : 'bg-slate-200')} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-slate-900 group-hover:text-brand-600">{title}</span>
          {sub && <span className="block truncate text-xs text-slate-500">{sub}</span>}
        </span>
        {right && <span className="shrink-0 text-right text-xs">{right}</span>}
        <ChevronRight className="size-4 shrink-0 text-slate-300" />
      </button>
    </li>
  )
}

function Summary({ items }: { items: [string, string | number, string?][] }) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {items.map(([l, v, c]) => (
        <div key={l} className="rounded-lg bg-slate-50 px-3 py-2">
          <div className={cx('text-lg font-semibold', c ?? 'text-slate-900')}>{v}</div>
          <div className="text-xs text-slate-500">{l}</div>
        </div>
      ))}
    </div>
  )
}

const Nothing = ({ text }: { text: string }) => <p className="rounded-lg border border-dashed border-line py-6 text-center text-sm text-slate-400">{text}</p>

function DoneDetail({ kpi, list, tz, who, showWho }: { kpi: KpiKey; list: DoneTask[]; tz: string; who: (id: string | null) => string; showWho: boolean }) {
  if (list.length === 0) return <Nothing text="Aucune tâche terminée sur la période." />
  const base = (t: DoneTask) => [showWho && who(t.assignee_id), `terminée le ${fmtDate(doneAt(t), false, tz)}`].filter(Boolean).join(' · ')

  if (kpi === 'terminees' || kpi === 'volume') {
    const pts = list.reduce((s, t) => s + (t.points ?? 0), 0)
    const est = list.reduce((s, t) => s + (t.estimate_minutes ?? 0), 0)
    return (
      <>
        <Summary items={[['tâches', list.length], ['points', pts], ['temps prévu', fmtMin(est)]]} />
        <ul className="divide-y divide-line">{list.map((t) => (
          <Row key={t.id} id={t.id} title={t.title} sub={base(t)}
            right={t.points == null ? <span className="text-amber-600">sans complexité</span> : <b className="text-slate-700">{t.points} pts</b>} />
        ))}</ul>
      </>
    )
  }

  if (kpi === 'premier_coup') {
    const ok = list.filter((t) => t.task_returns.length === 0)
    return (
      <>
        <Summary items={[['du premier coup', ok.length, 'text-emerald-600'], ['avec retours', list.length - ok.length, 'text-rose-600'], ['terminées', list.length]]} />
        <ul className="divide-y divide-line">{list.map((t) => {
          const n = t.task_returns.length
          return <Row key={t.id} id={t.id} title={t.title} sub={base(t)} tone={n === 0 ? 'ok' : 'ko'}
            right={n === 0 ? <span className="text-emerald-600">Aucun retour</span> : <span className="text-rose-600">{n} retour{n > 1 ? 's' : ''}</span>} />
        })}</ul>
      </>
    )
  }

  // délais, délais ajustés, engagements
  const dueOf = (t: DoneTask) => (kpi === 'engagements' ? t.due_revised ?? t.due_initial : t.due_initial)
  const withDue = list.filter((t) => dueOf(t))
  const excluded = (t: DoneTask) => kpi === 'delais_ajustes' && (lateDays(handedAt(t), t.due_initial) ?? 0) > 0 && !!t.delay_cause && t.delay_cause !== 'production'
  const counted = withDue.filter((t) => !excluded(t))
  const onTime = counted.filter((t) => lateDays(handedAt(t), dueOf(t)) === 0)
  const noDue = list.length - withDue.length
  return (
    <>
      <Summary items={[['à l’heure', onTime.length, 'text-emerald-600'], ['en retard', counted.length - onTime.length, 'text-rose-600'], ['comptées', counted.length]]} />
      <ul className="divide-y divide-line">{withDue.map((t) => {
        const late = lateDays(handedAt(t), dueOf(t))
        const ex = excluded(t)
        return <Row key={t.id} id={t.id} title={t.title} tone={ex ? 'mute' : late === 0 ? 'ok' : 'ko'}
          sub={`échéance ${fmtDate(dueOf(t), false, tz)} · remise ${handedAt(t) ? fmtDate(handedAt(t), false, tz) : '—'}${showWho ? ` · ${who(t.assignee_id)}` : ''}`}
          right={late === 0 ? <span className="text-emerald-600">À l’heure</span> : (
            <span className="flex flex-col items-end">
              <span className={ex ? 'text-slate-500' : 'text-rose-600'}>{late} j de retard</span>
              {t.delay_cause && <span className="text-slate-400">{CAUSE_LABEL[t.delay_cause]}</span>}
              {ex && <span className="text-slate-400">non comptée</span>}
            </span>)} />
      })}</ul>
      {noDue > 0 && <p className="text-xs text-slate-500">{noDue} tâche{noDue > 1 ? 's' : ''} terminée{noDue > 1 ? 's' : ''} sans échéance, non comptée{noDue > 1 ? 's' : ''}.</p>}
    </>
  )
}

function ReturnsDetail({ list, tz }: { list: any[]; tz: string }) {
  if (list.length === 0) return <Nothing text="Aucun retour « À corriger » sur la période." />
  const prod = list.filter((r) => r.cause === 'production').length
  return (
    <>
      <Summary items={[['production', prod, 'text-rose-600'], ['autres causes', list.length - prod], ['retours', list.length]]} />
      <ul className="divide-y divide-line">{list.map((r) => (
        <Row key={r.id} id={r.task_id} title={r.tasks?.title ?? 'Tâche'} tone={r.cause === 'production' ? 'ko' : 'mute'}
          sub={`le ${fmtDate(r.at, true, tz)}`}
          right={<span className={r.cause === 'production' ? 'text-rose-600' : 'text-slate-500'}>{CAUSE_LABEL[r.cause as DelayCause] ?? r.cause}</span>} />
      ))}</ul>
    </>
  )
}

function TimeDetail({ list, who, showWho }: { list: any[]; who: (id: string | null) => string; showWho: boolean }) {
  if (list.length === 0) return <Nothing text="Aucun temps saisi sur la période." />
  const by = new Map<string, { title: string; minutes: number; people: Set<string> }>()
  for (const e of list) {
    const x = by.get(e.task_id) ?? { title: e.tasks?.title ?? 'Tâche', minutes: 0, people: new Set<string>() }
    x.minutes += e.minutes; x.people.add(who(e.profile_id)); by.set(e.task_id, x)
  }
  const rows = [...by.entries()].sort((a, b) => b[1].minutes - a[1].minutes)
  const total = list.reduce((s, e) => s + e.minutes, 0)
  return (
    <>
      <Summary items={[['total', fmtMin(total)], ['tâches', rows.length], ['saisies', list.length]]} />
      <ul className="divide-y divide-line">{rows.map(([id, x]) => (
        <Row key={id} id={id} title={x.title} sub={showWho ? [...x.people].join(', ') : undefined}
          right={<span className="flex flex-col items-end"><b className="text-slate-700">{fmtMin(x.minutes)}</b>
            <span className="text-slate-400">{Math.round((x.minutes / total) * 100)} %</span></span>} />
      ))}</ul>
    </>
  )
}

function OpenDetail({ list, tz, who, showWho }: { list: any[]; tz: string; who: (id: string | null) => string; showWho: boolean }) {
  if (list.length === 0) return <Nothing text="Aucune tâche ouverte." />
  const sorted = [...list].sort((a, b) => Number(b.blocked) - Number(a.blocked) || (a.due_revised ?? a.due_initial ?? '9').localeCompare(b.due_revised ?? b.due_initial ?? '9'))
  const blocked = list.filter((t) => t.blocked).length
  return (
    <>
      <Summary items={[['bloquées', blocked, blocked ? 'text-rose-600' : undefined], ['ouvertes', list.length], ['non bloquées', list.length - blocked]]} />
      <ul className="divide-y divide-line">{sorted.map((t) => {
        const due = t.due_revised ?? t.due_initial
        return <Row key={t.id} id={t.id} title={t.title} tone={t.blocked ? 'ko' : 'mute'}
          sub={[STATUS_LABEL[t.status as TaskStatus], showWho && who(t.assignee_id), due && `échéance ${fmtDate(due, false, tz)}`].filter(Boolean).join(' · ')}
          right={t.blocked ? <span className="flex flex-col items-end"><Badge tone="rose">Bloquée</Badge>
            {t.blocked_reason && <span className="mt-0.5 max-w-36 truncate text-slate-400">{t.blocked_reason}</span>}</span> : undefined} />
      })}</ul>
    </>
  )
}
