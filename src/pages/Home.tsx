import { useMemo, useState, type ReactNode } from 'react'
import { Plus } from 'lucide-react'
import { supabase, q } from '../lib/supabase'
import { useAsync } from '../lib/useAsync'
import { useSession, nameOf } from '../lib/session'
import { fetchRefs, fetchReturns, fetchTasks } from '../lib/api'
import {
  computeStats, doneAt, financeIndicators, formatRatio, formatXAF, globalScore, isLate, localDateKey, OPEN_STATUSES,
  rollingPeriod, topPriorities, workload, DEFAULT_SCORE_WEIGHTS, SCORE_LABEL, scoreLevel, type Period, type Ratio, type ScoreLevel,
} from '../lib/metrics'
import type { Task } from '../lib/types'
import { Bars, Button, Card, Empty, ErrorBox, Loading, PageHeader, QuadrantBadge, Section, Segmented, Sheet, Stat, fmtMin } from '../components/ui'
import { QuickCreate, TaskCard } from '../components/TaskBits'

async function loadFinance(p: Period) {
  const [lines, amounts, dels, values, invoices, payments] = await Promise.all([
    q(supabase.from('service_lines').select('id, status, accepted_at')),
    q(supabase.from('service_line_amounts').select('service_line_id, amount_ht')),
    q(supabase.from('deliverables').select('id, delivered_at, status').eq('status', 'livre')),
    q(supabase.from('deliverable_values').select('deliverable_id, value_ht')),
    q(supabase.from('invoices').select('issued_on, amount_ht, tax_amount, is_credit_note')),
    q(supabase.from('payments').select('received_on, amount_ttc, is_refund')),
  ])
  const amt = new Map((amounts as any[]).map((a) => [a.service_line_id, a.amount_ht]))
  const val = new Map((values as any[]).map((v) => [v.deliverable_id, v.value_ht]))
  return financeIndicators({
    lines: (lines as any[]).map((l) => ({ ...l, amount_ht: amt.get(l.id) ?? null })),
    delivered: (dels as any[]).map((d) => ({ delivered_at: d.delivered_at, value_ht: val.get(d.id) ?? null })),
    invoices: invoices as any[], payments: payments as any[],
  }, p)
}

