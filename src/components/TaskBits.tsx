import { useEffect, useState } from 'react'
import { CalendarClock, Lock, PauseCircle, Timer, User } from 'lucide-react'
import { supabase, q } from '../lib/supabase'
import { useSession, nameOf } from '../lib/session'
import {
  quadrant, suggestUrgency, isLate, classifyFromAnswers, topPriorities, URGENCY_QUESTIONS, IMPORTANCE_QUESTIONS,
  type Answer, type QualifAnswers, type TaskLike, stageTimes, sumStageTimes, fmtChrono, STAGE_LABEL, deadline, isWaiting, pausedSeconds, localDateKey, type Stage, type StatusEvent, type TaskStatus, type WorkHours, isWorkingNow,
  QUADRANTS,
} from '../lib/metrics'
import { isGabonHoliday } from '../lib/holidays'
import { DescriptionField, DictateInput } from './Dictation'
import { fetchTasks, projectLabel, taskOrigin, localInputToIso, type Refs } from '../lib/api'
import type { Task } from '../lib/types'
import { Badge, Button, ErrorBox, Field, Info, QuadrantBadge, Section, Sheet, StatusBadge, cx, fmtDate } from './ui'
import { ClientSelect } from './ClientSelect'

const QUAD_DOT: Record<string, string> = { Q1: 'bg-rose-500', Q2: 'bg-emerald-500', Q3: 'bg-amber-400', Q4: 'bg-slate-400', A_QUALIFIER: 'bg-slate-300' }

export function TaskCard({ t, refs, compact, events }: { t: Task; refs: Refs | null; compact?: boolean; events?: StatusEvent[] }) {
  const { profiles, settings } = useSession()
  const now = new Date()
  const late = isLate(t, now)
  const due = deadline(t, now)?.toISOString()
  const waiting = isWaiting(t.status)
  return (
    <a href={`#/taches/${t.id}`} className="surface block rounded-xl p-3.5 transition-colors hover:border-slate-300">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-medium leading-snug text-slate-900">{t.title}</div>
          {!compact && <div className="truncate text-xs text-slate-500">{taskOrigin(refs, t)}</div>}
        </div>
        <StatusBadge s={t.status} />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-500">
        {(() => { const q = quadrant(t, now, settings?.urgency_threshold_hours); return (
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-700" title={QUADRANTS[q].title}>
            <span className={cx('size-2 rounded-full', QUAD_DOT[q])} />{q === 'A_QUALIFIER' ? 'À qualifier' : q}
          </span>) })()}
        {t.blocked && <Badge tone="rose"><Lock className="size-3" />Bloquée</Badge>}
        {late && <span className="font-semibold text-rose-700">En retard</span>}
        {waiting && <span className="inline-flex items-center gap-1 text-sky-700"><PauseCircle className="size-3.5" />Temps en pause</span>}
        {waiting && t.return_expected_on && <span className={cx('inline-flex items-center gap-1', t.return_expected_on <= localDateKey(now) && 'font-medium text-rose-600')}>Retour attendu le {fmtDate(t.return_expected_on)}</span>}
        {due && !waiting && <span className={cx('inline-flex items-center gap-1', late && 'font-medium text-rose-600')}><CalendarClock className="size-3.5" />{fmtDate(due, true)}{t.due_revised && ' (révisée)'}{pausedSeconds(t, now) > 0 && ' (pauses incluses)'}</span>}
        <span className="inline-flex items-center gap-1"><User className="size-3.5" />{nameOf(profiles, t.assignee_id)}</span>
      </div>
      {events && <CardChrono t={t} events={events} />}
    </a>
  )
}

