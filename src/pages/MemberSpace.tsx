import { useMemo, useState } from 'react'
import { ArrowLeft, Check, KeyRound, Pencil, Trash2 } from 'lucide-react'
import { supabase, q } from '../lib/supabase'
import { useSession } from '../lib/session'
import { useAsync } from '../lib/useAsync'
import { fetchRefs, fetchReturns, fetchStatusEvents, fetchTasks } from '../lib/api'
import {
  computeStats, formatRatio, formatXAF, globalScore, isLate, localDateKey, OPEN_STATUSES, rollingPeriod, workload, workloadLabel,
  DEFAULT_SCORE_WEIGHTS, objectiveProgress,
} from '../lib/metrics'
import type { Objective } from '../lib/types'
import { Badge, Button, Card, Empty, ErrorBox, Field, Loading, PageHeader, Section, Segmented, Sheet, Stat, fmtDate, fmtMin } from '../components/ui'
import { GlobalChronos, TaskCard, useWorkHours } from '../components/TaskBits'
import { EvalForm, FIN, ObjBar, ObjForm, ROLE } from './Team'

/** Espace personnel d'un membre : indicateurs, objectifs, évaluations et tâches ouvertes. */
export default function MemberSpace({ id }: { id: string }) {
  const { profiles, profile, isManager, financeRead, settings } = useSession()
  const work = useWorkHours()
  const tz = settings?.timezone ?? 'Africa/Libreville'
  const me = id === profile?.id
  const p = profiles.find((x) => x.id === id)
  const [range, setRange] = useState<'7j' | 'mois'>('mois')
  const [sheet, setSheet] = useState<'obj' | 'eval' | 'pwd' | null>(null)
  const now = new Date()
  const { current: P, previous: PP } = rollingPeriod(now, range, tz)

  const tasks = useAsync(fetchTasks, [])
  const returns = useAsync(fetchReturns, [])
  const refs = useAsync(fetchRefs, [])
  const events = useAsync(fetchStatusEvents, [])
  const time = useAsync(() => q(supabase.from('time_entries').select('minutes, spent_on').eq('profile_id', id).gte('spent_on', PP.startDate)) as Promise<any[]>, [id, range])
  const objs = useAsync(() => q(supabase.from('objectives').select('*').or(`profile_id.eq.${id},profile_id.is.null`).order('period_end', { ascending: false })) as Promise<Objective[]>, [id])
  const evals = useAsync(() => q(supabase.from('evaluations').select('*').eq('profile_id', id).order('created_at', { ascending: false })) as Promise<any[]>, [id])
  const cost = useAsync(async () => financeRead ? ((await q(supabase.from('profile_costs').select('*').eq('profile_id', id))) as any[])[0] ?? null : null, [id, financeRead])

  const mine = useMemo(() => (tasks.data ?? []).filter((t) => t.assignee_id === id), [tasks.data, id])

  if (!me && !isManager) return <ErrorBox error="Cet espace est réservé à la personne concernée et aux responsables." />
  if (!p) return <ErrorBox error="Membre introuvable." />
  if (tasks.error) return <ErrorBox error={tasks.error} onRetry={tasks.reload} />
  if (!tasks.data || !returns.data) return <Loading />

  const s = computeStats(mine, returns.data, P), sp = computeStats(mine, returns.data, PP)
  const score = globalScore(s, settings?.score_weights ?? DEFAULT_SCORE_WEIGHTS)
  const open = mine.filter((t) => OPEN_STATUSES.includes(t.status))
  const late = open.filter((t) => isLate(t, now))
  const load = workload(mine, p.weekly_capacity_minutes, now, work)
  const pct = load.taux === null ? null : Math.round(load.taux * 100)
  const minutes = (time.data ?? []).filter((x) => x.spent_on >= P.startDate && x.spent_on < P.endDate).reduce((a, x) => a + x.minutes, 0)
  const minutesPrev = (time.data ?? []).filter((x) => x.spent_on >= PP.startDate && x.spent_on < PP.endDate).reduce((a, x) => a + x.minutes, 0)
  const delta = (a: number, b: number, up = true) => (b === 0 ? null : { text: `${a >= b ? '↑' : '↓'} ${Math.abs(Math.round(((a - b) / b) * 100))} % vs ${PP.label.toLowerCase()}`, good: a === b ? null : (a > b) === up })
  const today = localDateKey(now, tz)
  const allObjs = objs.data ?? []
  const own = allObjs.filter((o) => o.profile_id === id)
  const teamObjs = allObjs.filter((o) => o.profile_id === null && o.period_end >= today)
  const activeOwn = own.filter((o) => o.period_end >= today)
  const reached = activeOwn.filter((o) => objectiveProgress(o)?.reached).length
  const initials = (p.full_name || p.email || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()

  return (
    <div className="space-y-4">
      {isManager && !me && <a href="#/equipe" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-brand-600"><ArrowLeft className="size-4" /> Équipe</a>}
      <PageHeader title={me ? 'Mon espace' : p.full_name || p.email || 'Membre'} subtitle={me ? 'Mes indicateurs, objectifs, évaluations et tâches' : 'Espace personnel'}
        actions={<Segmented value={range} onChange={setRange} options={[{ value: '7j', label: '7 jours' }, { value: 'mois', label: 'Mois' }]} />} />

      <Card className="flex flex-wrap items-center gap-4">
        <div className="flex size-14 items-center justify-center rounded-2xl bg-brand-100 text-lg font-semibold text-brand-700">{initials}</div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <div className="text-lg font-semibold">{p.full_name || 'Sans nom'}</div>
            {me && <Button className="ml-auto" onClick={() => setSheet('pwd')}><KeyRound className="size-4" /> Changer mon mot de passe</Button>}
          </div>
          <div className="text-sm text-slate-500">{ROLE[p.role]}{p.finance !== 'none' && ` · finances : ${FIN[p.finance].toLowerCase()}`}</div>
          <div className="text-xs text-slate-500">{p.email} · capacité {fmtMin(p.weekly_capacity_minutes)} / semaine{financeRead && cost.data && ` · coût ${formatXAF(Number(cost.data.hourly_cost_xaf))} / h`}</div>
        </div>
        {!p.active && <Badge tone="rose">Inactif</Badge>}
        {score !== null && <div className="text-right"><div className="text-3xl font-semibold text-brand-600">{score} %</div><div className="text-xs text-slate-500">note globale · {P.label.toLowerCase()}</div></div>}
      </Card>

      <div className="stat-grid lg:grid-cols-4">
        <Stat label="Tâches terminées" value={s.terminees} delta={delta(s.terminees, sp.terminees)} hint={`${s.volume_pondere} pts de complexité`} tone="mint" />
        <Stat label="Dans les délais" value={formatRatio(s.delais_ajustes)} hint="hors retards non imputables" />
        <Stat label="Validé du premier coup" value={formatRatio(s.premier_coup)} hint={`${s.corrections_production} correction(s) production`} tone="sky" />
        <Stat label="Engagements tenus" value={formatRatio(s.engagements)} hint="échéance révisée respectée" />
        <Stat label="Tâches ouvertes" value={open.length} hint={`${s.bloquees} bloquée(s)`} />
        <Stat label="En retard" value={late.length} tone="rose" hint="échéance dépassée" />
        <Stat label={workloadLabel(load.workingDays)} value={pct === null ? '—' : `${pct} %`} tone={pct !== null && pct > 100 ? 'rose' : 'indigo'} hint={`${fmtMin(load.minutes)} / ${fmtMin(load.capacityMinutes)}`} />
        <Stat label="Temps saisi" value={fmtMin(minutes)} delta={delta(minutes, minutesPrev)} hint={P.label.toLowerCase()} tone="sky" />
      </div>

      <Section title={`Objectifs${activeOwn.length ? ` · ${reached}/${activeOwn.length} atteint(s)` : ''}`} action={isManager && <Button onClick={() => setSheet('obj')}>Nouvel objectif</Button>}>
        {objs.loading ? <Loading /> : objs.error ? <ErrorBox error={objs.error} /> : own.length === 0 && teamObjs.length === 0 ? <p className="text-sm text-slate-500">Aucun objectif.</p> : (
          <ul className="divide-y divide-slate-100 text-sm">
            {own.map((o) => <ObjRow key={o.id} o={o} canEdit={isManager} today={today} onChange={objs.reload} />)}
            {teamObjs.map((o) => <ObjRow key={o.id} o={o} canEdit={false} today={today} team onChange={objs.reload} />)}
          </ul>
        )}
      </Section>

      <Section title="Tâches ouvertes">
        {open.length === 0 ? <Empty title="Aucune tâche ouverte" /> : <>
          <GlobalChronos tasks={open} events={events.data ?? {}} />
          <div className="grid gap-2 md:grid-cols-2">{open.slice(0, 20).map((t) => <TaskCard key={t.id} t={t} refs={refs.data} events={events.data?.[t.id]} />)}</div>
          {open.length > 20 && <a href="#/taches" className="block text-center text-sm text-brand-600">Voir les {open.length} tâches</a>}
        </>}
      </Section>

      <Section title="Évaluations" info="Privées : visibles uniquement par la personne évaluée, l'auteur et la direction." action={isManager && !me && <Button onClick={() => setSheet('eval')}>Évaluer</Button>}>
        {evals.loading ? <Loading /> : evals.error ? <ErrorBox error={evals.error} /> : (evals.data ?? []).length === 0 ? <p className="text-sm text-slate-500">Aucune évaluation.</p> : (
          <div className="space-y-2">{evals.data!.map((e) => (
            <div key={e.id} className="rounded-2xl border border-slate-200 bg-white/70 p-3 text-sm">
              <div className="mb-1 font-medium">{fmtDate(e.period_start)} → {fmtDate(e.period_end)} <span className="font-normal text-slate-500">· par {profiles.find((x) => x.id === e.author_id)?.full_name ?? '—'}</span></div>
              {e.strengths && <p><b>Points forts :</b> {e.strengths}</p>}
              {e.difficulties && <p><b>Difficultés :</b> {e.difficulties}</p>}
              {e.actions && <p><b>Actions :</b> {e.actions}</p>}
            </div>))}</div>
        )}
      </Section>

      <Sheet open={sheet === 'pwd'} onClose={() => setSheet(null)} title="Changer mon mot de passe">
        {sheet === 'pwd' && <PasswordForm onDone={() => setSheet(null)} />}
      </Sheet>
      <Sheet open={sheet === 'obj'} onClose={() => setSheet(null)} title="Nouvel objectif">
        {sheet === 'obj' && <ObjForm profileId={id} today={today} onDone={() => { setSheet(null); objs.reload() }} />}
      </Sheet>
      <Sheet open={sheet === 'eval'} onClose={() => setSheet(null)} title={`Évaluation · ${p.full_name}`}>
        {sheet === 'eval' && <EvalForm p={p} today={today} onDone={() => { setSheet(null); evals.reload() }} />}
      </Sheet>
    </div>
  )
}

function ObjRow({ o, canEdit, today, team, onChange }: { o: Objective; canEdit: boolean; today: string; team?: boolean; onChange: () => void }) {
  const [editing, setEditing] = useState(false)
  const [val, setVal] = useState(String(o.current ?? 0))
  const [err, setErr] = useState<string | null>(null)
  const past = o.period_end < today
  async function save() {
    const v = Number(val.replace(',', '.'))
    if (!Number.isFinite(v)) { setErr('Valeur invalide.'); return }
    try { await q(supabase.from('objectives').update({ current: v }).eq('id', o.id)); setEditing(false); setErr(null); onChange() } catch (e: any) { setErr(e.message) }
  }
  async function remove() {
    if (!confirm(`Supprimer l'objectif « ${o.label} » ?`)) return
    try { await q(supabase.from('objectives').delete().eq('id', o.id)); onChange() } catch (e: any) { setErr(e.message) }
  }
  return (
    <li className="space-y-1 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <b className={past ? 'text-slate-500' : ''}>{o.label}</b>
        {team && <Badge tone="sky">Équipe</Badge>}
        {past && <Badge>Terminé</Badge>}
        <span className="text-xs text-slate-500">du {fmtDate(o.period_start)} au {fmtDate(o.period_end)}</span>
        {canEdit && !editing && <span className="ml-auto flex gap-1">
          <button className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-brand-600" aria-label="Mettre à jour le réalisé" onClick={() => setEditing(true)}><Pencil className="size-4" /></button>
          <button className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-rose-600" aria-label="Supprimer l'objectif" onClick={remove}><Trash2 className="size-4" /></button>
        </span>}
      </div>
      {editing ? (
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-500">Réalisé</span>
          <input className="input w-28" inputMode="decimal" value={val} onChange={(e) => setVal(e.target.value)} autoFocus onKeyDown={(e) => e.key === 'Enter' && save()} aria-label="Réalisé" />
          <span className="text-xs text-slate-500">/ {o.target ?? '—'} {o.unit ?? ''}</span>
          <Button kind="primary" onClick={save} aria-label="Enregistrer"><Check className="size-4" /></Button>
          <Button kind="ghost" onClick={() => { setEditing(false); setVal(String(o.current ?? 0)) }}>Annuler</Button>
        </div>
      ) : o.target !== null ? <ObjBar o={o} className="max-w-sm" /> : <p className="text-xs text-slate-500">Objectif qualitatif (sans cible chiffrée).</p>}
      {err && <ErrorBox error={err} />}
    </li>
  )
}

function PasswordForm({ onDone }: { onDone: () => void }) {
  const [pwd, setPwd] = useState(''), [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [ok, setOk] = useState(false)
  if (ok) return (
    <div className="space-y-3">
      <p className="text-sm text-emerald-700">Mot de passe modifié. Il sera demandé à la prochaine connexion.</p>
      <Button kind="primary" onClick={onDone}>Fermer</Button>
    </div>
  )
  return (
    <form className="space-y-3" onSubmit={async (e) => {
      e.preventDefault(); setErr(null)
      if (pwd.length < 8) return setErr('8 caractères minimum.')
      if (pwd !== confirm) return setErr('Les deux mots de passe ne correspondent pas.')
      setBusy(true)
      const { error } = await supabase.auth.updateUser({ password: pwd })
      setBusy(false)
      if (error) setErr(error.message); else setOk(true)
    }}>
      <Field label="Nouveau mot de passe"><input className="input" type="password" minLength={8} required autoComplete="new-password" value={pwd} onChange={(e) => setPwd(e.target.value)} /></Field>
      <Field label="Confirmer"><input className="input" type="password" minLength={8} required autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
      {err && <ErrorBox error={err} />}
      <Button kind="primary" type="submit" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</Button>
    </form>
  )
}