export default function Home() {
  const { profile, profiles, isManager, financeRead, settings } = useSession()
  const [view, setView] = useState<'moi' | 'equipe'>('moi')
  const [range, setRange] = useState<'7j' | 'mois'>('7j')
  const [drill, setDrill] = useState<{ title: string; explain: ReactNode; tasks: Task[] } | null>(null)
  const [creating, setCreating] = useState(false)
  const now = new Date()
  const { current: P, previous: PP } = rollingPeriod(now, range, settings?.timezone)
  const th = settings?.urgency_threshold_hours ?? 48

  const tasks = useAsync(fetchTasks, [])
  const returns = useAsync(fetchReturns, [])
  const refs = useAsync(fetchRefs, [])
  const time = useAsync(() => q(supabase.from('time_entries').select('task_id, profile_id, minutes, spent_on').gte('spent_on', PP.startDate)) as Promise<any[]>, [range])
  const contrib = useAsync(() => q(supabase.rpc('my_contribution', { p_start: P.start.toISOString(), p_end: P.end.toISOString() })) as Promise<any[]>, [range])
  const fin = useAsync(() => (view === 'equipe' && financeRead ? loadFinance(P) : Promise.resolve(null)), [view, range, financeRead])
  const finPrev = useAsync(() => (view === 'equipe' && financeRead ? loadFinance(PP) : Promise.resolve(null)), [view, range, financeRead])

  const team = view === 'equipe' && isManager
  const scoped = useMemo(() => (tasks.data ?? []).filter((t) => team || t.assignee_id === profile!.id), [tasks.data, team])

  if (tasks.error) return <ErrorBox error={tasks.error} onRetry={tasks.reload} />
  if (!tasks.data || !returns.data) return <Loading />

  const rets = returns.data
  const s = computeStats(scoped, rets, P), sp = computeStats(scoped, rets, PP)
  const today = localDateKey(now)
  const dueToday = scoped.filter((t) => OPEN_STATUSES.includes(t.status) && (t.due_revised ?? t.due_initial) && localDateKey(new Date(t.due_revised ?? t.due_initial!)) === today)
  const late = scoped.filter((t) => isLate(t, now))
  const blocked = scoped.filter((t) => t.blocked && !['livree', 'annulee'].includes(t.status))
  const waiting = scoped.filter((t) => ['en_validation', 'en_attente_client'].includes(t.status))
  const within = (x: string | null, p: Period) => !!x && new Date(x) >= p.start && new Date(x) < p.end
  const done = scoped.filter((t) => within(doneAt(t), P))
  const inTime = (p: Period) => (time.data ?? []).filter((x) => x.spent_on >= p.startDate && x.spent_on < p.endDate && (team || x.profile_id === profile!.id))
  const minutes = inTime(P).reduce((a, x) => a + x.minutes, 0), minutesPrev = inTime(PP).reduce((a, x) => a + x.minutes, 0)
  const cap = team ? profiles.filter((p) => p.active && p.role !== 'finance').reduce((a, p) => a + p.weekly_capacity_minutes, 0) : profile!.weekly_capacity_minutes
  const load = workload(scoped, cap, now)
  const prios = topPriorities(scoped.filter((t) => team || t.assignee_id === profile!.id), now, th)
  const myContribution = (contrib.data ?? []).reduce((a, x) => a + Number(x.contribution_xaf), 0)
  const days = range === '7j' ? 7 : Math.round((P.end.getTime() - P.start.getTime()) / 86400000)
  const spark = Array.from({ length: days }, (_, i) => {
    const d0 = P.start.getTime() + i * 86400000
    return scoped.filter((t) => { const x = doneAt(t); return x && +new Date(x) >= d0 && +new Date(x) < d0 + 86400000 }).length
  })
  const delta = (a: number, b: number, higherIsGood = true) => {
    if (b === 0) return a === 0 ? { text: '= stable', good: null } : { text: `+${a} vs ${PP.label.toLowerCase()}`, good: higherIsGood }
    const pct = Math.round(((a - b) / b) * 100)
    return { text: `${pct >= 0 ? '↑' : '↓'} ${Math.abs(pct)} % vs ${PP.label.toLowerCase()}`, good: pct === 0 ? null : (pct > 0) === higherIsGood }
  }
  const rdelta = (a: Ratio, b: Ratio) => a.taux === null || b.taux === null ? { text: 'comparaison non calculable', good: null }
    : { text: `${a.taux >= b.taux ? '↑' : '↓'} ${Math.abs(Math.round((a.taux - b.taux) * 100))} pts`, good: a.taux === b.taux ? null : a.taux > b.taux }
  const ratioExplain = (r: Ratio, what: string) => <>{what} : <b>{r.num}</b> / <b>{r.den}</b> → {formatRatio(r)}{r.den === 0 && ' (dénominateur nul)'}</>

  // Répartition par prestation (tâches terminées)
  const byType = new Map<string, number>()
  done.forEach((t) => {
    const line = refs.data?.lines.find((l) => l.id === t.service_line_id)
    const type = line ? refs.data?.types.find((x) => x.id === line.service_type_id)?.name : t.is_internal ? 'Travaux internes' : 'Non rattaché'
    byType.set(type ?? 'Non rattaché', (byType.get(type ?? 'Non rattaché') ?? 0) + 1)
  })
  const weights = settings?.score_weights && Object.keys(settings.score_weights).length ? settings.score_weights : DEFAULT_SCORE_WEIGHTS
  const score = globalScore(s, weights), scorePrev = globalScore(sp, weights)

  return (
    <div className="space-y-4">
      <PageHeader title={`Bonjour ${profile!.full_name.split(' ')[0]}`} subtitle={`${P.label} · comparé aux ${PP.label.toLowerCase()}`}
        actions={<>
          {isManager && <Segmented value={view} onChange={setView} options={[{ value: 'moi', label: 'Ma performance' }, { value: 'equipe', label: 'Mon équipe' }]} />}
          <Segmented value={range} onChange={setRange} options={[{ value: '7j', label: '7 jours' }, { value: 'mois', label: 'Ce mois' }]} />
          <Button kind="primary" onClick={() => setCreating(true)}><Plus className="size-4" />Tâche</Button>
        </>} />

      {team && <p className="rounded-xl bg-brand-50/80 px-3 py-2 text-sm text-brand-800">Vue « Mon équipe » : chaque tâche de l’équipe est comptée une seule fois, y compris les vôtres. Vos réalisations personnelles sont dans « Ma performance » — ne pas les additionner.</p>}

      <ScoreCard score={score} prev={scorePrev} stats={s} weights={weights} team={team} prevLabel={PP.label.toLowerCase()} />

      <Section title="Trois priorités proposées pour aujourd’hui">
        {prios.length === 0 ? <Empty title="Rien d’urgent" hint="Aucune tâche active à proposer." /> : (
          <ol className="grid gap-2 md:grid-cols-3">
            {prios.map(({ t, q }, i) => (
              <li key={t.id}><a href={`#/taches/${t.id}`} className="flex h-full gap-3 rounded-xl bg-white/80 p-3 ring-1 ring-slate-200 hover:ring-brand-300">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-500 text-sm font-bold text-white">{i + 1}</span>
                <span className="min-w-0"><span className="block font-semibold leading-snug">{t.title}</span><span className="mt-1 block"><QuadrantBadge q={q} /></span>
                  {team && <span className="mt-1 block text-xs text-slate-500">{nameOf(profiles, t.assignee_id)}</span>}</span>
              </a></li>
            ))}
          </ol>
        )}
        <p className="text-xs text-slate-500">Proposition : Q1 puis Q2 par échéance, hors tâches bloquées. Rien n’est modifié automatiquement.</p>
      </Section>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Tâches du jour" value={dueToday.length} hint="échéance aujourd’hui" onClick={() => setDrill({ title: 'Tâches du jour', explain: 'Tâches ouvertes dont l’échéance (révisée sinon initiale) tombe aujourd’hui, heure de Libreville.', tasks: dueToday })} />
        <Stat label="En retard" value={late.length} tone="rose" hint="échéance dépassée" onClick={() => setDrill({ title: 'Tâches en retard', explain: 'Tâches ouvertes, non validées, dont l’échéance est dépassée.', tasks: late })} />
        <Stat label="Blocages" value={blocked.length} tone="rose" onClick={() => setDrill({ title: 'Tâches bloquées', explain: 'Tâches signalées bloquées, avec la personne dont on attend une action.', tasks: blocked })} />
        <Stat label="Validations & retours client" value={waiting.length} tone="sky" onClick={() => setDrill({ title: 'En attente de validation ou de retour client', explain: 'Statuts « En validation interne » et « En attente client ».', tasks: waiting })} />
        <Stat label="Livrables terminés" value={s.terminees} delta={delta(s.terminees, sp.terminees)} spark={spark} hint={`${s.volume_pondere} pts de complexité`}
          onClick={() => setDrill({ title: 'Terminés sur la période', explain: <>Validés en interne (ou livrés) entre le {P.startDate} et le {P.endDate} exclu. Volume pondéré : {s.volume_pondere} points{s.sans_complexite > 0 && ` (${s.sans_complexite} sans complexité renseignée)`}.</>, tasks: done })} />
        <Stat label="Temps passé" value={fmtMin(minutes)} tone="mint" delta={delta(minutes, minutesPrev)} hint={`prévu ${fmtMin(s.temps_prevu_min)} (tâches terminées)`} />
        <Stat label="Respect des délais" value={formatRatio(s.delais_ajustes)} tone="mint" delta={rdelta(s.delais_ajustes, sp.delais_ajustes)} hint={`brut ${formatRatio(s.delais)}`}
          onClick={() => setDrill({ title: 'Respect des délais', explain: <>{ratioExplain(s.delais, 'Brut — remis avant l’échéance initiale')}<br />{ratioExplain(s.delais_ajustes, 'Ajusté — hors retards dus au client, au brief, à une dépendance ou à une autre personne')}<br />{ratioExplain(s.engagements, 'Engagements tenus (échéance révisée)')}</>, tasks: done })} />
        <Stat label="Qualité (premier coup)" value={formatRatio(s.premier_coup)} delta={rdelta(s.premier_coup, sp.premier_coup)} hint={`${s.corrections_production} correction(s) de production`}
          onClick={() => setDrill({ title: 'Validation du premier coup', explain: <>{ratioExplain(s.premier_coup, 'Terminées sans retour « À corriger »')}<br />Corrections dues à une erreur de production : {s.corrections_production} · autres causes (non imputées) : {s.corrections_autres}</>, tasks: done })} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Section title="Charge de travail (7 prochains jours)">
          <div className="text-3xl font-semibold">{load.taux === null ? 'Non calculable' : `${Math.round(load.taux * 100)} %`}</div>
          <div className="h-2 rounded-full bg-slate-200"><div className={`h-2 rounded-full ${load.taux && load.taux > 1 ? 'bg-rose-500' : 'bg-brand-500'}`} style={{ width: `${Math.min(100, (load.taux ?? 0) * 100)}%` }} /></div>
          <p className="text-sm text-slate-600">{fmtMin(load.minutes)} estimées sur {fmtMin(load.capacityMinutes)} disponibles.{load.sansEstimation > 0 && ` ${load.sansEstimation} tâche(s) sans estimation non comptée(s).`}</p>
        </Section>
        <Section title="Répartition par prestation">
          {byType.size === 0 ? <p className="text-sm text-slate-500">Aucune tâche terminée sur la période.</p> :
            <Bars rows={[...byType.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value)} format={(n) => `${n} terminée(s)`} />}
        </Section>
        <Section title={team && financeRead ? 'Valeur financière (HT / TTC séparés)' : 'Ma contribution financière'}>
          {team && financeRead ? (fin.error ? <ErrorBox error={fin.error} /> : !fin.data ? <Loading /> : (
            <dl className="grid grid-cols-2 gap-3 text-sm">
              {([['Commandé', 'commande_ht', 'HT'], ['Production livrée', 'livre_ht', 'HT'], ['Facturé net', 'facture_ht', 'HT'], ['Encaissé net', 'encaisse_ttc', 'TTC']] as const).map(([l, k, b]) => (
                <div key={k} className="rounded-xl bg-white/70 p-2.5">
                  <dt className="text-xs text-slate-500">{l} ({b})</dt><dd className="font-semibold">{formatXAF(fin.data![k])}</dd>
                  {finPrev.data && <dd className="text-[11px] text-slate-500">avant : {formatXAF(finPrev.data[k])}</dd>}
                </div>
              ))}
              <p className="col-span-2 text-xs text-slate-500">Quatre indicateurs distincts : ne jamais les additionner.</p>
            </dl>
          )) : (
            <div>
              <div className="text-2xl font-semibold">{formatXAF(myContribution)}</div>
              <p className="text-sm text-slate-500">Part de la valeur livrée qui vous est explicitement attribuée sur la période ({(contrib.data ?? []).length} livrable(s)).</p>
              <ul className="mt-2 space-y-1 text-sm">{(contrib.data ?? []).map((c) => <li key={c.deliverable_id} className="flex justify-between gap-2"><span className="truncate">{c.title} · {c.share_bp / 100} %</span><b>{formatXAF(Number(c.contribution_xaf))}</b></li>)}</ul>
            </div>
          )}
        </Section>
      </div>

      {team && <TeamTable tasks={tasks.data} rets={rets} P={P} time={time.data ?? []} weights={weights} />}

      <Sheet open={!!drill} onClose={() => setDrill(null)} title={drill?.title ?? ''}>
        <p className="mb-3 text-sm text-slate-600">{drill?.explain}</p>
        <div className="space-y-2">{drill?.tasks.length === 0 ? <Empty title="Aucune donnée" /> : drill?.tasks.map((t) => <TaskCard key={t.id} t={t} refs={refs.data} />)}</div>
      </Sheet>
      <QuickCreate open={creating} onClose={() => setCreating(false)} refs={refs.data} onCreated={() => tasks.reload()} />
    </div>
  )
}

