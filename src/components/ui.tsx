import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, ChevronDown, Info as InfoIcon, Loader2, Trash2, X } from 'lucide-react'
import { STATUS_LABEL, QUADRANTS, type Quadrant, type TaskStatus } from '../lib/metrics'

export function cx(...c: (string | false | null | undefined)[]) { return c.filter(Boolean).join(' ') }

export function Card({ children, className, onClick }: { children: ReactNode; className?: string; onClick?: () => void }) {
  return (
    <div onClick={onClick} className={cx('surface rounded-xl p-4', onClick && 'cursor-pointer transition-colors hover:border-slate-300', className)}>
      {children}
    </div>
  )
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[22px] font-semibold tracking-[-0.01em] text-slate-900 md:text-2xl">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="no-print flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

type BtnKind = 'primary' | 'ghost' | 'soft' | 'danger'
export function Button({ children, kind = 'soft', className, ...rest }:
  { children: ReactNode; kind?: BtnKind } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const k = {
    primary: 'bg-brand-500 text-white hover:bg-brand-600',
    soft: 'border border-line bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50',
    ghost: 'text-slate-600 hover:bg-slate-100',
    danger: 'border border-rose-200 bg-white text-rose-700 hover:bg-rose-50',
  }[kind]
  return (
    <button {...rest} className={cx('inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg px-3.5 text-sm font-medium transition-colors disabled:opacity-50 md:min-h-9', k, className)}>
      {children}
    </button>
  )
}

const TONES: Record<string, string> = {
  indigo: 'bg-brand-50 text-brand-700', mint: 'bg-emerald-50 text-emerald-700',
  rose: 'bg-rose-50 text-rose-700', amber: 'bg-amber-50 text-amber-800',
  slate: 'bg-slate-100 text-slate-600', zinc: 'bg-white text-slate-500 ring-1 ring-inset ring-line',
  sky: 'bg-sky-50 text-sky-700', yellow: 'bg-yellow-50 text-yellow-800',
  violet: 'bg-violet-50 text-violet-700',
}
/** Petit bouton corbeille (suppression), libellé accessible obligatoire. */
export function DeleteButton({ label, onClick, className }: { label: string; onClick: () => void; className?: string }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={(e) => { e.stopPropagation(); onClick() }}
      className={cx('inline-flex min-h-8 min-w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600', className)}>
      <Trash2 className="size-4" />
    </button>
  )
}

export function Badge({ children, tone = 'slate', className }: { children: ReactNode; tone?: string; className?: string }) {
  return <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs font-medium', TONES[tone], className)}>{children}</span>
}

const STATUS_TONE: Record<TaskStatus, string> = {
  a_planifier: 'zinc', a_faire: 'slate', en_cours: 'indigo', en_validation: 'sky', en_attente_client: 'amber', chez_fournisseur: 'violet',
  a_corriger: 'rose', livree: 'mint', suspendue: 'slate', annulee: 'slate',
}
export const StatusBadge = ({ s }: { s: TaskStatus }) => <Badge tone={STATUS_TONE[s]}>{STATUS_LABEL[s]}</Badge>
export const QuadrantBadge = ({ q }: { q: Quadrant }) =>
  <Badge tone={QUADRANTS[q].tone}>{q === 'A_QUALIFIER' ? 'À qualifier' : `${q} · ${QUADRANTS[q].action}`}</Badge>

export function Loading({ label = 'Chargement…' }: { label?: string }) {
  return <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500"><Loader2 className="size-4 animate-spin" />{label}</div>
}
export function ErrorBox({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <div className="flex-1">{error}</div>
      {onRetry && <button className="font-semibold underline" onClick={onRetry}>Réessayer</button>}
    </div>
  )
}
export function Empty({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1.5 rounded-lg bg-slate-50 px-4 py-8 text-center">
      <p className="text-sm font-medium text-slate-700">{title}</p>
      {hint && <p className="max-w-sm text-sm text-slate-500">{hint}</p>}
      {action && <div className="mt-1">{action}</div>}
    </div>
  )
}

/** Explication repliée derrière une icône : l'écran reste lisible, le détail reste accessible. */
export function Info({ children, label = 'Explication' }: { children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)
  const id = useId()
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close) }
  }, [open])
  return (
    <span ref={ref} className="relative inline-flex align-middle">
      <button type="button" aria-label={label} aria-expanded={open} aria-describedby={open ? id : undefined}
        onClick={(e) => { e.stopPropagation(); setOpen((o) => !o) }}
        className="inline-flex size-6 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-600">
        <InfoIcon className="size-3.5" />
      </button>
      {open && (
        <span id={id} role="tooltip" onClick={(e) => e.stopPropagation()}
          className="absolute left-1/2 top-full z-30 mt-1 w-72 max-w-[80vw] -translate-x-1/2 rounded-lg border border-line bg-white p-3 text-left text-[13px] font-normal leading-relaxed text-slate-600 shadow-lg">
          {children}
        </span>
      )}
    </span>
  )
}

