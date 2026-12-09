import { useState } from 'react'
import { supabase, q } from '../lib/supabase'
import { useSession, nameOf } from '../lib/session'
import { useAsync } from '../lib/useAsync'
import { fetchTasks } from '../lib/api'
import { workload, formatXAF, localDateKey } from '../lib/metrics'
import type { Profile, Role } from '../lib/types'
import { Badge, Button, Card, Empty, ErrorBox, Field, Loading, PageHeader, Section, Sheet, fmtDate, fmtMin } from '../components/ui'
import { parseXaf } from './Clients'

const ROLE: Record<Role, string> = { admin: 'Direction / admin', manager: 'Responsable Production', member: 'Collaborateur', finance: 'Finance' }
const FIN = { none: 'Aucun', read: 'Lecture', write: 'Lecture + saisie' } as const

export default function Team() {
  const { profiles, profile, isManager, isAdmin, financeRead, financeWrite, reload: reloadSession, settings } = useSession()
  const tz = settings?.timezone ?? 'Africa/Libreville'
  const tasks = useAsync(fetchTasks, [])
  const costs = useAsync(async () => financeRead ? (await q(supabase.from('profile_costs').select('*'))) as any[] : [], [financeRead])
  const evals = useAsync(async () => (await q(supabase.from('evaluations').select('*').order('created_at', { ascending: false }))) as any[], [])
  const objs = useAsync(async () => (await q(supabase.from('objectives').select('*').order('period_end', { ascending: false }))) as any[], [])
  const [edit, setEdit] = useState<Profile | null>(null)
  const [evalFor, setEvalFor] = useState<Profile | null>(null)
  const [objFor, setObjFor] = useState<Profile | null | 'equipe'>(null)
  const now = new Date()

  const visible = isManager ? profiles : profiles.filter((p) => p.id === profile?.id)
  if (tasks.loading) return <Loading />
  if (tasks.error) return <ErrorBox error={tasks.error} onRetry={tasks.reload} />

  return (
    <div className="space-y-4">
      <PageHeader title="Équipe" subtitle={isManager ? 'Membres, charge des 7 prochains jours, évaluations et objectifs' : 'Mon profil, mes évaluations et objectifs'} />

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {visible.map((p) => {
          const w = workload((tasks.data ?? []).filter((t) => t.assignee_id === p.id), p.weekly_capacity_minutes, now)
          const cost = costs.data?.find((c) => c.profile_id === p.id)
          const pct = w.taux === null ? null : Math.round(w.taux * 100)
          return (
            <Card key={p.id} className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold">{p.full_name || p.email}</div>
                  <div className="text-xs text-slate-500">{ROLE[p.role]}{p.finance !== 'none' && ` · finances : ${FIN[p.finance].toLowerCase()}`}</div>
                </div>
                {!p.active && <Badge>Inactif</Badge>}
              </div>
              <div>
                <div className="flex justify-between text-xs text-slate-600">
                  <span>Charge 7 j : {fmtMin(w.minutes)} / {fmtMin(w.capacityMinutes)}</span>
                  <span>{pct === null ? 'Non calculable' : `${pct} %`}{pct !== null && pct > 100 && ' · surcharge'}</span>
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100" role="img" aria-label={`Charge ${pct ?? 'non calculable'} %`}>
                  <div className={pct !== null && pct > 100 ? 'h-full bg-rose-500' : 'h-full bg-brand-500'} style={{ width: `${Math.min(pct ?? 0, 100)}%` }} />
                </div>
                <div className="mt-1 text-xs text-slate-500">{w.open} tâche(s) ouvertes{w.sansEstimation > 0 && ` · ${w.sansEstimation} sans estimation`}</div>
              </div>
              {financeRead && <div className="text-xs text-slate-600">Coût horaire : {cost ? formatXAF(Number(cost.hourly_cost_xaf)) : 'non renseigné'}</div>}
              <div className="flex flex-wrap gap-2">
                {(isAdmin || financeWrite || p.id === profile?.id) && <Button onClick={() => setEdit(p)}>Modifier</Button>}
                {isManager && p.id !== profile?.id && <Button onClick={() => setEvalFor(p)}>Évaluer</Button>}
                {isManager && <Button kind="ghost" onClick={() => setObjFor(p)}>Objectif</Button>}
              </div>
            </Card>
          )
        })}
      </div>

      <Section title="Objectifs" action={isManager && <Button onClick={() => setObjFor('equipe')}>Objectif d'équipe</Button>}>
        {objs.loading ? <Loading /> : objs.error ? <ErrorBox error={objs.error} /> : (objs.data ?? []).length === 0 ? <p className="text-sm text-slate-500">Aucun objectif.</p> : (
          <ul className="divide-y divide-slate-100 text-sm">{objs.data!.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center gap-2 py-2">
              <b>{o.label}</b><Badge>{o.profile_id ? nameOf(profiles, o.profile_id) : 'Équipe'}</Badge>
              <span className="text-slate-500">du {fmtDate(o.period_start)} au {fmtDate(o.period_end)}</span>
              {o.target !== null && <span className="ml-auto">{o.current ?? 0} / {o.target}</span>}
            </li>))}</ul>
        )}
      </Section>

      <Section title="Évaluations">
        <p className="text-xs text-slate-500">Privées : visibles uniquement par la personne évaluée, l'auteur et la direction.</p>
        {evals.loading ? <Loading /> : evals.error ? <ErrorBox error={evals.error} /> : (evals.data ?? []).length === 0 ? <Empty title="Aucune évaluation" /> : (
          <div className="space-y-2">{evals.data!.map((e) => (
            <div key={e.id} className="rounded-2xl border border-slate-200 bg-white/70 p-3 text-sm">
              <div className="mb-1 font-medium">{nameOf(profiles, e.profile_id)} <span className="font-normal text-slate-500">· {fmtDate(e.period_start)} → {fmtDate(e.period_end)} · par {nameOf(profiles, e.author_id)}</span></div>
              {e.strengths && <p><b>Points forts :</b> {e.strengths}</p>}
              {e.difficulties && <p><b>Difficultés :</b> {e.difficulties}</p>}
              {e.actions && <p><b>Actions :</b> {e.actions}</p>}
            </div>))}</div>
        )}
      </Section>

      <Sheet open={!!edit} onClose={() => setEdit(null)} title="Modifier le profil">
        {edit && <ProfileForm p={edit} isAdmin={isAdmin} canProfile={isAdmin || edit.id === profile?.id} financeWrite={financeWrite} cost={costs.data?.find((c) => c.profile_id === edit.id)}
          onDone={() => { setEdit(null); reloadSession(); costs.reload() }} />}
      </Sheet>
      <Sheet open={!!evalFor} onClose={() => setEvalFor(null)} title={`Évaluation · ${evalFor?.full_name ?? ''}`}>
        {evalFor && <EvalForm p={evalFor} today={localDateKey(now, tz)} onDone={() => { setEvalFor(null); evals.reload() }} />}
      </Sheet>
      <Sheet open={!!objFor} onClose={() => setObjFor(null)} title="Nouvel objectif">
        {objFor && <ObjForm profileId={objFor === 'equipe' ? null : objFor.id} today={localDateKey(now, tz)} onDone={() => { setObjFor(null); objs.reload() }} />}
      </Sheet>
    </div>
  )
}

