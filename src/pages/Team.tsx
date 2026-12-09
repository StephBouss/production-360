import { useState } from 'react'
import { useWorkHours } from '../components/TaskBits'
import { Copy, UserPlus, Trash2 } from 'lucide-react'
import { supabase, q } from '../lib/supabase'
import { useSession, nameOf } from '../lib/session'
import { useAsync } from '../lib/useAsync'
import { fetchTasks } from '../lib/api'
import { workload, workloadLabel, formatXAF, localDateKey, objectiveProgress } from '../lib/metrics'
import type { Profile, Role } from '../lib/types'
import { Badge, Button, Card, Empty, ErrorBox, Field, Loading, PageHeader, Section, Sheet, fmtDate, fmtMin } from '../components/ui'
import { parseXaf } from './Clients'

export const ROLE: Record<Role, string> = { admin: 'Direction / admin', manager: 'Responsable Production', member: 'Collaborateur', finance: 'Finance' }
export const FIN = { none: 'Aucun', read: 'Lecture', write: 'Lecture + saisie' } as const

export default function Team() {
  const { profiles, profile, isManager, isAdmin, financeRead, financeWrite, reload: reloadSession, settings } = useSession()
  const work = useWorkHours()
  const tz = settings?.timezone ?? 'Africa/Libreville'
  const tasks = useAsync(fetchTasks, [])
  const costs = useAsync(async () => financeRead ? (await q(supabase.from('profile_costs').select('*'))) as any[] : [], [financeRead])
  const evals = useAsync(async () => (await q(supabase.from('evaluations').select('*').order('created_at', { ascending: false }))) as any[], [])
  const objs = useAsync(async () => (await q(supabase.from('objectives').select('*').order('period_end', { ascending: false }))) as any[], [])
  const [edit, setEdit] = useState<Profile | null>(null)
  const [evalFor, setEvalFor] = useState<Profile | null>(null)
  const [objFor, setObjFor] = useState<Profile | null | 'equipe'>(null)
  const [creating, setCreating] = useState(false)
  const now = new Date()

  const visible = isManager ? profiles : profiles.filter((p) => p.id === profile?.id)
  if (tasks.loading) return <Loading />
  if (tasks.error) return <ErrorBox error={tasks.error} onRetry={tasks.reload} />

  return (
    <div className="space-y-4">
      <PageHeader title="Équipe" subtitle={isManager ? 'Membres, charge de la semaine, évaluations et objectifs' : 'Mon profil, mes évaluations et objectifs'}
        actions={isManager && <Button kind="primary" onClick={() => setCreating(true)}><UserPlus className="size-4" /> Nouveau membre</Button>} />

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {visible.map((p) => {
          const w = workload((tasks.data ?? []).filter((t) => t.assignee_id === p.id), p.weekly_capacity_minutes, now, work)
          const cost = costs.data?.find((c) => c.profile_id === p.id)
          const pct = w.taux === null ? null : Math.round(w.taux * 100)
          return (
            <Card key={p.id} className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <a href={`#/equipe/${p.id}`} className="font-semibold hover:text-brand-600">{p.full_name || p.email}</a>
                  <div className="text-xs text-slate-500">{ROLE[p.role]}{p.finance !== 'none' && ` · finances : ${FIN[p.finance].toLowerCase()}`}</div>
                </div>
                {!p.active && <Badge>Inactif</Badge>}
              </div>
              <div>
                <div className="flex justify-between text-xs text-slate-600">
                  <span>{workloadLabel(w.workingDays)} : {fmtMin(w.minutes)} / {fmtMin(w.capacityMinutes)}</span>
                  <span>{pct === null ? 'Non calculable' : `${pct} %`}{pct !== null && pct > 100 && ' · surcharge'}</span>
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100" role="img" aria-label={`Charge ${pct ?? 'non calculable'} %`}>
                  <div className={pct !== null && pct > 100 ? 'h-full bg-rose-500' : 'h-full bg-brand-500'} style={{ width: `${Math.min(pct ?? 0, 100)}%` }} />
                </div>
                <div className="mt-1 text-xs text-slate-500">{w.open} tâche(s) ouvertes{w.sansEstimation > 0 && ` · ${w.sansEstimation} sans estimation`}</div>
              </div>
              {financeRead && <div className="text-xs text-slate-600">Coût horaire : {cost ? formatXAF(Number(cost.hourly_cost_xaf)) : 'non renseigné'}</div>}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-3 text-sm font-medium">
                <a href={`#/equipe/${p.id}`} className="min-h-9 content-center text-brand-700 hover:underline">Ouvrir</a>
                {(isAdmin || financeWrite || p.id === profile?.id) && <button type="button" className="min-h-9 text-slate-600 hover:text-slate-900" onClick={() => setEdit(p)}>Modifier</button>}
                {isManager && p.id !== profile?.id && <button type="button" className="min-h-9 text-slate-600 hover:text-slate-900" onClick={() => setEvalFor(p)}>Évaluer</button>}
                {isManager && <button type="button" className="min-h-9 text-slate-600 hover:text-slate-900" onClick={() => setObjFor(p)}>Objectif</button>}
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
              {o.target !== null && <ObjBar o={o} className="ml-auto w-40" />}
            </li>))}</ul>
        )}
      </Section>

      <Section title="Évaluations" info="Privées : visibles uniquement par la personne évaluée, l'auteur et la direction.">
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

      <Sheet open={creating} onClose={() => setCreating(false)} title="Nouveau membre de l'équipe">
        {creating && <MemberCreateForm isAdmin={isAdmin} financeWrite={financeWrite} today={localDateKey(now, tz)}
          onCreated={() => { reloadSession(); objs.reload(); costs.reload() }} onClose={() => setCreating(false)} />}
      </Sheet>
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

export function useRun(onDone: () => void) {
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

export function EvalForm({ p, today, onDone }: { p: Profile; today: string; onDone: () => void }) {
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

export function ObjForm({ profileId, today, onDone }: { profileId: string | null; today: string; onDone: () => void }) {
  const [label, setLabel] = useState(''); const [target, setTarget] = useState(''); const [unit, setUnit] = useState('')
  const [start, setStart] = useState(today.slice(0, 8) + '01'); const [end, setEnd] = useState(today)
  const s = useRun(onDone)
  return (
    <div className="space-y-3">
      <Field label="Objectif"><input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Ex. 90 % des remises dans les délais" /></Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Cible (facultatif)"><input className="input" inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} /></Field>
        <Field label="Unité"><input className="input" value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="%, tâches, h…" list="obj-units" /></Field>
      </div>
      <datalist id="obj-units"><option value="%" /><option value="tâches" /><option value="livrables" /><option value="heures" /><option value="FCFA" /></datalist>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Du"><input type="date" className="input" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label="Au"><input type="date" className="input" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
      </div>
      {s.err && <ErrorBox error={s.err} />}
      <Button kind="primary" className="w-full" disabled={s.busy || !label.trim()} onClick={() => s.run(() => q(supabase.from('objectives').insert({
        profile_id: profileId, label: label.trim(), unit: unit.trim() || null, target: target ? Number(target.replace(',', '.')) : null, period_start: start, period_end: end })))}>Créer</Button>
    </div>
  )
}

export function ObjBar({ o, className }: { o: { target: number | null; current: number | null; unit?: string | null }; className?: string }) {
  const p = objectiveProgress(o)
  if (!p) return null
  return (
    <div className={className}>
      <div className="flex justify-between text-xs text-slate-600"><span>{o.current ?? 0} / {o.target}{o.unit ? ` ${o.unit}` : ''}</span><span className={p.reached ? 'font-semibold text-emerald-600' : ''}>{p.pct} %</span></div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100" role="img" aria-label={`Avancement ${p.pct} %`}>
        <div className={p.reached ? 'h-full bg-emerald-500' : 'h-full bg-brand-500'} style={{ width: `${p.bar}%` }} />
      </div>
    </div>
  )
}

interface DraftObj { label: string; target: string; unit: string; start: string; end: string }

function MemberCreateForm({ isAdmin, financeWrite, today, onCreated, onClose }: { isAdmin: boolean; financeWrite: boolean; today: string; onCreated: () => void; onClose: () => void }) {
  const monthEnd = (() => { const [y, m] = today.split('-').map(Number); const d = new Date(Date.UTC(y, m, 0)); return d.toISOString().slice(0, 10) })()
  const blank = (): DraftObj => ({ label: '', target: '', unit: '', start: today.slice(0, 8) + '01', end: monthEnd })
  const [name, setName] = useState(''); const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('member'); const [fin, setFin] = useState<'none' | 'read' | 'write'>('none')
  const [cap, setCap] = useState('40'); const [hc, setHc] = useState('')
  const [objs, setObjs] = useState<DraftObj[]>([blank()])
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState<{ id: string; email: string; full_name: string; temp_password: string; warnings: string[] } | null>(null)
  const [copied, setCopied] = useState(false)
  const setObj = (i: number, k: keyof DraftObj, v: string) => setObjs((l) => l.map((o, j) => (j === i ? { ...o, [k]: v } : o)))

  if (done) return (
    <div className="space-y-3">
      <div className="rounded-2xl bg-emerald-50 p-3 text-sm text-emerald-800 ring-1 ring-emerald-200">
        <b>{done.full_name}</b> a été ajouté(e) à l'équipe. Son espace personnel est prêt.
      </div>
      <div className="rounded-2xl border border-slate-200 bg-white p-3 text-sm">
        <div className="mb-1 font-medium">Accès à transmettre</div>
        <div>Adresse : <b>{done.email}</b></div>
        <div>Mot de passe provisoire : <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">{done.temp_password}</code></div>
        <p className="mt-2 text-xs text-slate-500">Ce mot de passe ne sera plus affiché. Transmettez-le par un canal privé ; à sa première connexion, la personne le remplace depuis « Mon espace » → « Changer mon mot de passe ».</p>
        <Button className="mt-2" onClick={async () => { await navigator.clipboard?.writeText(`Production 360 — ${location.origin}\nAdresse : ${done.email}\nMot de passe provisoire : ${done.temp_password}`); setCopied(true) }}>
          <Copy className="size-4" /> {copied ? 'Copié' : 'Copier les accès'}</Button>
      </div>
      {done.warnings.length > 0 && <ErrorBox error={done.warnings.join(' ')} />}
      <div className="flex gap-2">
        <a href={`#/equipe/${done.id}`} onClick={onClose} className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl bg-brand-500 px-4 text-sm font-semibold text-white">Ouvrir son espace</a>
        <Button className="flex-1" onClick={onClose}>Fermer</Button>
      </div>
    </div>
  )

  async function submit() {
    setBusy(true); setErr(null)
    try {
      const h = Number(cap); if (!Number.isInteger(h) || h < 0 || h > 80) throw new Error('Capacité invalide (0 à 80 h).')
      if (!name.trim()) throw new Error('Indiquez le nom.')
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) throw new Error('Adresse e-mail invalide.')
      const objectives = objs.filter((o) => o.label.trim()).map((o) => {
        const t = o.target.trim() ? Number(o.target.replace(',', '.')) : null
        if (t !== null && !Number.isFinite(t)) throw new Error(`Cible invalide pour « ${o.label} ».`)
        if (o.end < o.start) throw new Error(`Période invalide pour « ${o.label} ».`)
        return { label: o.label.trim(), unit: o.unit.trim() || null, target: t, period_start: o.start, period_end: o.end }
      })
      const body: any = { email: email.trim().toLowerCase(), full_name: name.trim(), role: isAdmin ? role : 'member', finance: isAdmin ? fin : 'none', weekly_capacity_hours: h, objectives }
      if (financeWrite && hc.trim()) { const v = parseXaf(hc); if (v === null) throw new Error('Coût horaire invalide.'); body.hourly_cost_xaf = v }
      const { data, error } = await supabase.functions.invoke('create-member', { body })
      if (error) {
        let msg = error.message
        try { const j = await (error as any).context?.json?.(); if (j?.error) msg = j.error } catch { /* réponse non JSON */ }
        throw new Error(msg)
      }
      setDone(data); onCreated()
    } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }

  return (
    <div className="space-y-3">
      <Field label="Nom complet"><input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" /></Field>
      <Field label="Adresse e-mail" hint="Sert d'identifiant de connexion."><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" /></Field>
      {isAdmin ? <div className="grid grid-cols-2 gap-2">
        <Field label="Rôle"><select className="input" value={role} onChange={(e) => setRole(e.target.value as Role)}>
          {Object.entries(ROLE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Accès aux finances"><select className="input" value={fin} onChange={(e) => setFin(e.target.value as any)}>
          {Object.entries(FIN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      </div> : <p className="text-xs text-slate-500">Le membre est créé comme collaborateur, sans accès aux finances. Seule la direction peut changer ces droits.</p>}
      <div className="grid grid-cols-2 gap-2">
        <Field label="Capacité (h / semaine)"><input className="input" inputMode="numeric" value={cap} onChange={(e) => setCap(e.target.value)} /></Field>
        {financeWrite && <Field label="Coût horaire (FCFA)"><input className="input" inputMode="numeric" value={hc} onChange={(e) => setHc(e.target.value)} placeholder="Facultatif" /></Field>}
      </div>

      <div className="space-y-2 rounded-2xl border border-slate-200 bg-white/60 p-3">
        <div className="flex items-center justify-between"><span className="text-sm font-semibold">Objectifs</span>
          <Button kind="ghost" onClick={() => setObjs((l) => [...l, blank()])}>+ Ajouter</Button></div>
        {objs.map((o, i) => (
          <div key={i} className="space-y-2 border-t border-slate-100 pt-2 first:border-0 first:pt-0">
            <div className="flex gap-2">
              <input className="input flex-1" placeholder="Ex. Livrer 20 visuels dans les délais" value={o.label} onChange={(e) => setObj(i, 'label', e.target.value)} aria-label={`Objectif ${i + 1}`} />
              {objs.length > 1 && <button className="px-2 text-slate-400 hover:text-rose-600" aria-label="Retirer l'objectif" onClick={() => setObjs((l) => l.filter((_, j) => j !== i))}><Trash2 className="size-4" /></button>}
            </div>
            <div className="grid grid-cols-4 gap-2">
              <input className="input" inputMode="decimal" placeholder="Cible" value={o.target} onChange={(e) => setObj(i, 'target', e.target.value)} aria-label="Cible" />
              <input className="input" placeholder="Unité" list="obj-units" value={o.unit} onChange={(e) => setObj(i, 'unit', e.target.value)} aria-label="Unité" />
              <input type="date" className="input col-span-2 sm:col-span-1" value={o.start} onChange={(e) => setObj(i, 'start', e.target.value)} aria-label="Début" />
              <input type="date" className="input col-span-2 sm:col-span-1" value={o.end} onChange={(e) => setObj(i, 'end', e.target.value)} aria-label="Fin" />
            </div>
          </div>
        ))}
        <datalist id="obj-units"><option value="%" /><option value="tâches" /><option value="livrables" /><option value="heures" /><option value="FCFA" /></datalist>
      </div>
      {err && <ErrorBox error={err} />}
      <Button kind="primary" className="w-full" disabled={busy || !name.trim() || !email.trim()} onClick={submit}>{busy ? 'Création…' : 'Créer le membre'}</Button>
    </div>
  )
}