/** Indicateur : libellé, valeur, variation. À placer dans un conteneur `.stat-grid`. */
export function Stat({ label, value, hint, delta, onClick, spark, tone = 'indigo', info }: {
  label: string; value: ReactNode; hint?: ReactNode; delta?: { text: string; good: boolean | null } | null
  onClick?: () => void; spark?: number[]; tone?: 'indigo' | 'mint' | 'rose' | 'sky'; info?: ReactNode
}) {
  const showDelta = delta && !/non calculable/.test(delta.text)
  return (
    <div onClick={onClick} {...(onClick ? { role: 'button', tabIndex: 0, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick() } } } : {})} className={cx('flex min-h-[104px] flex-col justify-between bg-white', onClick && 'cursor-pointer transition-colors hover:bg-slate-50')}>
      <div className="px-4 pb-2 pt-3.5">
        <div className="flex items-center gap-1 text-[13px] text-slate-500">{label}{info && <Info label={`À propos : ${label}`}>{info}</Info>}</div>
        <div className="num mt-1 text-[22px] font-semibold leading-tight tracking-[-0.01em] text-slate-900">{typeof value === 'string' && /^non calculable$/i.test(value) ? <span className="text-slate-300" title="Non calculable : pas encore de données">—</span> : value}</div>
        {(showDelta || hint) && (
          <div className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-slate-500">
            {showDelta && <span className={cx('num shrink-0 font-medium', delta!.good === null ? 'text-slate-500' : delta!.good ? 'text-emerald-600' : 'text-rose-600')}>{delta!.text}</span>}
            {hint && <span className="truncate">{hint}</span>}
          </div>
        )}
      </div>
      {spark && spark.length > 1 && spark.some((v) => v > 0) && <Spark values={spark} tone={tone} />}
    </div>
  )
}

const SPARK = { indigo: '#4f4bd8', mint: '#2a9d8c', rose: '#e11d48', sky: '#7290e6' }
export function Spark({ values, tone = 'indigo', height = 28 }: { values: number[]; tone?: keyof typeof SPARK; height?: number }) {
  const max = Math.max(...values, 1), w = 100, n = values.length
  const pts = values.map((v, i) => [(i / (n - 1)) * w, height - 3 - (v / max) * (height - 8)])
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')
  return (
    <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className="h-7 w-full" aria-hidden>
      <path d={`${line} L${w},${height} L0,${height} Z`} fill={SPARK[tone]} fillOpacity=".07" />
      <path d={line} fill="none" stroke={SPARK[tone]} strokeWidth="1.25" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** Barres horizontales simples, libellé + valeur toujours écrits (pas d'info portée par la seule couleur). */
export function Bars({ rows, format = (n: number) => String(n) }: { rows: { label: string; value: number }[]; format?: (n: number) => string }) {
  const max = Math.max(...rows.map((r) => r.value), 1)
  return (
    <div className="space-y-2.5">
      {rows.map((r) => (
        <div key={r.label} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-sm">
          <span className="truncate text-slate-600">{r.label}</span>
          <span className="num text-right text-xs font-medium text-slate-700">{format(r.value)}</span>
          <div className="col-span-2 h-1 rounded-full bg-slate-100">
            <div className="h-1 rounded-full bg-brand-500" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  )
}

/** Feuille modale : plein écran en bas sur mobile, centrée sur ordinateur. */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  useEffect(() => {
    if (!open) return
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k); document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = '' }
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 md:items-center" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}
        className="max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl md:max-w-lg md:rounded-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[17px] font-semibold text-slate-900">{title}</h2>
          <button aria-label="Fermer" onClick={onClose} className="tap -mr-2 flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"><X className="size-5" /></button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return <label className="block"><span className="label">{label}</span>{children}{hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}</label>
}

export function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  return (
    <div className="no-scrollbar inline-flex max-w-full overflow-x-auto rounded-lg border border-line bg-slate-100/80 p-0.5">
      {options.map((o) => (
        <button key={o.value} onClick={() => onChange(o.value)} aria-pressed={value === o.value}
          className={cx('min-h-9 whitespace-nowrap rounded-md px-3 text-sm font-medium transition-colors md:min-h-8',
            value === o.value ? 'bg-white text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,.08)]' : 'text-slate-500 hover:text-slate-800')}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

/**
 * Bloc titré. `info` replie l'explication derrière une icône ; `collapsible` permet de fermer
 * les blocs secondaires (fermés par défaut si `defaultOpen` vaut false) ; `meta` affiche un résumé court.
 */
export function Section({ title, children, action, info, meta, collapsible, defaultOpen = true }: {
  title: string; children: ReactNode; action?: ReactNode; info?: ReactNode; meta?: ReactNode; collapsible?: boolean; defaultOpen?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  const shown = !collapsible || open
  return (
    <section className="surface rounded-xl">
      <div className={cx('flex min-h-12 items-center justify-between gap-2 px-4', shown ? 'pt-3' : 'py-1.5')}>
        <div className="flex min-w-0 items-center gap-1.5">
          {collapsible ? (
            <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
              className="-ml-1 flex min-h-10 min-w-0 items-center gap-1.5 rounded-md px-1 text-left">
              <ChevronDown className={cx('size-4 shrink-0 text-slate-400 transition-transform', !open && '-rotate-90')} />
              <h2 className="truncate text-[15px] font-semibold text-slate-900">{title}</h2>
            </button>
          ) : <h2 className="truncate text-[15px] font-semibold text-slate-900">{title}</h2>}
          {info && <Info label={`À propos : ${title}`}>{info}</Info>}
          {meta && <span className="num truncate text-sm text-slate-500">{meta}</span>}
        </div>
        {shown && action}
      </div>
      {shown && <div className="space-y-3 px-4 pb-4 pt-2">{children}</div>}
    </section>
  )
}


export const fmtDate = (s: string | null | undefined, withTime = false, tz = 'Africa/Libreville') =>
  s ? new Intl.DateTimeFormat('fr-FR', { timeZone: tz, day: '2-digit', month: 'short', ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}) }).format(new Date(s)) : '—'
export const fmtMin = (m: number | null | undefined) => (m === null || m === undefined ? '—' : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`)
