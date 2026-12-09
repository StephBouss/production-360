import { useEffect, type ReactNode } from 'react'
import { AlertTriangle, Inbox, Loader2, X } from 'lucide-react'
import { STATUS_LABEL, QUADRANTS, type Quadrant, type TaskStatus } from '../lib/metrics'

export function cx(...c: (string | false | null | undefined)[]) { return c.filter(Boolean).join(' ') }

export function Card({ children, className, onClick }: { children: ReactNode; className?: string; onClick?: () => void }) {
  return (
    <div onClick={onClick} className={cx('glass rounded-2xl p-4', onClick && 'cursor-pointer transition hover:bg-white/90 active:scale-[.99]', className)}>
      {children}
    </div>
  )
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 md:text-[28px]">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="no-print flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}

type BtnKind = 'primary' | 'ghost' | 'soft' | 'danger'
export function Button({ children, kind = 'soft', className, ...rest }:
  { children: ReactNode; kind?: BtnKind } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const k = {
    primary: 'bg-brand-500 text-white shadow-[0_6px_16px_-6px_rgba(91,91,240,.7)] hover:bg-brand-600',
    soft: 'bg-white/80 text-slate-700 border border-slate-200 hover:bg-white',
    ghost: 'text-slate-600 hover:bg-white/60',
    danger: 'bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100',
  }[kind]
  return (
    <button {...rest} className={cx('tap inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 text-sm font-medium transition disabled:opacity-50', k, className)}>
      {children}
    </button>
  )
}

const TONES: Record<string, string> = {
  indigo: 'bg-brand-50 text-brand-700 ring-brand-200', mint: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  rose: 'bg-rose-50 text-rose-700 ring-rose-200', amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  slate: 'bg-slate-100 text-slate-700 ring-slate-200', zinc: 'bg-white text-slate-500 ring-slate-300 ring-dashed',
  sky: 'bg-sky-50 text-sky-700 ring-sky-200', yellow: 'bg-yellow-50 text-yellow-900 ring-yellow-300',
  violet: 'bg-violet-50 text-violet-700 ring-violet-200',
}
export function Badge({ children, tone = 'slate', className }: { children: ReactNode; tone?: string; className?: string }) {
  return <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-semibold ring-1', TONES[tone], className)}>{children}</span>
}

const STATUS_TONE: Record<TaskStatus, string> = {
  a_planifier: 'zinc', a_faire: 'slate', en_cours: 'indigo', en_validation: 'sky', en_attente_client: 'amber',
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
    <div role="alert" className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50/80 p-4 text-sm text-rose-800">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <div className="flex-1">{error}</div>
      {onRetry && <button className="font-semibold underline" onClick={onRetry}>Réessayer</button>}
    </div>
  )
}
export function Empty({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-slate-300 bg-white/40 px-4 py-10 text-center">
      <Inbox className="size-6 text-slate-400" />
      <p className="font-medium text-slate-700">{title}</p>
      {hint && <p className="max-w-sm text-sm text-slate-500">{hint}</p>}
      {action}
    </div>
  )
}

/** Indicateur avec valeur, variation et accès aux données explicatives. */
export function Stat({ label, value, hint, delta, onClick, spark, tone = 'indigo' }: {
  label: string; value: ReactNode; hint?: ReactNode; delta?: { text: string; good: boolean | null } | null
  onClick?: () => void; spark?: number[]; tone?: 'indigo' | 'mint' | 'rose' | 'sky'
}) {
  return (
    <Card onClick={onClick} className="flex min-h-[120px] flex-col justify-between overflow-hidden !p-0">
      <div className="p-4 pb-1">
        <div className="text-[13px] font-semibold text-slate-600">{label}</div>
        <div className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">{value}</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
          {delta && <span className={cx('font-semibold', delta.good === null ? 'text-slate-500' : delta.good ? 'text-emerald-600' : 'text-rose-600')}>{delta.text}</span>}
          {hint}
        </div>
      </div>
      {spark && spark.length > 1 ? <Spark values={spark} tone={tone} /> : <div className="h-3" />}
    </Card>
  )
}

const SPARK = { indigo: ['#5b5bf0', '#c9c8fd'], mint: ['#2fbfab', '#bff0e8'], rose: ['#ef4444', '#fecdd3'], sky: ['#6b8cf0', '#cfdcfb'] }
export function Spark({ values, tone = 'indigo', height = 44 }: { values: number[]; tone?: keyof typeof SPARK; height?: number }) {
  const max = Math.max(...values, 1), w = 100, n = values.length
  const pts = values.map((v, i) => [(i / (n - 1)) * w, height - 4 - (v / max) * (height - 10)])
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')
  const [c1, c2] = SPARK[tone]
  const id = `g${tone}`
  return (
    <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className="h-11 w-full" aria-hidden>
      <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={c2} /><stop offset="1" stopColor={c2} stopOpacity=".1" /></linearGradient></defs>
      <path d={`${line} L${w},${height} L0,${height} Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={c1} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** Barres horizontales simples, libellé + valeur toujours écrits (pas d'info portée par la seule couleur). */
export function Bars({ rows, format = (n: number) => String(n) }: { rows: { label: string; value: number }[]; format?: (n: number) => string }) {
  const max = Math.max(...rows.map((r) => r.value), 1)
  const colors = ['bg-brand-500', 'bg-sky2-400', 'bg-mint-400', 'bg-amber-400', 'bg-rose-400', 'bg-slate-400']
  return (
    <div className="space-y-2.5">
      {rows.map((r, i) => (
        <div key={r.label} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-sm">
          <span className="truncate text-slate-600">{r.label}</span>
          <span className="text-right text-xs font-semibold text-slate-700">{format(r.value)}</span>
          <div className="col-span-2 h-1.5 rounded-full bg-slate-200/70">
            <div className={cx('h-1.5 rounded-full', colors[i % colors.length])} style={{ width: `${(r.value / max) * 100}%` }} />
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
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/30 backdrop-blur-sm md:items-center" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}
        className="max-h-[92vh] w-full overflow-y-auto rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl md:max-w-lg md:rounded-3xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button aria-label="Fermer" onClick={onClose} className="tap -mr-2 flex items-center justify-center rounded-full hover:bg-slate-100"><X className="size-5" /></button>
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
    <div className="no-scrollbar inline-flex max-w-full overflow-x-auto rounded-xl bg-slate-200/60 p-1">
      {options.map((o) => (
        <button key={o.value} onClick={() => onChange(o.value)} aria-pressed={value === o.value}
          className={cx('min-h-9 whitespace-nowrap rounded-lg px-3 text-sm font-medium transition', value === o.value ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-600')}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[17px] font-semibold text-slate-900">{title}</h2>{action}
      </div>
      {children}
    </Card>
  )
}

export const fmtDate = (s: string | null | undefined, withTime = false, tz = 'Africa/Libreville') =>
  s ? new Intl.DateTimeFormat('fr-FR', { timeZone: tz, day: '2-digit', month: 'short', ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}) }).format(new Date(s)) : '—'
export const fmtMin = (m: number | null | undefined) => (m === null || m === undefined ? '—' : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`)
