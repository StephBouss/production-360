import { useCallback, useEffect, useState } from 'react'
import { Bell, BellOff, BellRing } from 'lucide-react'
import { supabase, q } from '../lib/supabase'
import { useSession } from '../lib/session'
import { disablePush, enablePush, pushState, type PushState } from '../lib/push'
import { Button, Sheet, cx, fmtDate } from './ui'

interface Notif { id: string; task_id: string | null; title: string; body: string | null; created_at: string; read_at: string | null }

/** Cloche : relances reçues (date de retour atteinte), et activation des notifications du téléphone. */
export function NotificationBell({ className }: { className?: string }) {
  const { profile } = useSession()
  const [items, setItems] = useState<Notif[]>([])
  const [open, setOpen] = useState(false)
  const load = useCallback(async (): Promise<Notif[] | null> => {
    if (!profile) return null
    try {
      const rows = await q(supabase.from('notifications').select('id, task_id, title, body, created_at, read_at')
        .order('created_at', { ascending: false }).limit(30)) as Notif[]
      setItems(rows)
      return rows
    } catch { return null /* hors connexion : on réessaiera */ }
  }, [profile])
  useEffect(() => {
    load()
    const timer = setInterval(load, 5 * 60_000)
    const onVis = () => document.visibilityState === 'visible' && load()
    document.addEventListener('visibilitychange', onVis)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVis) }
  }, [load])

  const unread = items.filter((n) => !n.read_at)
  async function show() {
    setOpen(true)
    // Liste rafraîchie à l'ouverture : une relance arrivée depuis le dernier chargement s'affiche tout de suite.
    const fresh = (await load()) ?? items
    const toMark = fresh.filter((n) => !n.read_at)
    if (toMark.length) {
      const at = new Date().toISOString()
      await supabase.from('notifications').update({ read_at: at }).in('id', toMark.map((n) => n.id))
    }
  }
  function close() { setOpen(false); load() }

  return (
    <>
      <button type="button" onClick={show} aria-label={unread.length ? `Relances : ${unread.length} non lue(s)` : 'Relances'}
        className={cx('tap relative flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800', className)}>
        <Bell className="size-5" />
        {unread.length > 0 && <span className="num absolute right-1 top-1 flex min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-semibold leading-4 text-white">{unread.length}</span>}
      </button>
      <Sheet open={open} onClose={close} title="Relances">
        <div className="space-y-4">
          <PushToggle />
          {items.length === 0
            ? <p className="text-sm text-slate-500">Aucune relance. Fixez une date de retour sur une tâche en vérification ou chez le client : vous serez relancé ce jour-là, puis tous les 2 jours.</p>
            : <ul className="divide-y divide-line">
              {items.map((n) => (
                <li key={n.id}>
                  <a href={n.task_id ? `#/taches/${n.task_id}` : '#/'} onClick={close} className="flex min-h-12 items-start gap-2 py-2.5">
                    <span className={cx('mt-1.5 size-2 shrink-0 rounded-full', n.read_at ? 'bg-slate-200' : 'bg-rose-600')} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-slate-900">{n.title}</span>
                      {n.body && <span className="block text-sm text-slate-600">{n.body}</span>}
                      <span className="block text-xs text-slate-400">{fmtDate(n.created_at, true)}</span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>}
        </div>
      </Sheet>
    </>
  )
}

function PushToggle() {
  const [state, setState] = useState<PushState | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { pushState().then(setState) }, [])
  if (!state) return null
  const run = async (f: () => Promise<PushState>) => {
    setBusy(true); setErr(null)
    try { setState(await f()) } catch (e: any) { setErr(e.message ?? String(e)) } finally { setBusy(false) }
  }
  return (
    <div className="rounded-lg border border-line p-3 text-sm">
      {state === 'on' && <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-slate-700"><BellRing className="size-4 text-brand-600" />Notifications activées sur cet appareil.</span>
        <Button kind="ghost" disabled={busy} onClick={() => run(disablePush)}>Désactiver</Button>
      </div>}
      {state === 'off' && <div className="space-y-2">
        <p className="text-slate-700">Recevez aussi les relances sur cet appareil, même application fermée.</p>
        <Button kind="primary" disabled={busy} onClick={() => run(enablePush)}><BellRing className="size-4" />Activer les notifications</Button>
      </div>}
      {state === 'denied' && <p className="flex items-start gap-2 text-slate-700"><BellOff className="mt-0.5 size-4 shrink-0" />Les notifications sont bloquées pour ce site. Autorisez-les dans les réglages du navigateur, puis rouvrez cette fenêtre.</p>}
      {state === 'install' && <p className="text-slate-700">Sur iPhone, ajoutez d’abord l’application à l’écran d’accueil (Partager → Sur l’écran d’accueil), puis ouvrez-la depuis l’icône pour activer les notifications.</p>}
      {state === 'unsupported' && <p className="text-slate-700">Ce navigateur ne gère pas les notifications. Les relances restent visibles ici.</p>}
      {err && <p className="mt-2 text-rose-700">{err}</p>}
    </div>
  )
}
