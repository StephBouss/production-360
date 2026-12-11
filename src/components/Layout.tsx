import type { ReactNode } from 'react'
import { Home, ListTodo, FolderKanban, Grid2x2, CalendarDays, FileBarChart, MoreHorizontal, Building2, Wallet, Users, Settings, LogOut, WifiOff, UserCircle, RefreshCw } from 'lucide-react'
import { useSession } from '../lib/session'
import { useNewVersion, useOnline } from '../lib/useAsync'
import { supabase } from '../lib/supabase'
import { cx } from './ui'
import { NotificationBell } from './Notifications'

export const Logo = () => (
  <div className="flex items-center gap-2">
    <img src="/icon.svg" alt="" className="size-8" />
    <span className="text-[16px] font-semibold tracking-[-0.01em] text-slate-900">Production 360</span>
  </div>
)

export function Layout({ path, children }: { path: string; children: ReactNode }) {
  const { profile, settings, isManager, financeRead } = useSession()
  const online = useOnline()
  const newVersion = useNewVersion()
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
    <div className="min-h-screen md:flex">
      {/* Barre latérale (ordinateur) */}
      <aside className="no-print sticky top-0 hidden h-screen w-56 shrink-0 flex-col border-r border-line bg-white px-3 py-4 md:flex">
        <div className="px-2 pb-6"><Logo /></div>
        <nav className="space-y-0.5">
          {main.map((m) => <NavItem key={m.href} {...m} active={is(m.href)} />)}
          <div className="mx-3 my-3 border-t border-line" />
          {more.map((m) => <NavItem key={m.href} {...m} active={is(m.href)} />)}
        </nav>
        <div className="mt-auto border-t border-line pt-3">
          <div className="flex items-center gap-2 px-2">
            <div className="flex size-8 items-center justify-center rounded-full bg-slate-100 text-[13px] font-semibold text-slate-700">{profile?.full_name?.[0]?.toUpperCase() ?? '?'}</div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold">{profile?.full_name}</div>
              <div className="truncate text-xs text-slate-500">{profile && roleLabel[profile.role]}</div>
            </div>
            <NotificationBell className="!min-w-9" />
            <button aria-label="Se déconnecter" title="Se déconnecter" className="tap flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700" onClick={() => supabase.auth.signOut()}><LogOut className="size-4" /></button>
          </div>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        {!online && (
          <div role="status" className="no-print sticky top-0 z-40 flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
            <WifiOff className="size-4" /> Hors connexion. Les modifications seront possibles au retour du réseau.
          </div>
        )}
        {newVersion && (
          <div role="status" className="no-print sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-brand-100 bg-brand-50 px-4 py-2 text-sm text-brand-700">
            <span className="flex items-center gap-2"><RefreshCw className="size-4 shrink-0" />Une nouvelle version de l’application est disponible.</span>
            <button type="button" onClick={() => location.reload()} className="min-h-9 shrink-0 rounded-lg bg-brand-600 px-3 text-[13px] font-medium text-white hover:bg-brand-700">Mettre à jour</button>
          </div>
        )}
        {settings?.is_demo && (
          <div className="no-print border-b border-brand-100 bg-brand-50 px-4 py-1.5 text-center text-xs font-medium text-brand-700">Mode démonstration : données fictives</div>
        )}
        <header className="no-print flex items-center justify-between border-b border-line bg-white px-4 py-2 md:hidden"><Logo /><NotificationBell /></header>
        <main className="mx-auto max-w-6xl px-4 pb-28 pt-5 md:px-8 md:pb-10 md:pt-8">{children}</main>
      </div>

      {/* Barre d'onglets (mobile) */}
      <nav className="no-print fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
        <div className="grid grid-cols-6">
          {[...main, { href: '/plus', label: 'Plus', icon: MoreHorizontal }].map((m) => {
            const active = m.href === '/plus' ? ['/plus', '/moi', '/projets', '/clients', '/finances', '/equipe', '/parametres'].some(is) : is(m.href)
            return (
              <a key={m.href} href={`#${m.href}`} aria-current={active ? 'page' : undefined} className={cx('relative flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px]', active ? 'font-semibold text-brand-700' : 'font-medium text-slate-500')}>
                {active && <span className="absolute inset-x-3 top-0 h-0.5 rounded-b-full bg-brand-500" />}
                <m.icon className={cx('size-5', active && 'stroke-[2.2]')} />{m.label}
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
    <a href={`#${href}`} aria-current={active ? 'page' : undefined} className={cx('flex min-h-9 items-center gap-2.5 rounded-md px-2.5 text-sm transition-colors', active ? 'bg-brand-50 font-semibold text-brand-700' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900')}>
      <Icon className={cx('size-[18px]', active ? 'text-brand-600' : 'text-slate-500')} />{label}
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
      <h1 className="text-[22px] font-semibold text-slate-900">Plus</h1>
      {items.filter((i) => i.show).map((i) => (
        <a key={i.href} href={`#${i.href}`} className="surface flex min-h-14 items-center gap-3 rounded-xl px-4 py-3">
          <i.icon className="size-5 text-brand-500" />
          <div className="min-w-0"><div className="font-medium text-slate-900">{i.label}</div><div className="truncate text-sm text-slate-500">{i.hint}</div></div>
        </a>
      ))}
      <button onClick={() => supabase.auth.signOut()} className="surface flex min-h-14 w-full items-center gap-3 rounded-xl px-4 text-left text-rose-700">
        <LogOut className="size-5" /> Se déconnecter <span className="ml-auto text-sm text-slate-500">{profile?.email}</span>
      </button>
    </div>
  )
}