const LEVEL: Record<ScoreLevel, { ring: string; text: string; bar: string; chip: string; label: string }> = {
  vert: { ring: 'ring-emerald-200 bg-emerald-50/70', text: 'text-emerald-700', bar: 'bg-emerald-500', chip: 'bg-emerald-100 text-emerald-800', label: 'Bonne performance' },
  orange: { ring: 'ring-amber-200 bg-amber-50/70', text: 'text-amber-700', bar: 'bg-amber-500', chip: 'bg-amber-100 text-amber-800', label: 'À surveiller' },
  rouge: { ring: 'ring-rose-200 bg-rose-50/70', text: 'text-rose-700', bar: 'bg-rose-500', chip: 'bg-rose-100 text-rose-800', label: 'À redresser' },
  gris: { ring: 'ring-slate-200 bg-white/70', text: 'text-slate-500', bar: 'bg-slate-300', chip: 'bg-slate-100 text-slate-600', label: 'Pas assez de données' },
}

export function ScoreChip({ score }: { score: number | null }) {
  const l = LEVEL[scoreLevel(score)]
  return <span className={`inline-block rounded-md px-1.5 py-0.5 text-xs font-bold ${l.chip}`}>{score === null ? '—' : `${score} %`}</span>
}

function ScoreCard({ score, prev, stats, weights, team, prevLabel }:
  { score: number | null; prev: number | null; stats: ReturnType<typeof computeStats>; weights: Record<string, number>; team: boolean; prevLabel: string }) {
  const l = LEVEL[scoreLevel(score)]
  const parts: Record<string, Ratio> = { delais: stats.delais_ajustes, premier_coup: stats.premier_coup, engagements: stats.engagements }
  return (
    <div className={`glass rounded-2xl p-4 ring-1 ${l.ring}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold text-slate-600">{team ? 'Note de performance de l’équipe' : 'Ma note de performance'}</div>
          <div className="flex items-baseline gap-3">
            <span className={`text-4xl font-bold ${l.text}`}>{score === null ? 'Non calculable' : `${score} %`}</span>
            <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${l.chip}`}>{l.label}</span>
          </div>
          {score !== null && prev !== null && <div className="text-xs text-slate-500">{score >= prev ? '↑' : '↓'} {Math.abs(score - prev)} pts vs {prevLabel}</div>}
        </div>
        <ul className="grid gap-1 text-sm">
          {Object.entries(weights).filter(([k, w]) => w > 0 && k in parts).map(([k, w]) => (
            <li key={k} className="flex justify-between gap-4"><span className="text-slate-600">{SCORE_LABEL[k] ?? k} <span className="text-xs text-slate-400">× {w}</span></span><b>{formatRatio(parts[k])}</b></li>
          ))}
        </ul>
      </div>
      <div className="mt-3 h-2.5 rounded-full bg-slate-200"><div className={`h-2.5 rounded-full ${l.bar}`} style={{ width: `${score ?? 0}%` }} /></div>
      <p className="mt-2 text-xs text-slate-500">Moyenne pondérée des critères ci-dessus. Vert ≥ 80 %, orange de 60 à 79 %, rouge sous 60 %.{score === null && ' Il faut au moins une tâche terminée avec échéance sur la période.'}</p>
    </div>
  )
}

