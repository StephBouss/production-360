import { SessionProvider, useSession } from './lib/session'
import { useRoute, match } from './lib/router'
import { Layout, MorePage } from './components/Layout'
import { ErrorBox, Loading } from './components/ui'
import Login from './pages/Login'
import Home from './pages/Home'
import Tasks from './pages/Tasks'
import TaskDetail from './pages/TaskDetail'
import Priorities from './pages/Priorities'
import Calendar from './pages/Calendar'
import Reports from './pages/Reports'
import ReportView from './pages/ReportView'
import Clients from './pages/Clients'
import Finance from './pages/Finance'
import Projects, { ProjectDetail } from './pages/Projects'
import Team from './pages/Team'
import MemberSpace from './pages/MemberSpace'
import SettingsPage from './pages/Settings'

function Routes() {
  const { session, profile, loading, error, reload } = useSession()
  const path = useRoute()
  if (loading) return <Loading label="Ouverture de Production 360…" />
  if (!session) return <Login />
  if (error || !profile) return <div className="p-4"><ErrorBox error={error ?? 'Profil introuvable ou désactivé.'} onRetry={reload} /></div>

  let page
  let m
  if (path === '/') page = <Home />
  else if (path === '/taches') page = <Tasks />
  else if ((m = match('/taches/:id', path))) page = <TaskDetail id={m.id} />
  else if (path === '/priorites') page = <Priorities />
  else if (path === '/calendrier') page = <Calendar />
  else if (path === '/rapports') page = <Reports />
  else if ((m = match('/rapports/:id', path))) page = <ReportView id={m.id} />
  else if (path === '/plus') page = <MorePage />
  else if (path === '/projets') page = <Projects />
  else if ((m = match('/projets/:id', path))) page = <ProjectDetail id={m.id} />
  else if (path === '/clients') page = <Clients />
  else if (path === '/clients/prestataires') page = <Clients tab="prestataires" />
  else if (path === '/finances') page = <Finance />
  else if (path === '/equipe') page = <Team />
  else if ((m = match('/equipe/:id', path))) page = <MemberSpace id={m.id} />
  else if (path === '/moi') page = <MemberSpace id={profile.id} />
  else if (path === '/parametres') page = <SettingsPage />
  else page = <ErrorBox error="Page introuvable." />
  return <Layout path={path}>{page}</Layout>
}

export default function App() {
  return <SessionProvider><Routes /></SessionProvider>
}
