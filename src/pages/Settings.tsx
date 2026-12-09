import { useState } from 'react'
import { supabase, q } from '../lib/supabase'
import { useSession } from '../lib/session'
import { useAsync } from '../lib/useAsync'
import type { ServiceType, Settings } from '../lib/types'
import { Badge, Button, Empty, ErrorBox, Field, Loading, PageHeader, Section } from '../components/ui'

const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi']

export default function SettingsPage() {
  const { settings, isAdmin, isManager, reload } = useSession()
  if (!isManager) return <Empty title="Accès réservé" hint="Les paramètres sont gérés par la direction et le Responsable Production." />
  if (!settings) return <Loading />
  return (
    <div className="space-y-4">
      <PageHeader title="Paramètres" subtitle={isAdmin ? 'Agence, priorités, rapports et catalogue' : 'Catalogue des prestations (les autres réglages sont réservés à la direction)'} />
      <AgencyForm s={settings} readOnly={!isAdmin} onSaved={reload} />
      <Catalogue />
    </div>
  )
}

function AgencyForm({ s, readOnly, onSaved }: { s: Settings; readOnly: boolean; onSaved: () => void }) {
  const [v, setV] = useState({ ...s, recipients: s.report_email_recipients.join(', ') })
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState(false)
  const set = (patch: Partial<typeof v>) => { setV({ ...v, ...patch }); setOk(false) }
  const w = v.score_weights ?? {}

  async function save() {
    setBusy(true); setErr(null)
    try {
      const recipients = v.recipients.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean)
      if (recipients.some((x) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x))) throw new Error('Une adresse e-mail est invalide.')
      if (v.report_email_enabled && recipients.length === 0) throw new Error("Indiquez explicitement au moins un destinataire pour l'envoi par e-mail.")
      const th = Number(v.urgency_threshold_hours)
      if (!Number.isInteger(th) || th < 1 || th > 720) throw new Error('Seuil d\'urgence : entre 1 et 720 heures.')
      await q(supabase.from('agency_settings').update({
        name: v.name, urgency_threshold_hours: th,
        weekly_report_enabled: v.weekly_report_enabled, weekly_report_dow: v.weekly_report_dow, weekly_report_hour: v.weekly_report_hour,
        monthly_report_enabled: v.monthly_report_enabled, monthly_report_hour: v.monthly_report_hour,
        report_email_enabled: v.report_email_enabled, report_email_recipients: recipients,
        score_enabled: v.score_enabled, score_weights: v.score_weights, updated_at: new Date().toISOString(),
      }).eq('id', true))
      setOk(true); onSaved()
    } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }

  return (
    <fieldset disabled={readOnly} className="space-y-4">
      <Section title="Agence">
        <Field label="Nom de l'agence"><input className="input" value={v.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <p className="text-sm text-slate-600">Fuseau : <b>{s.timezone}</b> · Devise : <b>FCFA (XAF)</b>{s.is_demo && <Badge tone="indigo" className="ml-2">Base de démonstration</Badge>}</p>
      </Section>

      <Section title="Priorités (matrice d'Eisenhower)">
        <Field label="Seuil d'urgence suggérée (heures avant échéance)" hint="L'urgence est seulement suggérée ; l'importance est toujours choisie explicitement.">
          <input className="input" inputMode="numeric" value={v.urgency_threshold_hours} onChange={(e) => set({ urgency_threshold_hours: e.target.value as any })} />
        </Field>
      </Section>

      <Section title="Rapports automatiques">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.weekly_report_enabled} onChange={(e) => set({ weekly_report_enabled: e.target.checked })} /> Rapport hebdomadaire</label>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Jour"><select className="input" value={v.weekly_report_dow} onChange={(e) => set({ weekly_report_dow: +e.target.value })}>
            {DAYS.map((d, i) => <option key={i} value={i}>{d}</option>)}</select></Field>
          <Field label="Heure"><select className="input" value={v.weekly_report_hour} onChange={(e) => set({ weekly_report_hour: +e.target.value })}>
            {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')} h</option>)}</select></Field>
        </div>
        <p className="text-xs text-slate-500">Couvre les 7 jours précédents : du {DAYS[v.weekly_report_dow]} 00 h au {DAYS[v.weekly_report_dow]} suivant 00 h (exclu).</p>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.monthly_report_enabled} onChange={(e) => set({ monthly_report_enabled: e.target.checked })} /> Rapport mensuel (le 1er, mois civil précédent)</label>
        <Field label="Heure du rapport mensuel"><select className="input" value={v.monthly_report_hour} onChange={(e) => set({ monthly_report_hour: +e.target.value })}>
          {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')} h</option>)}</select></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.report_email_enabled} onChange={(e) => set({ report_email_enabled: e.target.checked })} /> Envoyer le rapport d'équipe par e-mail</label>
        <Field label="Destinataires (liste explicite)" hint="Aucun envoi automatique à toute la direction : seules ces adresses reçoivent le rapport.">
          <input className="input" value={v.recipients} onChange={(e) => set({ recipients: e.target.value })} placeholder="prenom.nom@agence.ga" />
        </Field>
      </Section>

      <Section title="Score global (facultatif)">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.score_enabled} onChange={(e) => set({ score_enabled: e.target.checked })} /> Afficher un score global (désactivé par défaut)</label>
        <div className="grid grid-cols-3 gap-2">
          {[['delais', 'Délais'], ['premier_coup', 'Premier coup'], ['engagements', 'Engagements']].map(([k, l]) => (
            <Field key={k} label={`Poids ${l}`}><input className="input" inputMode="numeric" value={w[k] ?? 0}
              onChange={(e) => set({ score_weights: { ...w, [k]: Math.max(0, Number(e.target.value) || 0) } })} /></Field>
          ))}
        </div>
        <p className="text-xs text-slate-500">Les indicateurs non calculables sont exclus du score, et les poids sont renormalisés.</p>
      </Section>

      {!readOnly && <>
        {err && <ErrorBox error={err} />}
        {ok && <p role="status" className="text-sm text-emerald-700">Paramètres enregistrés.</p>}
        <Button kind="primary" className="w-full md:w-auto" disabled={busy} onClick={save}>{busy ? 'Enregistrement…' : 'Enregistrer'}</Button>
      </>}
    </fieldset>
  )
}

