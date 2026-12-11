import { useState, type FormEvent } from 'react'
import { Check, Plus, X } from 'lucide-react'
import { supabase, q } from '../lib/supabase'
import { useAsync } from '../lib/useAsync'
import { useSession, nameOf } from '../lib/session'
import { QUADRANTS, STATUS_LABEL, isLate, localDateKey, type Quadrant } from '../lib/metrics'
import type { Task } from '../lib/types'
import { cx } from './ui'
import { QUAD_COLOR, STATUS_DOT } from './MonthGrid'

interface Todo { id: string; label: string; for_date: string; done_at: string | null; created_at: string }

const hour = (iso: string, tz: string) => new Intl.DateTimeFormat('fr-FR', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
const shortDate = (iso: string, tz: string) => new Intl.DateTimeFormat('fr-FR', { timeZone: tz, day: 'numeric', month: 'short' }).format(new Date(iso))

/** Ma journée : notes libres à cocher + tâches à rendre aujourd'hui ou en retard. */
export function TodayPanel({ tasks, className }: { tasks: Task[]; className?: string }) {
  const { profile, settings } = useSession()
  const tz = settings?.timezone ?? 'Africa/Libreville'
  const now = new Date()
  const today = localDateKey(now, tz)
  const todos = useAsync(async () => (await q(supabase.from('todos').select('*')
    .or(`for_date.eq.${today},and(done_at.is.null,for_date.lt.${today})`).order('created_at'))) as Todo[], [today])
  const [label, setLabel] = useState('')
  const [err, setErr] = useState<string | null>(null)

  const mine = tasks.filter((t) => t.assignee_id === profile!.id)
  const dueKey = (t: Task) => { const d = t.due_revised ?? t.due_initial; return d ? localDateKey(new Date(d), tz) : null }
  const late = mine.filter((t) => isLate(t, now) && dueKey(t) !== today)
  const dueToday = mine.filter((t) => dueKey(t) === today && !['livree', 'annulee', 'suspendue'].includes(t.status))
    .sort((a, b) => (a.due_revised ?? a.due_initial)!.localeCompare((b.due_revised ?? b.due_initial)!))

  const list = todos.data ?? []
  const open = list.filter((x) => !x.done_at), done = list.filter((x) => x.done_at)
  const setList = (l: Todo[]) => todos.setData(l)

  async function add(e: FormEvent) {
    e.preventDefault()
    const v = label.trim(); if (!v) return
    setErr(null); setLabel('')
    try { const row = (await q(supabase.from('todos').insert({ label: v, for_date: today }).select('*').single())) as Todo; setList([...list, row]) }
    catch (er: any) { setErr(er.message); setLabel(v) }
  }
  async function toggle(x: Todo) {
    const done_at = x.done_at ? null : new Date().toISOString()
    // Une note reportée que l'on coche rejoint la journée en cours
    const patch = { done_at, ...(done_at && x.for_date < today ? { for_date: today } : {}) }
    setList(list.map((y) => (y.id === x.id ? { ...y, ...patch } : y)))
    try { await q(supabase.from('todos').update(patch).eq('id', x.id)) } catch (er: any) { setErr(er.message); todos.reload() }
  }
  async function remove(x: Todo) {
    setList(list.filter((y) => y.id !== x.id))
    try { await q(supabase.from('todos').delete().eq('id', x.id)) } catch (er: any) { setErr(er.message); todos.reload() }
  }

  const total = open.length + done.length
  return (
    <section className={cx('surface flex flex-col rounded-xl', className)}>
      <header className="flex items-baseline justify-between gap-2 px-4 pb-2 pt-4">
        <h2 className="text-[15px] font-semibold text-slate-900">Ma journée</h2>
        {total > 0 && <span className="num text-xs text-slate-500">{done.length} / {total} fait{done.length > 1 ? 's' : ''}</span>}
      </header>

      <form onSubmit={add} className="mx-4 flex items-center gap-2 rounded-lg border border-line bg-slate-50 pl-3 focus-within:border-brand-500 focus-within:bg-white focus-within:ring-3 focus-within:ring-brand-100">
        <Plus className="size-4 shrink-0 text-slate-400" />
        <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={300} aria-label="Nouvelle chose à faire aujourd’hui"
          placeholder="Ajouter une chose à faire…" className="min-h-11 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-slate-400" />
        {label.trim() && <button type="submit" className="mr-1 min-h-9 rounded-md bg-brand-500 px-3 text-sm font-medium text-white hover:bg-brand-600">Ajouter</button>}
      </form>
      {err && <p role="alert" className="mx-4 mt-2 text-sm text-rose-700">{err}</p>}

      <ul className="mt-2 px-2">
        {open.map((x) => <TodoRow key={x.id} x={x} carried={x.for_date < today} onToggle={toggle} onRemove={remove} tz={tz} />)}
        {done.map((x) => <TodoRow key={x.id} x={x} carried={false} onToggle={toggle} onRemove={remove} tz={tz} />)}
      </ul>
      {total === 0 && !todos.loading && <p className="px-4 pb-1 pt-1 text-sm text-slate-500">Notez ici les petites choses du jour : un appel, une relance, un fichier à envoyer.</p>}

      <div className="mt-3 border-t border-line px-4 pb-3 pt-3">
        <h3 className="mb-1 text-[13px] font-medium text-slate-600">
          À rendre aujourd’hui {dueToday.length > 0 && <span className="num text-slate-500">· {dueToday.length}</span>}
          {late.length > 0 && <span className="num ml-2 text-rose-700">· {late.length} en retard</span>}
        </h3>
        {dueToday.length + late.length === 0 ? <p className="py-1 text-sm text-slate-500">Aucune échéance aujourd’hui.</p> : (
          <ul className="-mx-2">
            {[...late, ...dueToday].map((t) => {
              const due = (t.due_revised ?? t.due_initial)!
              const isL = late.includes(t)
              return (
                <li key={t.id}>
                  <a href={`#/taches/${t.id}`} className="flex min-h-11 items-center gap-3 rounded-lg px-2 hover:bg-slate-50">
                    <span className={cx('size-2 shrink-0 rounded-full', STATUS_DOT[t.status])} title={STATUS_LABEL[t.status]} />
                    <span className="min-w-0 flex-1 truncate text-[15px] text-slate-800">{t.title}</span>
                    <span className="hidden shrink-0 text-xs text-slate-500 sm:inline">{STATUS_LABEL[t.status]}</span>
                    <span className={cx('num shrink-0 text-xs font-medium', isL ? 'text-rose-700' : 'text-slate-600')}>{isL ? shortDate(due, tz) : hour(due, tz)}</span>
                  </a>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </section>
  )
}

function TodoRow({ x, carried, onToggle, onRemove, tz }: { x: Todo; carried: boolean; onToggle: (x: Todo) => void; onRemove: (x: Todo) => void; tz: string }) {
  const done = !!x.done_at
  return (
    <li className="group flex min-h-11 items-center gap-3 rounded-lg px-2 hover:bg-slate-50">
      <button type="button" role="checkbox" aria-checked={done} aria-label={x.label} onClick={() => onToggle(x)}
        className={cx('flex size-5 shrink-0 items-center justify-center rounded-md border-2 transition-colors',
          done ? 'border-brand-500 bg-brand-500 text-white' : 'border-slate-300 hover:border-brand-500')}>
        {done && <Check className="size-3.5 stroke-[3]" />}
      </button>
      <span className={cx('min-w-0 flex-1 text-[15px]', done ? 'text-slate-400 line-through' : 'text-slate-800')}>{x.label}</span>
      {carried && <span className="shrink-0 text-xs text-amber-700" title="Non fait un jour précédent">depuis le {shortDate(x.for_date + 'T12:00:00Z', tz)}</span>}
      <button type="button" aria-label={`Supprimer « ${x.label} »`} onClick={() => onRemove(x)}
        className="flex size-8 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-rose-600 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100">
        <X className="size-4" />
      </button>
    </li>
  )
}

/** Les 3 tâches prioritaires, toujours visibles en tête de l'accueil. */
export function TopThree({ prios, team, className }: { prios: { t: Task; q: Quadrant; waiting?: boolean }[]; team: boolean; className?: string }) {
  const { profiles, settings } = useSession()
  const tz = settings?.timezone ?? 'Africa/Libreville'
  const now = new Date()
  const slots = [0, 1, 2]
  return (
    <section className={cx('surface rounded-xl', className)}>
      <header className="flex items-baseline justify-between gap-2 px-4 pb-1 pt-4">
        <h2 className="text-[15px] font-semibold text-slate-900">Top 3 priorités</h2>
        <a href="#/priorites" className="text-xs font-medium text-brand-600 hover:text-brand-700">Toutes les priorités</a>
      </header>
      <ol className="px-2 pb-2">
        {slots.map((i) => {
          const p = prios[i]
          if (!p) return (
            <li key={i} className="flex min-h-14 items-center gap-3 px-2 text-sm text-slate-400">
              <span className="num flex size-7 shrink-0 items-center justify-center rounded-full border border-dashed border-slate-300 text-xs">{i + 1}</span>
              {i === 0 ? 'Rien d’urgent pour le moment' : '—'}
            </li>
          )
          const due = p.t.due_revised ?? p.t.due_initial
          const late = isLate(p.t, now)
          return (
            <li key={p.t.id}>
              <a href={`#/taches/${p.t.id}`} className="flex min-h-14 items-center gap-3 rounded-lg px-2 py-2 hover:bg-slate-50">
                <span className={cx('num flex size-7 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold',
                  p.waiting ? 'border border-slate-300 text-slate-500' : i === 0 ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700')}>{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium text-slate-900">{p.t.title}</span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
                    <span className={cx('size-1.5 rounded-full', QUAD_COLOR[p.q])} />
                    {p.waiting ? `En attente · ${STATUS_LABEL[p.t.status]}` : QUADRANTS[p.q].action}
                    {team && <> · {nameOf(profiles, p.t.assignee_id)}</>}
                  </span>
                </span>
                {due && <span className={cx('num shrink-0 text-xs font-medium', late ? 'text-rose-700' : 'text-slate-600')}>{shortDate(due, tz)}</span>}
              </a>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