/** Question Oui / Non sous forme de deux boutons (un second clic efface la réponse). */
function YesNo({ label, value, onChange }: { label: string; value: Answer; onChange: (v: Answer) => void }) {
  const opt = (v: boolean, text: string) => (
    <button type="button" aria-pressed={value === v} onClick={() => onChange(value === v ? null : v)}
      className={cx('min-h-9 rounded-md border px-3 text-sm font-medium transition-colors',
        value === v ? (v ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-600 bg-slate-600 text-white') : 'border-line bg-white text-slate-700 hover:bg-slate-50')}>
      {text}
    </button>
  )
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <span className="text-sm leading-snug text-slate-700">{label}</span>
      <span className="flex shrink-0 gap-1.5">{opt(true, 'Oui')}{opt(false, 'Non')}</span>
    </div>
  )
}

/** Les 6 questions Oui / Non qui classent urgence et importance. */
export function QualifyQuestions({ answers, onChange }: { answers: QualifAnswers; onChange: (a: QualifAnswers) => void }) {
  const answer = (k: keyof QualifAnswers) => (v: Answer) => onChange({ ...answers, [k]: v })
  return (
    <>
      <div className="text-[13px] font-medium text-slate-500">Urgence</div>
      {URGENCY_QUESTIONS.map((x) => <YesNo key={x.key} label={x.label} value={answers[x.key] ?? null} onChange={answer(x.key)} />)}
      <div className="mt-3 border-t border-line pt-3 text-[13px] font-medium text-slate-500">Importance</div>
      {IMPORTANCE_QUESTIONS.map((x) => <YesNo key={x.key} label={x.label} value={answers[x.key] ?? null} onChange={answer(x.key)} />)}
    </>
  )
}

/** Fiche de tâche : requalifier la tâche en répondant aux questions, puis appliquer. */
export function QualifySection({ t, canEdit, onApply }: { t: Task; canEdit: boolean; onApply: (p: Pick<Task, 'urgency' | 'importance'>) => Promise<void> }) {
  const { settings } = useSession()
  const th = settings?.urgency_threshold_hours ?? 48
  const [answers, setAnswers] = useState<QualifAnswers>({})
  const [busy, setBusy] = useState(false)
  const now = new Date()
  const answered = Object.values(answers).some((v) => v !== null && v !== undefined)
  const next = classifyFromAnswers(answers, !!(t.due_revised ?? t.due_initial))
  const current = quadrant(t, now, th)
  const preview = quadrant({ ...t, ...next }, now, th)
  return (
    <Section title="Classement" collapsible defaultOpen={false} meta={<QuadrantBadge q={current} />}
      info="Répondez aux questions pour recalculer l’urgence et l’importance. Seuls la personne affectée, le créateur ou un responsable peuvent requalifier la tâche.">
      {!canEdit ? <p className="text-sm text-slate-500">Vous ne pouvez pas requalifier cette tâche.</p> : <div className="space-y-3">
        <div><QualifyQuestions answers={answers} onChange={setAnswers} /></div>
        {answered && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <span className="flex items-center gap-2 text-sm text-slate-600">Nouveau classement : <QuadrantBadge q={preview} /></span>
            <span className="flex gap-2">
              <Button type="button" kind="ghost" onClick={() => setAnswers({})}>Effacer</Button>
              <Button type="button" kind="primary" disabled={busy} onClick={async () => {
                setBusy(true); try { await onApply(next); setAnswers({}) } finally { setBusy(false) }
              }}>{busy ? 'Enregistrement…' : 'Appliquer ce classement'}</Button>
            </span>
          </div>
        )}
      </div>}
    </Section>
  )
}

/** Création rapide : titre, client, description, personne, échéance, puis questions qui classent la tâche (Eisenhower). */
export function QuickCreate({ open, onClose, refs, onCreated, defaultProjectId }: { open: boolean; onClose: () => void; refs: Refs | null; onCreated: (t: Task) => void; defaultProjectId?: string }) {
  const { profiles, profile, isManager, settings } = useSession()
  const th = settings?.urgency_threshold_hours ?? 48
  const fromProject = defaultProjectId ? refs?.projects.find((p) => p.id === defaultProjectId) : undefined
  const [f, setF] = useState({ title: '', client_id: fromProject?.client_id ?? '', brief: '', assignee_id: profile?.id ?? '', due: '', urgency: '', importance: '', needs_supplier: false })
  const [answers, setAnswers] = useState<QualifAnswers>({})
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ task: Task; prios: ReturnType<typeof topPriorities> } | null>(null)
  const set = (k: keyof typeof f) => (e: any) => setF({ ...f, [k]: e.target.value })

  // Classement automatique ; un choix manuel (« Ajuster ») reste prioritaire.
  const auto = classifyFromAnswers(answers, !!f.due)
  const urgency = (f.urgency || auto.urgency) as TaskLike['urgency']
  const importance = (f.importance || auto.importance) as TaskLike['importance']
  const preview = quadrant({ due_initial: localInputToIso(f.due), due_revised: null, urgency, importance } as TaskLike, new Date(), th)
  const sugg = f.due ? suggestUrgency({ due_initial: localInputToIso(f.due), due_revised: null }, new Date(), th) : null

  function reset() { setF({ ...f, title: '', brief: '', due: '', urgency: '', importance: '', needs_supplier: false }); setAnswers({}); setDone(null); setError(null) }
  function close() { reset(); onClose() }

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null)
    try {
      const t = await q(supabase.from('tasks').insert({
        title: f.title.trim(), client_id: fromProject?.client_id ?? (f.client_id || null), project_id: defaultProjectId ?? null, brief: f.brief.trim() || null,
        assignee_id: f.assignee_id || null,
        due_initial: localInputToIso(f.due), urgency, importance, needs_supplier: f.needs_supplier,
        status: f.due ? 'a_faire' : 'a_planifier',
      }).select().single()) as Task
      onCreated(t)
      // Les 3 tâches à traiter en priorité pour la personne affectée, nouvelle tâche comprise.
      const who = t.assignee_id ?? profile?.id
      const all = await fetchTasks()
      setDone({ task: t, prios: topPriorities(all.filter((x) => x.assignee_id === who), new Date(), th) })
    } catch (err: any) { setError(err.message) } finally { setBusy(false) }
  }
  const assignable = isManager ? profiles.filter((p) => p.active && p.role !== 'finance') : profiles.filter((p) => p.id === profile?.id)

  if (done) {
    const who = done.task.assignee_id ?? profile?.id
    const rank = done.prios.findIndex((p) => p.t.id === done.task.id)
    return (
      <Sheet open={open} onClose={close} title="Tâche créée">
        <div className="space-y-4">
          <div className="rounded-xl bg-white/80 p-3 ring-1 ring-slate-200">
            <div className="font-semibold">{done.task.title}</div>
            <div className="mt-1.5"><QuadrantBadge q={quadrant(done.task, new Date(), th)} /></div>
            <p className="mt-1.5 text-xs text-slate-500">{rank >= 0 ? `Elle arrive en n° ${rank + 1} des priorités.` : 'Elle ne fait pas partie des 3 priorités du moment.'}</p>
          </div>
          <div>
            <h3 className="mb-2 font-semibold text-slate-900">{who === profile?.id ? 'Vos 3 tâches prioritaires' : `Les 3 tâches prioritaires de ${nameOf(profiles, who ?? null)}`}</h3>
            {done.prios.length === 0 ? <p className="text-sm text-slate-500">Aucune tâche active à proposer.</p> : (
              <ol className="space-y-2">
                {done.prios.map(({ t, q }, i) => (
                  <li key={t.id}><a href={`#/taches/${t.id}`} onClick={close} className={cx('flex gap-3 rounded-xl bg-white/80 p-3 ring-1 hover:ring-brand-300', t.id === done.task.id ? 'ring-brand-400' : 'ring-slate-200')}>
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-500 text-sm font-bold text-white">{i + 1}</span>
                    <span className="min-w-0"><span className="block font-semibold leading-snug">{t.title}</span>
                      <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500"><QuadrantBadge q={q} />{(t.due_revised ?? t.due_initial) && fmtDate(t.due_revised ?? t.due_initial!, true)}</span></span>
                  </a></li>
                ))}
              </ol>
            )}
            <p className="mt-2 text-xs text-slate-500">Ordre : urgent et important (Q1), puis important (Q2), puis par échéance. Les tâches bloquées sont exclues.</p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" onClick={reset}>Créer une autre</Button>
            <Button type="button" kind="primary" onClick={close}>Terminé</Button>
          </div>
        </div>
      </Sheet>
    )
  }

  return (
    <Sheet open={open} onClose={close} title="Nouvelle tâche">
      <form onSubmit={submit} className="space-y-3">
        <DictateInput label="Titre *" autoFocus required value={f.title} onChange={(v) => setF({ ...f, title: v })} placeholder="Ex. Déclinaisons affiche 4x3" />
        <Field label="Client *" hint={fromProject ? `Tâche rattachée à : ${projectLabel(refs, fromProject.id)}` : undefined}>
          <ClientSelect clients={refs?.clients ?? []} required value={fromProject?.client_id ?? f.client_id} onChange={(id) => setF({ ...f, client_id: id })} disabled={!!fromProject} />
        </Field>
        <DescriptionField value={f.brief} onChange={(v) => setF({ ...f, brief: v })} placeholder="Ce qu’il faut produire, pour qui, les contraintes…" />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Personne affectée">
            <select className="input" value={f.assignee_id} onChange={set('assignee_id')}>
              {isManager && <option value="">— À affecter —</option>}
              {assignable.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
            </select>
          </Field>
          <Field label="Échéance"><input className="input" type="datetime-local" value={f.due} onChange={set('due')} /></Field>
        </div>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-brand-500" checked={f.needs_supplier} onChange={(e) => setF({ ...f, needs_supplier: e.target.checked })} />Sous-traitance : fichiers à transmettre à un fournisseur après validation du client (impression…)</label>
        <div className="rounded-xl bg-white/60 p-3 ring-1 ring-slate-200">
          <QualifyQuestions answers={answers} onChange={setAnswers} />
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3 text-sm">
            <span className="text-slate-600">Classement :</span><QuadrantBadge q={preview} />
            {!auto.urgency && sugg && !f.urgency && <span className="text-xs text-slate-500">urgence selon l’échéance (seuil {th} h)</span>}
          </div>
          <details className="mt-2 text-sm">
            <summary className="cursor-pointer text-xs font-semibold text-brand-700">Ajuster le classement à la main</summary>
            <div className="mt-2 grid grid-cols-2 gap-3">
              <Field label="Urgence">
                <select className="input" value={f.urgency} onChange={set('urgency')}>
                  <option value="">Selon les réponses</option><option value="urgent">Urgente</option><option value="non_urgent">Non urgente</option>
                </select>
              </Field>
              <Field label="Importance">
                <select className="input" value={f.importance} onChange={set('importance')}>
                  <option value="">Selon les réponses</option><option value="important">Importante</option><option value="peu_important">Peu importante</option>
                </select>
              </Field>
            </div>
          </details>
        </div>
        {error && <ErrorBox error={error} />}
        <Button kind="primary" className="w-full" disabled={busy}>{busy ? 'Enregistrement…' : 'Créer la tâche'}</Button>
      </form>
    </Sheet>
  )
}