function Catalogue() {
  const list = useAsync(async () => (await q(supabase.from('service_types').select('*').order('position'))) as ServiceType[], [])
  const [name, setName] = useState(''); const [err, setErr] = useState<string | null>(null)
  const run = async (fn: () => PromiseLike<any>) => { setErr(null); try { await q(fn() as any); list.reload() } catch (e: any) { setErr(e.message) } }
  return (
    <Section title="Catalogue des types de prestations">
      {list.loading ? <Loading /> : list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : (
        <ul className="divide-y divide-slate-100 text-sm">
          {list.data!.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className={t.active ? 'font-medium' : 'text-slate-400 line-through'}>{t.name}</span>
              {t.is_internal && <Badge>Interne</Badge>}
              <Button kind="ghost" className="ml-auto !min-h-8" onClick={() => run(() => supabase.from('service_types').update({ active: !t.active }).eq('id', t.id))}>
                {t.active ? 'Désactiver' : 'Réactiver'}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nouveau type de prestation" aria-label="Nouveau type" />
        <Button disabled={!name.trim()} onClick={() => run(() => supabase.from('service_types').insert({ name: name.trim(), position: (list.data?.length ?? 0) + 1 })).then(() => setName(''))}>Ajouter</Button>
      </div>
      <p className="text-xs text-slate-500">Un type utilisé n'est jamais supprimé : il est désactivé pour conserver l'historique.</p>
      {err && <ErrorBox error={err} />}
    </Section>
  )
}
