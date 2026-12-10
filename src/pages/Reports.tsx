import { useState } from 'react'
import { FileText, RefreshCw } from 'lucide-react'
import { supabase, q } from '../lib/supabase'
import { useSession, nameOf } from '../lib/session'
import { useAsync } from '../lib/useAsync'
import { go } from '../lib/router'
import { weeklyPeriod, monthlyPeriod } from '../lib/metrics'
import { Badge, Button, Card, Empty, ErrorBox, Loading, PageHeader, Section, Segmented, Sheet, fmtDate } from '../components/ui'
import { DictateTextarea } from '../components/Dictation'

export interface ReportRow {
  id: string; kind: 'hebdo' | 'mensuel'; scope: 'equipe' | 'personnel'; profile_id: string | null
  period_start: string; period_end: string; revision: number; revision_note: string | null
  generated_at: string; generated_by: string
}

/** Affiche la période : début inclus, fin exclue présentée comme dernier jour inclus. */
export function periodLabel(r: { kind: string; period_start: string; period_end: string }, tz = 'Africa/Libreville') {
  const last = new Date(new Date(r.period_end).getTime() - 1)
  const f = (d: Date, y = false) => new Intl.DateTimeFormat('fr-FR', { timeZone: tz, day: 'numeric', month: 'long', ...(y ? { year: 'numeric' } : {}) }).format(d)
  if (r.kind === 'mensuel') return new Intl.DateTimeFormat('fr-FR', { timeZone: tz, month: 'long', year: 'numeric' }).format(new Date(r.period_start))
  return `du ${f(new Date(r.period_start))} au ${f(last, true)}`
}