export const taskMatches = (t: TaskLike & { title: string }, s: string) => t.title.toLowerCase().includes(s.trim().toLowerCase())

// ───────── Chronomètres par étape ─────────
/** Re-rend le composant toutes les `ms` millisecondes (pour les chronomètres). */
export function useTick(ms = 1000, on = true) {
  const [, set] = useState(0)
  useEffect(() => {
    if (!on) return
    const id = setInterval(() => set((n) => n + 1), ms)
    return () => clearInterval(id)
  }, [ms, on])
}

const STAGE_ORDER: Stage[] = ['reception', 'production', 'verification', 'retouche', 'client', 'fournisseur', 'pause']
/** Étapes facultatives : affichées seulement si la tâche y est passée. */
const optionalStage = (s: Stage, sec: number, live: boolean) => (s !== 'pause' && s !== 'fournisseur') || sec > 0 || live

export function StageChronos({ t, events }: { t: { status: TaskStatus; received_at: string; delivered_at?: string | null; estimate_minutes?: number | null }; events: StatusEvent[] }) {
  const closed = t.status === 'livree' || t.status === 'annulee'
  useTick(1000, !closed)
  const w = useWorkHours()
  const now = new Date()
  const r = stageTimes(t, events, now, w)
  const off = !r.closed && !isWorkingNow(now, w)
  const est = t.estimate_minutes ? t.estimate_minutes * 60 : null
  return (
    <section className="surface space-y-3 rounded-xl p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 text-[15px] font-semibold text-slate-900">Chronomètre
            <Info>Chaque chronomètre démarre et s’arrête tout seul au changement d’étape. Seules les heures ouvrées comptent ({fmtHM(w.startMin)}–{fmtHM(w.endMin)}{w.lunchStart != null && w.lunchEnd != null ? `, sans la pause ${fmtHM(w.lunchStart)}–${fmtHM(w.lunchEnd)}` : ''}, du lundi au vendredi, hors jours fériés).</Info></h2>
          <p className="text-xs text-slate-500">{r.closed ? 'Arrêté à la clôture.' : isWaiting(t.status) ? `En pause : attente du retour (${STAGE_LABEL[r.current!].toLowerCase()})` : off ? 'En pause : hors heures ouvrées' : r.current ? `En cours : ${STAGE_LABEL[r.current]}` : 'En pause'}</p>
        </div>
        <div className="text-right">
          <div className={cx('num text-2xl font-semibold', r.closed ? 'text-slate-700' : 'text-slate-900')}>{fmtChrono(r.totalSeconds)}</div>
        </div>
      </div>
      <ul className="divide-y divide-line">
        {STAGE_ORDER.filter((s) => optionalStage(s, r.seconds[s], r.current === s)).map((s) => {
          const live = r.current === s
          const sec = r.seconds[s]
          return (
            <li key={s} className={cx('flex items-center justify-between gap-2 py-2 text-sm', sec > 0 || live ? 'text-slate-700' : 'text-slate-400')}>
              <span className="flex items-center gap-2">
                <span className={cx('size-1.5 rounded-full', live ? (off ? 'bg-brand-200' : 'bg-brand-500') : sec > 0 ? 'bg-slate-400' : 'bg-slate-200')} />
                {STAGE_LABEL[s]}{s === 'retouche' && r.retouches > 0 && <span className="text-xs text-slate-500">({r.retouches}×)</span>}
                {(s === 'verification' || s === 'client') && <span className="text-xs text-slate-400">attente, hors total</span>}
                {s === 'fournisseur' && <span className="text-xs text-slate-400">hors total</span>}
              </span>
              <span className={cx('num', live ? 'font-semibold text-brand-700' : '')}>{fmtChrono(sec)}</span>
            </li>
          )
        })}
      </ul>
      {est !== null && (
        <p className={cx('text-xs', r.seconds.production + r.seconds.retouche > est ? 'font-medium text-rose-700' : 'text-slate-500')}>
          Production + retouches : {fmtChrono(r.seconds.production + r.seconds.retouche)} pour {fmtChrono(est)} estimées.
        </p>
      )}
    </section>
  )
}

