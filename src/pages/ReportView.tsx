import { useState } from 'react'
import { ArrowLeft, ChevronRight, Download, Printer } from 'lucide-react'
import { supabase, q } from '../lib/supabase'
import { useSession, nameOf } from '../lib/session'
import { useAsync } from '../lib/useAsync'
import { go } from '../lib/router'
import { STATUS_LABEL, formatRatio, formatXAF, type TaskStatus } from '../lib/metrics'
import { downloadCsv } from '../lib/export'
import { Badge, Button, Card, Empty, ErrorBox, Loading, PageHeader, Section, fmtDate, fmtMin } from '../components/ui'
import { periodLabel, type ReportRow } from './Reports'
import { ReportKpiDetail, type KpiKey } from '../components/ReportKpiDetail'

type R = ReportRow & { data: any }

const RATIOS: { key: KpiKey; label: string; hint: string }[] = [
  { key: 'delais', label: 'Respect des délais', hint: 'remises ≤ échéance initiale / tâches terminées avec échéance' },
  { key: 'delais_ajustes', label: 'Délais ajustés', hint: 'hors retards dus au client, au brief, à une dépendance ou à une autre personne' },
  { key: 'engagements', label: 'Engagements tenus', hint: 'remises ≤ échéance révisée' },
  { key: 'premier_coup', label: 'Validées du premier coup', hint: 'sans aucun retour / tâches terminées' },
]