export default function Reports() {
  const { isManager, profile, profiles, settings } = useSession()
  const tz = settings?.timezone ?? 'Africa/Libreville'
  const [kind, setKind] = useState<'tous' | 'hebdo' | 'mensuel'>('tous')
  const [scope, setScope] = useState<'personnel' | 'equipe'>(isManager ? 'equipe' : 'personnel')
  const [gen, setGen] = useState(false)

  const list = useAsync(async () => {
    let r = supabase.from('reports')
      .select('id, kind, scope, profile_id, period_start, period_end, revision, revision_note, generated_at, generated_by')
      .eq('scope', scope).order('period_start', { ascending: false }).order('revision', { ascending: false }).limit(200)
    if (scope === 'personnel' && !isManager) r = r.eq('profile_id', profile!.id)
    return (await q(r)) as ReportRow[]
  }, [scope, profile?.id])

  const jobs = useAsync(async () => (isManager
    ? q(supabase.from('job_runs').select('*').order('started_at', { ascending: false }).limit(15)) : Promise.resolve([])) as Promise<any[]>, [isManager])

  const rows = (list.data ?? []).filter((r) => kind === 'tous' || r.kind === kind)

  return (
    <div className="space-y-4">
      <PageHeader title="Rapports" subtitle={`Générés automatiquement (fuseau ${tz}) — hebdo le samedi, mensuel le 1er`}
        actions={isManager && <Button kind="primary" onClick={() => setGen(true)}><RefreshCw className="size-4" /> Générer / réviser</Button>} />

      <div className="flex flex-wrap gap-2">
        {isManager && <Segmented value={scope} onChange={setScope} options={[{ value: 'equipe', label: 'Équipe' }, { value: 'personnel', label: 'Personnels' }]} />}
        <Segmented value={kind} onChange={setKind} options={[{ value: 'tous', label: 'Tous' }, { value: 'hebdo', label: 'Hebdomadaires' }, { value: 'mensuel', label: 'Mensuels' }]} />
      </div>

      {list.loading ? <Loading /> : list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : rows.length === 0 ? (
        <Empty title="Aucun rapport pour l'instant" hint="Le premier rapport hebdomadaire sera généré samedi à 08 h (heure de Libreville)." />
      ) : (
        <div className="grid gap-2">
          {rows.map((r) => (
            <Card key={r.id} onClick={() => go(`/rapports/${r.id}`)} className="flex items-center gap-3 !p-4">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600"><FileText className="size-5" /></div>
              <div className="min-w-0 flex-1">
                <div className="font-medium">
                  {r.kind === 'hebdo' ? 'Hebdomadaire' : 'Mensuel'} · {periodLabel(r, tz)}
                </div>
                <div className="text-xs text-slate-500">
                  {r.scope === 'personnel' ? nameOf(profiles, r.profile_id) + ' · ' : ''}
                  généré le {fmtDate(r.generated_at, true, tz)} ({r.generated_by === 'auto' ? 'automatique' : 'manuel'})
                </div>
              </div>
              {r.revision > 1 && <Badge tone="amber">Révision {r.revision}</Badge>}
            </Card>
          ))}
        </div>
      )}

      {isManager && (
        <Section title="Journal des exécutions">
          {jobs.loading ? <Loading /> : jobs.error ? <ErrorBox error={jobs.error} /> : (jobs.data ?? []).length === 0 ? (
            <p className="text-sm text-slate-500">Aucune exécution enregistrée.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {jobs.data!.map((j) => (
                <li key={j.id} className="flex flex-wrap items-center gap-2 py-2">
                  <Badge tone={j.status === 'succes' ? 'mint' : j.status === 'erreur' ? 'rose' : 'slate'}>
                    {j.status === 'succes' ? 'Succès' : j.status === 'erreur' ? 'Erreur' : 'Déjà fait'}
                  </Badge>
                  <span className="font-medium">{j.job}</span>
                  <span className="text-slate-500">{fmtDate(j.started_at, true, tz)}</span>
                  {j.message && <span className="w-full text-xs text-slate-500">{j.message}</span>}
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      <GenerateSheet open={gen} onClose={() => setGen(false)} tz={tz} onDone={() => { setGen(false); list.reload(); jobs.reload() }}
        dow={settings?.weekly_report_dow ?? 6} hour={settings?.weekly_report_hour ?? 8} mhour={settings?.monthly_report_hour ?? 8} />
    </div>
  )
}

function GenerateSheet({ open, onClose, onDone, tz, dow, hour, mhour }:
  { open: boolean; onClose: () => void; onDone: () => void; tz: string; dow: number; hour: number; mhour: number }) {
  const [kind, setKind] = useState<'hebdo' | 'mensuel'>('hebdo')
  const [which, setWhich] = useState<'close' | 'courante'>('close')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const now = new Date()
  const last = kind === 'hebdo' ? weeklyPeriod(now, tz, dow, hour) : monthlyPeriod(now, tz, mhour)
  const start = which === 'close' ? last.start : last.end
  const label = periodLabel({ kind, period_start: start.toISOString(),
    period_end: (which === 'close' ? last.end : new Date(last.end.getTime() + (kind === 'hebdo' ? 7 * 864e5 : 31 * 864e5))).toISOString() }, tz)

  async function submit() {
    setBusy(true); setErr(null)
    try {
      await q(supabase.rpc('regenerate_report', { p_kind: kind, p_start: start.toISOString(), p_note: note }))
      setNote(''); onDone()
    } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }
  return (
    <Sheet open={open} onClose={onClose} title="Générer ou réviser un rapport">
      <div className="space-y-4">
        <Segmented value={kind} onChange={setKind} options={[{ value: 'hebdo', label: 'Hebdomadaire' }, { value: 'mensuel', label: 'Mensuel' }]} />
        <Segmented value={which} onChange={setWhich} options={[{ value: 'close', label: 'Dernière période close' }, { value: 'courante', label: 'Période en cours (provisoire)' }]} />
        <p className="text-sm text-slate-600">Période : <b>{label}</b></p>
        <div>
          <DictateTextarea label="Motif (obligatoire)" value={note} onChange={setNote} placeholder="Ex. correction d'une date de livraison" />
          <p className="mt-1 text-xs text-slate-500">Si un rapport existe déjà, une nouvelle révision identifiable est créée ; l'ancienne est conservée.</p>
        </div>
        {err && <ErrorBox error={err} />}
        <Button kind="primary" className="w-full" disabled={busy || !note.trim()} onClick={submit}>{busy ? 'Génération…' : 'Générer'}</Button>
      </div>
    </Sheet>
  )
}