function TeamTable({ tasks, rets, P, time, weights }: { tasks: Task[]; rets: any[]; P: Period; time: any[]; weights: Record<string, number> }) {
  const { profiles } = useSession()
  const people = profiles.filter((p) => p.active && p.role !== 'finance')
  return (
    <Section title="Par collaborateur">
      <p className="text-xs text-slate-500">Lecture multicritère : ne comparez pas les personnes au seul nombre de tâches.</p>
      <div className="-mx-4 overflow-x-auto px-4">
        <table className="w-full min-w-[640px] text-sm">
          <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-400">
            <th className="py-2">Personne</th><th>Note</th><th>Terminées</th><th>Points</th><th>Délais (ajusté)</th><th>Premier coup</th><th>Temps</th><th>Bloquées</th><th>Charge 7 j</th>
          </tr></thead>
          <tbody>
            {people.map((p) => {
              const mine = tasks.filter((t) => t.assignee_id === p.id)
              const s = computeStats(mine, rets, P)
              const w = workload(mine, p.weekly_capacity_minutes, new Date())
              const m = time.filter((x) => x.profile_id === p.id && x.spent_on >= P.startDate && x.spent_on < P.endDate).reduce((a, x) => a + x.minutes, 0)
              return (
                <tr key={p.id} className="border-t border-slate-200/70">
                  <td className="py-2.5 font-medium">{p.full_name}</td><td><ScoreChip score={globalScore(s, weights)} /></td><td>{s.terminees}</td><td>{s.volume_pondere}</td>
                  <td title={`${s.delais_ajustes.num}/${s.delais_ajustes.den}`}>{formatRatio(s.delais_ajustes)}</td>
                  <td title={`${s.premier_coup.num}/${s.premier_coup.den}`}>{formatRatio(s.premier_coup)}</td>
                  <td>{fmtMin(m)}</td><td>{s.bloquees}</td><td>{w.taux === null ? 'Non calculable' : `${Math.round(w.taux * 100)} %`}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </Section>
  )
}
