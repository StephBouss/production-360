import { useState } from 'react'
import { CalendarClock, Lock, User } from 'lucide-react'
import { supabase, q } from '../lib/supabase'
import { useSession, nameOf } from '../lib/session'
import {
  quadrant, suggestUrgency, isLate, classifyFromAnswers, topPriorities, URGENCY_QUESTIONS, IMPORTANCE_QUESTIONS,
  type Answer, type QualifAnswers, type TaskLike,
} from '../lib/metrics'
import { fetchTasks, projectLabel, localInputToIso, type Refs } from '../lib/api'
import type { Task } from '../lib/types'
import { Badge, Button, ErrorBox, Field, QuadrantBadge, Sheet, StatusBadge, cx, fmtDate } from './ui'

export function TaskCard({ t, refs, compact }: { t: Task; refs: Refs | null; compact?: boolean }) {
  const { profiles, settings } = useSession()
  const now = new Date()
  const late = isLate(t, now)
  const due = t.due_revised ?? t.due_initial
  return (
    <a href={`#/taches/${t.id}`} className="glass block rounded-2xl p-3.5 transition hover:bg-white/90 active:scale-[.99]">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold leading-snug text-slate-900">{t.title}</div>
          {!compact && <div className="truncate text-xs text-slate-500">{projectLabel(refs, t.project_id) ?? (t.is_internal ? 'Travail interne' : 'Sans projet')}</div>}
        </div>
        <StatusBadge s={t.status} />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
        <QuadrantBadge q={quadrant(t, now, settings?.urgency_threshold_hours)} />
        {t.blocked && <Badge tone="rose"><Lock className="size-3" />Bloquée</Badge>}
        {late && <Badge tone="rose">En retard</Badge>}
        {due && <span className={cx('inline-flex items-center gap-1', late && 'font-semibold text-rose-600')}><CalendarClock className="size-3.5" />{fmtDate(due, true)}{t.due_revised && ' (révisée)'}</span>}
        <span className="inline-flex items-center gap-1"><User className="size-3.5" />{nameOf(profiles, t.assignee_id)}</span>
      </div>
    </a>
  )
}

/** Question Oui / Non sous forme de deux boutons (un second clic efface la réponse). */
function YesNo({ label, value, onChange }: { label: string; value: Answer; onChange: (v: Answer) => void }) {
  const opt = (v: boolean, text: string) => (
    <button type="button" aria-pressed={value === v} onClick={() => onChange(value === v ? null : v)}
      className={cx('min-h-9 rounded-lg border px-3 text-sm font-semibold transition',
        value === v ? (v ? 'border-brand-500 bg-brand-500 text-white' : 'border-slate-500 bg-slate-600 text-white') : 'border-slate-200 bg-white/80 text-slate-700 hover:bg-white')}>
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
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-400">Urgence</div>
      {URGENCY_QUESTIONS.map((x) => <YesNo key={x.key} label={x.label} value={answers[x.key] ?? null} onChange={answer(x.key)} />)}
      <div className="mt-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Importance</div>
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
    <section className="glass space-y-2 rounded-2xl p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[17px] font-semibold text-slate-900">Classement de la tâche</h2>
        <span className="flex items-center gap-1.5 text-sm text-slate-600">Actuel : <QuadrantBadge q={current} /></span>
      </div>
      {!canEdit ? <p className="text-sm text-slate-500">Seuls la personne affectée, le créateur ou un responsable peuvent requalifier la tâche.</p> : <>
        <p className="text-sm text-slate-600">Répondez aux questions pour recalculer l’urgence et l’importance.</p>
        <div className="rounded-xl bg-white/60 p-3 ring-1 ring-slate-200"><QualifyQuestions answers={answers} onChange={setAnswers} /></div>
        {answered && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
            <span className="flex items-center gap-2 text-sm text-slate-600">Nouveau classement : <QuadrantBadge q={preview} /></span>
            <span className="flex gap-2">
              <Button type="button" kind="ghost" onClick={() => setAnswers({})}>Effacer</Button>
              <Button type="button" kind="primary" disabled={busy} onClick={async () => {
                setBusy(true); try { await onApply(next); setAnswers({}) } finally { setBusy(false) }
              }}>{busy ? 'Enregistrement…' : 'Appliquer ce classement'}</Button>
            </span>
          </div>
        )}
      </>}
    </section>
  )
}

/** Création rapide : titre, projet, personne, échéance, puis questions qui classent la tâche (Eisenhower). */
export function QuickCreate({ open, onClose, refs, onCreated }: { open: boolean; onClose: () => void; refs: Refs | null; onCreated: (t: Task) => void }) {
  const { profiles, profile, isManager, settings } = useSession()
  const th = settings?.urgency_threshold_hours ?? 48
  const [f, setF] = useState({ title: '', project_id: '', assignee_id: profile?.id ?? '', due: '', urgency: '', importance: '' })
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

  function reset() { setF({ ...f, title: '', due: '', urgency: '', importance: '' }); setAnswers({}); setDone(null); setError(null) }
  function close() { reset(); onClose() }

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null)
    try {
      const t = await q(supabase.from('tasks').insert({
        title: f.title.trim(), project_id: f.project_id || null, assignee_id: f.assignee_id || null,
        due_initial: localInputToIso(f.due), urgency, importance,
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
        <Field label="Titre *"><input className="input" autoFocus required value={f.title} onChange={set('title')} placeholder="Ex. Déclinaisons affiche 4x3" /></Field>
        <Field label="Projet">
          <select className="input" value={f.project_id} onChange={set('project_id')}>
            <option value="">— Aucun / interne —</option>
            {refs?.projects.filter((p) => !p.archived).map((p) => <option key={p.id} value={p.id}>{projectLabel(refs, p.id)}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Personne affectée">
            <select className="input" value={f.assignee_id} onChange={set('assignee_id')}>
              {isManager && <option value="">— À affecter —</option>}
              {assignable.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
            </select>
          </Field>
          <Field label="Échéance"><input className="input" type="datetime-local" value={f.due} onChange={set('due')} /></Field>
        </div>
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
        <p className="text-center text-xs text-slate-500">Les autres détails (brief, checklist, temps…) se complètent dans la fiche.</p>
      </form>
    </Sheet>
  )
}

export const taskMatches = (t: TaskLike & { title: string }, s: string) => t.title.toLowerCase().includes(s.trim().toLowerCase())
