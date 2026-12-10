import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useSession, nameOf } from '../lib/session'
import { STATUS_LABEL, isLate, quadrant, type Quadrant, type TaskStatus } from '../lib/metrics'
import type { Holiday } from '../lib/holidays'
import type { Task } from '../lib/types'
import { cx } from './ui'

export const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
const DAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim']
const pad = (n: number) => String(n).padStart(2, '0')

/** Couleur d’une priorité (Eisenhower), utilisée en pastille ou en filet. */
export const QUAD_COLOR: Record<Quadrant, string> = {
  Q1: 'bg-rose-500', Q2: 'bg-emerald-500', Q3: 'bg-amber-400', Q4: 'bg-slate-400', A_QUALIFIER: 'bg-slate-300',
}
/** Couleur d’un statut, pour les en-têtes de colonne et les listes compactes. */
export const STATUS_DOT: Record<TaskStatus, string> = {
  a_planifier: 'bg-slate-300', a_faire: 'bg-slate-500', en_cours: 'bg-brand-500', en_validation: 'bg-sky-500',
  a_corriger: 'bg-rose-500', en_attente_client: 'bg-amber-500', chez_fournisseur: 'bg-violet-500',
  livree: 'bg-emerald-500', suspendue: 'bg-slate-300', annulee: 'bg-slate-200',
}

export type YM = { y: number; m: number }
export const ymOf = (key: string): YM => ({ y: +key.slice(0, 4), m: +key.slice(5, 7) })
export const shiftYm = ({ y, m }: YM, n: number): YM => { const t = m - 1 + n; return { y: y + Math.floor(t / 12), m: ((t % 12) + 12) % 12 + 1 } }

/**
 * Grille mensuelle sobre : cases à filet fin, numéro du jour discret, tâches en lignes courtes
 * (pastille de priorité + titre) sur ordinateur, pastilles seules sur mobile.
 */
