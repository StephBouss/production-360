import type { ReactNode } from 'react'
import { Home, ListTodo, FolderKanban, Grid2x2, CalendarDays, FileBarChart, MoreHorizontal, Building2, Wallet, Users, Settings, LogOut, WifiOff, UserCircle } from 'lucide-react'
import { useSession } from '../lib/session'
import { useOnline } from '../lib/useAsync'
import { supabase } from '../lib/supabase'
import { cx } from './ui'

export const Logo = () => (
  <div className="flex items-center gap-2">
    <img src="/icon.svg" alt="" className="size-8" />
    <span className="text-[17px] font-semibold tracking-tight text-slate-900">Production<span className="text-brand-500"> 360</span></span>
  </div>
)

export function Layout({ path, children }: { path: string; children: ReactNode }) {
  const { profile, settings, isManager, financeRead } = useSession()
  const online = useOnline()
  const is = (p: string) => (p === '/' ? path === '/' : path.startsWith(p))
  const main = [
    { href: '/', label: 'Accueil', icon: Home },
    { href: '/taches', label: 'Tâches', icon: ListTodo },
    { href: '/priorites', label: 'Priorités', icon: Grid2x2 },
    { href: '/calendrier', label: 'Calendrier', icon: CalendarDays },
    { href: '/rapports', label: 'Rapports', icon: FileBarChart },
  ]
  const more = [
    { href: '/moi', label: 'Mon espace', icon: UserCircle, show: true },
    { href: '/projets', label: 'Projets & campagnes', icon: FolderKanban, show: true },
    { href: '/clients', label: 'Clients & prestations', icon: Building2, show: true },
    { href: '/finances', label: 'Finances', icon: Wallet, show: financeRead },
    { href: '/equipe', label: 'Équipe', icon: Users, show: true },
    { href: '/parametres', label: 'Paramètres', icon: Settings, show: isManager },
  ].filter((m) => m.show)
  const roleLabel = { admin: 'Administrateur', manager: 'Responsable Production', member: 'Collaborateur', finance: 'Finance' }

  return (
    <div className="min-h-screen md:flex md:gap-4 md:p-4">
      {/* Barre latérale (ordinateur) */}
      <aside className="glass no-print sticky top-4 hidden h-[calc(100vh-2rem)] w-60 shrink-0 flex-col rounded-3xl p-4 md:flex">
        <div className="px-2 pb-6 pt-1"><Logo /></div>
        <nav className="space-y-1">
          <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Pilotage</p>
          {main.map((m) => <NavItem key={m.href} {...m} active={is(m.href)} />)}
          <p className="px-3 pb-1 pt-5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Gestion</p>
          {more.map((m) => <NavItem key={m.href} {...m} active={is(m.href)} />)}
        </nav>
        <div className="mt-auto border-t border-slate-200/70 pt-3">
          <div className="flex items-center gap-2 px-2">
            <div className="flex size-9 items-center justify-center rounded-full bg-brand-100 text-sm font-semibold text-brand-700">{profile?.full_name?.[0]?.toUpperCase() ?? '?'}</div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold">{profile?.full_name}</div>
              <div className="truncate text-xs text-slate-500">{profile && roleLabel[profile.role]}</div>
            </div>
            <button aria-label="Se déconnecter" title="Se déconnecter" className="tap flex items-center justify-center rounded-lg text-slate-500 hover:bg-white" onClick={() => supabase.auth.signOut()}><LogOut className="size-4" /></button>
          </div>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        {!online && (
          <div role="status" className="no-print sticky top-0 z-40 flex items-center gap-2 bg-amber-100 px-4 py-2 text-sm text-amber-900 md:rounded-2xl">
            <WifiOff className="size-4" /> Hors connexion : les données affichées peuvent être anciennes et aucune modification ne sera enregistrée tant que la connexion n’est pas rétablie.
          </div>
        )}
        {settings?.is_demo && (
          <div className="no-print bg-brand-500 px-4 py-1.5 text-center text-xs font-semibold text-white md:rounded-2xl">MODE DÉMONSTRATION — données fictives</div>
        )}
        <header className="no-print flex items-center justify-between px-4 pb-1 pt-4 md:hidden"><Logo /></header>
        <main className="mx-auto max-w-7xl px-4 pb-28 pt-3 md:px-2 md:pb-8">{children}</main>
      </div>

      {/* Barre d'onglets (mobile) */}
      <nav className="no-print fixed inset-x-0 bottom-0 z-40 border-t border-white/80 bg-white/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden">
        <div className="grid grid-cols-6">
          {[...main, { href: '/plus', label: 'Plus', icon: MoreHorizontal }].map((m) => {
            const active = m.href === '/plus' ? ['/plus', '/moi', '/projets', '/clients', '/finances', '/equipe', '/parametres'].some(is) : is(m.href)
            return (
              <a key={m.href} href={`#${m.href}`} className={cx('flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium', active ? 'text-brand-600' : 'text-slate-500')}>
                <m.icon className={cx('size-5', active && 'stroke-[2.4]')} />{m.label}
              </a>
            )
          })}
        </div>
      </nav>
    </div>
  )
}

function NavItem({ href, label, icon: Icon, active }: { href: string; label: string; icon: any; active: boolean }) {
  return (
    <a href={`#${href}`} className={cx('flex min-h-10 items-center gap-3 rounded-xl px-3 text-sm font-medium transition', active ? 'bg-brand-100/80 text-brand-700' : 'text-slate-600 hover:bg-white/70')}>
      <Icon className="size-[18px]" />{label}
    </a>
  )
}

export function MorePage() {
  const { isManager, financeRead, profile } = useSession()
  const items = [
    { href: '/moi', label: 'Mon espace', hint: 'Mes indicateurs, objectifs et évaluations', icon: UserCircle, show: true },
    { href: '/projets', label: 'Projets & campagnes', hint: 'Tâches regroupées, avancement, ce que ça rapporte', icon: FolderKanban, show: true },
    { href: '/clients', label: 'Clients & prestations', hint: 'Clients, projets, prestations, livrables', icon: Building2, show: true },
    { href: '/finances', label: 'Finances', hint: 'Factures, règlements, coûts, marge', icon: Wallet, show: financeRead },
    { href: '/equipe', label: 'Équipe', hint: 'Collaborateurs, charge, évaluations', icon: Users, show: true },
    { href: '/parametres', label: 'Paramètres', hint: 'Seuils, rapports, catalogue', icon: Settings, show: isManager },
  ]
  return (
    <div className="space-y-3">
      <h1 className="text-2xl font-semibold">Plus</h1>
      {items.filter((i) => i.show).map((i) => (
        <a key={i.href} href={`#${i.href}`} className="glass flex min-h-16 items-center gap-3 rounded-2xl p-4">
          <div className="flex size-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600"><i.icon className="size-5" /></div>
          <div><div className="font-semibold">{i.label}</div><div className="text-sm text-slate-500">{i.hint}</div></div>
        </a>
      ))}
      <button onClick={() => supabase.auth.signOut()} className="glass flex min-h-14 w-full items-center gap-3 rounded-2xl p-4 text-left text-rose-700">
        <LogOut className="size-5" /> Se déconnecter <span className="ml-auto text-sm text-slate-500">{profile?.email}</span>
      </button>
    </div>
  )
}