export default function ReportView({ id }: { id: string }) {
  const { profiles, financeRead, settings } = useSession()
  const tz = settings?.timezone ?? 'Africa/Libreville'
  const [open, setOpen] = useState<KpiKey | null>(null)
  const { data, error, loading, reload } = useAsync(async () => {
    const r = (await q(supabase.from('reports').select('*').eq('id', id).maybeSingle())) as R | null
    let fin: any = null
    if (r && r.scope === 'equipe' && financeRead) {
      const f = (await q(supabase.from('report_finance').select('data').eq('report_id', id).maybeSingle())) as any
      fin = f?.data ?? null
    }
    return { r, fin }
  }, [id, financeRead])

  if (loading) return <Loading />
  if (error) return <ErrorBox error={error} onRetry={reload} />
  if (!data?.r) return <Empty title="Rapport introuvable ou non autorisé" action={<Button onClick={() => go('/rapports')}>Retour</Button>} />
  const { r, fin } = data
  const d = r.data ?? {}
  const ind = d.indicateurs ?? {}
  const prev = d.periode_precedente ?? {}
  const who = r.scope === 'personnel' ? nameOf(profiles, r.profile_id) : 'Équipe'
  const title = `Rapport ${r.kind === 'hebdo' ? 'hebdomadaire' : 'mensuel'} — ${who}`

  function exportCsv() {
    const rows: (string | number | null)[][] = [['Section', 'Élément', 'Valeur', 'Détail']]
    rows.push(['Rapport', 'Période', periodLabel(r, tz), `début ${r.period_start} · fin exclue ${r.period_end} (UTC)`])
    rows.push(['Rapport', 'Révision', r.revision, r.revision_note ?? ''])
    rows.push(['Indicateurs', 'Tâches terminées', ind.terminees ?? 0, `période précédente : ${prev.terminees ?? 0}`])
    rows.push(['Indicateurs', 'Volume pondéré (points)', ind.volume_pondere ?? 0, `${ind.sans_complexite ?? 0} sans complexité`])
    for (const k of RATIOS) {
      const x = ind[k.key] ?? {}
      rows.push(['Indicateurs', k.label, formatRatio(x), `${x.num ?? 0} / ${x.den ?? 0}`])
    }
    rows.push(['Indicateurs', 'Corrections imputables production', ind.corrections_production ?? 0, ''])
    rows.push(['Indicateurs', 'Corrections autres causes', ind.corrections_autres ?? 0, ''])
    rows.push(['Indicateurs', 'Temps saisi (min)', ind.temps_saisi_periode_min ?? 0, ''])
    const lists: [string, any[]][] = [['Terminées', d.terminees], ['En cours', d.en_cours], ['Retard ou bloquées', d.retard_ou_bloquees],
      ['En attente de validation', d.attentes_validation], ['Priorités suivantes', d.priorites_suivantes]]
    for (const [name, list] of lists) for (const t of list ?? [])
      rows.push([name, t.titre, STATUS_LABEL[t.statut as TaskStatus] ?? t.statut, [t.responsable, t.projet, t.echeance].filter(Boolean).join(' · ')])
    for (const x of d.par_prestation ?? []) rows.push(['Par prestation', x.prestation, x.terminees, `${x.points} pts · ${x.minutes} min`])
    for (const x of d.par_client ?? []) rows.push(['Par client', `${x.client} / ${x.projet}`, x.terminees, ''])
    if (fin) {
      rows.push(['Finances (FCFA)', 'Commandé HT', fin.commande_ht, ''])
      rows.push(['Finances (FCFA)', 'Livré HT', fin.livre_ht, ''])
      rows.push(['Finances (FCFA)', 'Facturé HT net des avoirs', fin.facture_ht, `TTC ${fin.facture_ttc}`])
      rows.push(['Finances (FCFA)', 'Encaissé TTC net des remboursements', fin.encaisse_ttc, ''])
      rows.push(['Finances (FCFA)', 'Marge estimée', fin.marge_estimee, fin.marge_incomplete ? 'Estimation incomplète' : ''])
      rows.push(['Finances (FCFA)', 'Non attribué HT', fin.non_attribue_ht, ''])
    }
    if (d.finance_perso) rows.push(['Ma contribution (FCFA)', 'Contribution HT', d.finance_perso.contribution_xaf, ''])
    downloadCsv(`rapport-${r.kind}-${r.period_start.slice(0, 10)}-r${r.revision}.csv`, rows)
  }

  return (
    <div className="space-y-4">
      <button className="no-print tap -ml-2 inline-flex items-center gap-1 rounded-xl px-2 text-sm text-slate-600" onClick={() => go('/rapports')}>
        <ArrowLeft className="size-4" /> Rapports
      </button>
      <PageHeader title={title} subtitle={`${periodLabel(r, tz)} · généré le ${fmtDate(r.generated_at, true, tz)}`}
        actions={<div className="no-print flex gap-2">
          <Button onClick={exportCsv}><Download className="size-4" /> Excel (CSV)</Button>
          <Button onClick={() => window.print()}><Printer className="size-4" /> PDF</Button>
        </div>} />
      {r.revision > 1 && (
        <Card className="!p-3 text-sm"><Badge tone="amber">Révision {r.revision}</Badge> <span className="ml-1 text-slate-600">{r.revision_note}</span></Card>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Kpi onClick={() => setOpen('terminees')} label="Tâches terminées" value={ind.terminees ?? 0} prev={prev.terminees} />
        <Kpi onClick={() => setOpen('volume')} label="Volume pondéré" value={`${ind.volume_pondere ?? 0} pts`} hint={ind.sans_complexite ? `${ind.sans_complexite} sans complexité` : undefined} />
        {RATIOS.map((k) => {
          const x = ind[k.key] ?? {}
          return <Kpi key={k.key} onClick={() => setOpen(k.key)} label={k.label} value={formatRatio(x)} hint={`${x.num ?? 0} / ${x.den ?? 0} — ${k.hint}`} />
        })}
        <Kpi onClick={() => setOpen('corrections')} label="Corrections (production)" value={ind.corrections_production ?? 0} hint={`${ind.corrections_autres ?? 0} dues à d'autres causes (non imputées)`} />
        <Kpi onClick={() => setOpen('temps')} label="Temps saisi" value={fmtMin(ind.temps_saisi_periode_min ?? 0)} hint={`prévu sur tâches terminées : ${fmtMin(ind.temps_prevu_min ?? 0)}`} />
        <Kpi onClick={() => setOpen('bloquees')} label="Bloquées / ouvertes" value={`${ind.bloquees ?? 0} / ${ind.ouvertes ?? 0}`} />
      </div>
      <ReportKpiDetail kpi={open} onClose={() => setOpen(null)} start={r.period_start} end={r.period_end}
        profileId={r.scope === 'personnel' ? r.profile_id : null} tz={tz} />

      {fin && (
        <Section title="Finances de la période (FCFA)" info="Ces quatre indicateurs sont distincts et ne s'additionnent pas.">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Commandé HT" value={formatXAF(fin.commande_ht)} />
            <Kpi label="Livré HT" value={formatXAF(fin.livre_ht)} />
            <Kpi label="Facturé HT (net d'avoirs)" value={formatXAF(fin.facture_ht)} hint={`TTC : ${formatXAF(fin.facture_ttc)}`} />
            <Kpi label="Encaissé TTC (net)" value={formatXAF(fin.encaisse_ttc)} />
          </div>
          <p className="text-sm text-slate-600">
            Marge estimée : <b>{formatXAF(fin.marge_estimee)}</b>{fin.marge_incomplete && <Badge tone="amber" className="ml-2">Estimation incomplète</Badge>}
            {' · '}Non attribué : <b>{formatXAF(fin.non_attribue_ht)}</b>
          </p>
        </Section>
      )}
      {d.finance_perso && (
        <Section title="Ma contribution"><p className="text-2xl font-semibold">{formatXAF(d.finance_perso.contribution_xaf)} <span className="text-sm font-normal text-slate-500">HT livré</span></p></Section>
      )}

      <TaskList title="Terminées" list={d.terminees} tz={tz} />
      <TaskList title="Retard ou bloquées" list={d.retard_ou_bloquees} tz={tz} />
      <TaskList title="En attente de validation" list={d.attentes_validation} tz={tz} />
      <TaskList title="En cours" list={d.en_cours} tz={tz} />
      {(d.difficultes ?? []).length > 0 && (
        <Section title="Difficultés">
          <ul className="space-y-1 text-sm">{d.difficultes.map((x: any, i: number) =>
            <li key={i}><b>{x.titre}</b> — {x.motif ?? 'motif non précisé'}{x.attente_de && ` (attente : ${x.attente_de})`}</li>)}</ul>
        </Section>
      )}
      <TaskList title="Priorités suivantes" list={d.priorites_suivantes} tz={tz} />

      {r.kind === 'mensuel' && (
        <>
          {(d.par_prestation ?? []).length > 0 && (
            <Section title="Par type de prestation">
              <Table head={['Prestation', 'Terminées', 'Points', 'Temps']} rows={d.par_prestation.map((x: any) => [x.prestation, x.terminees, x.points, fmtMin(x.minutes)])} />
            </Section>
          )}
          {(d.par_client ?? []).length > 0 && (
            <Section title="Par client et projet">
              <Table head={['Client', 'Projet', 'Terminées']} rows={d.par_client.map((x: any) => [x.client, x.projet, x.terminees])} />
            </Section>
          )}
          {(d.par_personne ?? []).length > 0 && (
            <Section title="Par personne">
              <Table head={['Personne', 'Terminées', 'Délais', 'Premier coup']} rows={d.par_personne.map((x: any) =>
                [x.profil, x.indicateurs?.terminees ?? 0, formatRatio(x.indicateurs?.delais), formatRatio(x.indicateurs?.premier_coup)])} />
            </Section>
          )}
          {d.donnees_manquantes && (
            <Section title="Données manquantes">
              <p className="text-sm text-slate-600">
                {d.donnees_manquantes.a_qualifier} tâche(s) à qualifier · {d.donnees_manquantes.sans_estimation} sans estimation · {d.donnees_manquantes.sans_echeance} sans échéance
              </p>
            </Section>
          )}
        </>
      )}
      <p className="text-xs text-slate-500">
        Instantané figé à la génération. Période {r.period_start} → {r.period_end} (fin exclue, UTC), fuseau {d.fuseau ?? tz}.
        « Non calculable » = dénominateur nul.
      </p>
    </div>
  )
}

function Kpi({ label, value, hint, prev, onClick }: { label: string; value: string | number; hint?: string; prev?: number; onClick?: () => void }) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
        {label}
        {onClick && <ChevronRight className="no-print size-4 shrink-0 text-slate-300 transition-colors group-hover:text-brand-500" />}
      </div>
      <div className="mt-1 text-xl font-semibold">{value}</div>
      {prev !== undefined && <div className="text-xs text-slate-500">période précédente : {prev}</div>}
      {hint && <div className="mt-1 text-xs text-slate-500">{hint}</div>}
    </>
  )
  if (!onClick) return <Card className="!p-4">{body}</Card>
  return (
    <button type="button" onClick={onClick}
      className="surface group rounded-xl p-4 text-left transition-colors hover:border-brand-300 focus-visible:outline-2 focus-visible:outline-brand-500">
      {body}
    </button>
  )
}

function TaskList({ title, list, tz }: { title: string; list?: any[]; tz: string }) {
  if (!list || list.length === 0) return null
  return (
    <Section title={`${title} (${list.length})`}>
      <ul className="divide-y divide-slate-100">
        {list.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
            <span className="font-medium">{t.titre}</span>
            <Badge>{STATUS_LABEL[t.statut as TaskStatus] ?? t.statut}</Badge>
            {t.bloquee && <Badge tone="rose">Bloquée</Badge>}
            <span className="text-slate-500">{[t.responsable, t.projet].filter(Boolean).join(' · ')}</span>
            {t.echeance && <span className="text-slate-500">échéance {fmtDate(t.echeance, false, tz)}</span>}
            {t.prochaine_action && <span className="w-full text-xs text-slate-500">Prochaine action : {t.prochaine_action}</span>}
          </li>
        ))}
      </ul>
    </Section>
  )
}

function Table({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="text-left text-xs text-slate-500">{head.map((h) => <th key={h} className="py-1 pr-3 font-medium">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-slate-100">{r.map((c, j) => <td key={j} className="py-1.5 pr-3">{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}