/** Mini-chronomètre d'une carte : étape en cours + temps total depuis la réception. */
function CardChrono({ t, events }: { t: Task; events: StatusEvent[] }) {
  const closed = t.status === 'livree' || t.status === 'annulee'
  useTick(1000, !closed)
  const w = useWorkHours()
  const now = new Date()
  const r = stageTimes(t, events, now, w)
  const off = !r.closed && !isWorkingNow(now, w)
  return (
    <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-line pt-2 text-xs text-slate-500">
      <span className="inline-flex items-center gap-1">
        <Timer className={cx('size-3.5', r.current ? 'text-brand-600' : 'text-slate-400')} />
        {r.current ? <>{STAGE_LABEL[r.current]} <b className="num font-medium text-slate-800">{fmtChrono(r.seconds[r.current])}</b>{(off || isWaiting(t.status)) && <span className="text-slate-400">(pause)</span>}</> : 'Chronomètre arrêté'}
      </span>
      <span>Total <b className="num font-medium text-slate-800">{fmtChrono(r.totalSeconds)}</b></span>
    </div>
  )
}

/** Chronomètre global : cumul des chronomètres des tâches affichées. */
export function GlobalChronos({ tasks, events }: { tasks: Task[]; events: Record<string, StatusEvent[]> }) {
  const running = tasks.some((t) => t.status !== 'livree' && t.status !== 'annulee')
  useTick(1000, running)
  const now = new Date()
  const w = useWorkHours()
  const off = !isWorkingNow(now, w)
  const g = sumStageTimes(tasks.map((t) => stageTimes(t, events[t.id] ?? [], now, w)))
  return (
    <section className="surface mb-4 rounded-xl p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-baseline gap-2 text-sm font-semibold text-slate-900">Temps cumulé
          <span className="text-xs font-normal text-slate-500">{tasks.length} tâche{tasks.length > 1 ? 's' : ''} · {g.running} chronomètre{g.running > 1 ? 's' : ''} {off ? 'en pause (hors heures ouvrées)' : 'en marche'}</span></h2>
        <span className="num text-xl font-semibold text-slate-900">{fmtChrono(g.totalSeconds)}</span>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-x-4 gap-y-2 text-xs lg:grid-cols-6">
        {STAGE_ORDER.filter((s) => optionalStage(s, g.seconds[s], false)).map((s) => (
          <div key={s}>
            <div className="text-slate-500">{STAGE_LABEL[s]}</div>
            <div className="num mt-0.5 font-medium text-slate-800">{fmtChrono(g.seconds[s])}</div>
          </div>
        ))}
      </div>
    </section>
  )
}

/** Heures ouvrées de l'agence (paramètres) + jours fériés du Gabon. */
export function useWorkHours(): WorkHours {
  const { settings } = useSession()
  return {
    startMin: settings?.work_day_start ?? 480, endMin: settings?.work_day_end ?? 1020,
    lunchStart: settings ? settings.lunch_start : 720, lunchEnd: settings ? settings.lunch_end : 780,
    tz: settings?.timezone ?? 'Africa/Libreville', isHoliday: isGabonHoliday,
  }
}

const fmtHM = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