export function MonthGrid({ ym, onYm, today, selected, onSelect, byDay, holidays }: {
  ym: YM; onYm: (v: YM) => void; today: string; selected: string | null; onSelect: (key: string) => void
  byDay: Map<string, Task[]>; holidays?: Map<string, Holiday[]>
}) {
  const { settings } = useSession()
  const th = settings?.urgency_threshold_hours ?? 48
  const now = new Date()
  const first = new Date(Date.UTC(ym.y, ym.m - 1, 1))
  const offset = (first.getUTCDay() + 6) % 7
  const daysInMonth = new Date(Date.UTC(ym.y, ym.m, 0)).getUTCDate()
  const cells = Array.from({ length: Math.ceil((offset + daysInMonth) / 7) * 7 }, (_, i) => {
    const d = new Date(Date.UTC(ym.y, ym.m - 1, 1 - offset + i))
    return { key: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, day: d.getUTCDate(), inMonth: d.getUTCMonth() === ym.m - 1, weekend: d.getUTCDay() % 6 === 0 }
  })
  const isCurrent = today.startsWith(`${ym.y}-${pad(ym.m)}`)

  return (
    <section className="surface rounded-xl p-3 md:p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold capitalize text-slate-900">{MONTHS[ym.m - 1]} <span className="font-normal text-slate-500">{ym.y}</span></h2>
        <div className="flex items-center gap-1">
          <button type="button" disabled={isCurrent && selected === today} onClick={() => { onYm(ymOf(today)); onSelect(today) }}
            className="min-h-9 rounded-lg border border-line px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40">Aujourd’hui</button>
          <button type="button" aria-label="Mois précédent" onClick={() => onYm(shiftYm(ym, -1))} className="flex size-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100"><ChevronLeft className="size-4" /></button>
          <button type="button" aria-label="Mois suivant" onClick={() => onYm(shiftYm(ym, 1))} className="flex size-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100"><ChevronRight className="size-4" /></button>
        </div>
      </div>

      <div className="grid grid-cols-7 pb-1.5 text-[11px] font-medium text-slate-400">
        {DAYS.map((d) => <div key={d} className="px-1.5 text-center md:text-left">{d}</div>)}
      </div>
      <div className="grid grid-cols-7 overflow-hidden rounded-lg border-l border-t border-line">
        {cells.map((c) => {
          const list = byDay.get(c.key) ?? [], hol = holidays?.get(c.key)
          const sel = selected === c.key
          return (
            <button key={c.key} type="button" onClick={() => onSelect(c.key)} aria-pressed={sel}
              aria-label={`${c.day} ${MONTHS[+c.key.slice(5, 7) - 1]} : ${list.length} tâche${list.length > 1 ? 's' : ''}${hol ? `, ${hol[0].name}` : ''}`}
              title={hol?.map((h) => h.name).join(', ')}
              className={cx('relative flex min-h-14 flex-col items-center gap-1 border-b border-r border-line p-1 text-left transition-colors md:min-h-[6.25rem] md:items-stretch md:p-1.5',
                sel ? 'bg-brand-50/70' : hol ? 'bg-violet-50/60 hover:bg-violet-50' : c.weekend || !c.inMonth ? 'bg-slate-50/70 hover:bg-slate-100/70' : 'bg-white hover:bg-slate-50',
                sel && 'after:pointer-events-none after:absolute after:inset-0 after:ring-2 after:ring-inset after:ring-brand-500')}>
              <span className={cx('num flex size-6 shrink-0 items-center justify-center rounded-full text-xs',
                c.key === today ? 'bg-brand-500 font-semibold text-white' : !c.inMonth ? 'text-slate-300' : hol ? 'font-medium text-violet-700' : 'text-slate-600')}>{c.day}</span>
              {hol && <span className="hidden truncate px-0.5 text-[10px] leading-tight text-violet-700 md:block">{hol[0].name}</span>}
              <span className="hidden min-w-0 space-y-px md:block">
                {list.slice(0, 3).map((t) => (
                  <span key={t.id} className={cx('flex items-center gap-1.5 rounded px-1 py-px text-[11px] leading-4', isLate(t, now) ? 'text-rose-700' : 'text-slate-700')}>
                    <span className={cx('size-1.5 shrink-0 rounded-full', QUAD_COLOR[quadrant(t, now, th)])} />
                    <span className="truncate">{t.title}</span>
                  </span>
                ))}
                {list.length > 3 && <span className="block px-1 text-[11px] text-slate-400">+{list.length - 3}</span>}
              </span>
              {list.length > 0 && <span className="flex flex-wrap justify-center gap-0.5 md:hidden">
                {list.slice(0, 3).map((t) => <span key={t.id} className={cx('size-1.5 rounded-full', QUAD_COLOR[quadrant(t, now, th)])} />)}
              </span>}
            </button>
          )
        })}
      </div>

      <div className="mt-3 flex flex-wrap gap-x-3.5 gap-y-1 text-[11px] text-slate-500">
        {([['Q1', 'Urgent et important'], ['Q2', 'Important'], ['Q3', 'Urgent'], ['Q4', 'Ni l’un ni l’autre'], ['A_QUALIFIER', 'À qualifier']] as [Quadrant, string][]).map(([q, l]) => (
          <span key={q} className="inline-flex items-center gap-1.5"><span className={cx('size-1.5 rounded-full', QUAD_COLOR[q])} />{l}</span>
        ))}
        {holidays && <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-violet-500" />Jour férié</span>}
      </div>
    </section>
  )
}

/** Liste compacte des tâches d’un jour : filet de priorité, titre, statut et personne sur une ligne secondaire. */
export function DayAgenda({ day, tasks, children }: { day: string | null; tasks: Task[]; children?: React.ReactNode }) {
  const { profiles, settings } = useSession()
  const th = settings?.urgency_threshold_hours ?? 48
  const now = new Date()
  const title = day ? new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(day + 'T12:00:00')) : 'Choisissez un jour'
  return (
    <section className="surface rounded-xl">
      <header className="flex items-baseline justify-between gap-2 border-b border-line px-4 py-3">
        <h3 className="font-semibold first-letter:uppercase text-slate-900">{title}</h3>
        <span className="num text-xs text-slate-500">{tasks.length ? `${tasks.length} tâche${tasks.length > 1 ? 's' : ''}` : ''}</span>
      </header>
      {children}
      {tasks.length === 0 ? <p className="px-4 py-6 text-center text-sm text-slate-500">Aucune échéance ce jour-là.</p> : (
        <ul className="divide-y divide-line">
          {tasks.map((t) => {
            const due = t.due_revised ?? t.due_initial
            const late = isLate(t, now)
            return (
              <li key={t.id}>
                <a href={`#/taches/${t.id}`} className="flex gap-3 px-4 py-2.5 hover:bg-slate-50">
                  <span className={cx('mt-1 w-1 shrink-0 self-stretch rounded-full', QUAD_COLOR[quadrant(t, now, th)])} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-slate-900">{t.title}</span>
                    <span className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
                      <span className={cx('size-1.5 shrink-0 rounded-full', STATUS_DOT[t.status])} />
                      <span className="truncate">{STATUS_LABEL[t.status]}, {nameOf(profiles, t.assignee_id)}</span>
                    </span>
                  </span>
                  {due && <span className={cx('num shrink-0 text-xs', late ? 'font-medium text-rose-600' : 'text-slate-500')}>{new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' }).format(new Date(due))}</span>}
                </a>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