function useRun(onDone: () => void) {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null)
  return { busy, err, run: async (fn: () => Promise<any>) => { setBusy(true); setErr(null); try { await fn(); onDone() } catch (e: any) { setErr(e.message) } finally { setBusy(false) } } }
}

function ProfileForm({ p, isAdmin, canProfile, financeWrite, cost, onDone }: { p: Profile; isAdmin: boolean; canProfile: boolean; financeWrite: boolean; cost?: any; onDone: () => void }) {
  const [name, setName] = useState(p.full_name); const [role, setRole] = useState(p.role); const [fin, setFin] = useState(p.finance)
  const [cap, setCap] = useState(String(Math.round(p.weekly_capacity_minutes / 60))); const [active, setActive] = useState(p.active)
  const [hc, setHc] = useState(cost ? String(cost.hourly_cost_xaf) : '')
  const s = useRun(onDone)
  return (
    <div className="space-y-3">
      <Field label="Nom complet"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Capacité hebdomadaire (heures)"><input className="input" inputMode="numeric" value={cap} onChange={(e) => setCap(e.target.value)} /></Field>
      {isAdmin && <>
        <Field label="Rôle"><select className="input" value={role} onChange={(e) => setRole(e.target.value as Role)}>
          {Object.entries(ROLE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Accès aux finances"><select className="input" value={fin} onChange={(e) => setFin(e.target.value as any)}>
          {Object.entries(FIN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Compte actif</label>
      </>}
      {financeWrite && <Field label="Coût horaire interne (FCFA)" hint="Sert à estimer la marge. Visible des seuls profils finance.">
        <input className="input" inputMode="numeric" value={hc} onChange={(e) => setHc(e.target.value)} /></Field>}
      {s.err && <ErrorBox error={s.err} />}
      <Button kind="primary" className="w-full" disabled={s.busy} onClick={() => s.run(async () => {
        const h = Number(cap); if (!Number.isInteger(h) || h < 0 || h > 80) throw new Error('Capacité invalide (0 à 80 h).')
        const patch: any = { full_name: name.trim(), weekly_capacity_minutes: h * 60 }
        if (isAdmin) Object.assign(patch, { role, finance: fin, active })
        if (canProfile) await q(supabase.from('profiles').update(patch).eq('id', p.id))
        if (financeWrite) { const v = parseXaf(hc); if (v !== null) await q(supabase.from('profile_costs').upsert({ profile_id: p.id, hourly_cost_xaf: v })) }
      })}>Enregistrer</Button>
    </div>
  )
}

function EvalForm({ p, today, onDone }: { p: Profile; today: string; onDone: () => void }) {
  const [start, setStart] = useState(today.slice(0, 8) + '01'); const [end, setEnd] = useState(today)
  const [a, setA] = useState(''); const [b, setB] = useState(''); const [c, setC] = useState('')
  const s = useRun(onDone)
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <Field label="Du"><input type="date" className="input" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label="Au"><input type="date" className="input" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
      </div>
      <Field label="Points forts"><textarea className="input min-h-16" value={a} onChange={(e) => setA(e.target.value)} /></Field>
      <Field label="Difficultés (contexte, causes)"><textarea className="input min-h-16" value={b} onChange={(e) => setB(e.target.value)} /></Field>
      <Field label="Actions convenues"><textarea className="input min-h-16" value={c} onChange={(e) => setC(e.target.value)} /></Field>
      <p className="text-xs text-slate-500">Les chiffres bruts restent visibles ; les retards dus au client, au brief, à une dépendance ou à une autre personne ne sont pas imputés.</p>
      {s.err && <ErrorBox error={s.err} />}
      <Button kind="primary" className="w-full" disabled={s.busy || !(a || b || c)} onClick={() => s.run(() => q(supabase.from('evaluations').insert({
        profile_id: p.id, period_start: start, period_end: end, strengths: a || null, difficulties: b || null, actions: c || null })))}>Enregistrer</Button>
    </div>
  )
}

function ObjForm({ profileId, today, onDone }: { profileId: string | null; today: string; onDone: () => void }) {
  const [label, setLabel] = useState(''); const [target, setTarget] = useState('')
  const [start, setStart] = useState(today.slice(0, 8) + '01'); const [end, setEnd] = useState(today)
  const s = useRun(onDone)
  return (
    <div className="space-y-3">
      <Field label="Objectif"><input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Ex. 90 % des remises dans les délais" /></Field>
      <Field label="Cible (facultatif)"><input className="input" inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} /></Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Du"><input type="date" className="input" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label="Au"><input type="date" className="input" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
      </div>
      {s.err && <ErrorBox error={s.err} />}
      <Button kind="primary" className="w-full" disabled={s.busy || !label.trim()} onClick={() => s.run(() => q(supabase.from('objectives').insert({
        profile_id: profileId, label: label.trim(), target: target ? Number(target.replace(',', '.')) : null, period_start: start, period_end: end })))}>Créer</Button>
    </div>
  )
}
