// Production 360 — envoi OPTIONNEL des rapports d'équipe par e-mail (Supabase Edge Function, Deno).
// - Ne fait rien si agency_settings.report_email_enabled = false.
// - N'envoie qu'aux destinataires listés explicitement (jamais « toute la direction »).
// - Aucun montant financier dans l'e-mail : seulement des indicateurs et un lien vers l'application
//   (les montants restent soumis aux droits d'accès).
// - Idempotent : reports.emailed_at est renseigné après envoi ; un rapport n'est jamais renvoyé.
// Secrets (côté serveur uniquement) : RESEND_API_KEY, REPORT_FROM, APP_URL, CRON_SECRET.
// SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY sont fournis automatiquement par Supabase.
import { createClient } from 'npm:@supabase/supabase-js@2'

const pct = (r: { taux: number | null } | undefined) => (r && r.taux !== null ? `${Math.round(r.taux * 100)} %` : 'Non calculable')

Deno.serve(async (req) => {
  if (req.headers.get('authorization') !== `Bearer ${Deno.env.get('CRON_SECRET')}`) return new Response('Non autorisé', { status: 401 })
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

  const { data: s, error: se } = await db.from('agency_settings').select('*').single()
  if (se) return new Response(se.message, { status: 500 })
  if (!s.report_email_enabled || s.report_email_recipients.length === 0) return Response.json({ envoyes: 0, motif: 'désactivé' })

  const { data: reports, error } = await db.from('reports').select('*')
    .eq('scope', 'equipe').is('emailed_at', null).gte('generated_at', new Date(Date.now() - 7 * 864e5).toISOString())
    .order('generated_at')
  if (error) return new Response(error.message, { status: 500 })

  let sent = 0
  for (const r of reports ?? []) {
    const d = r.data, i = d.indicateurs ?? {}
    const fmt = (x: string) => new Intl.DateTimeFormat('fr-FR', { timeZone: s.timezone, dateStyle: 'long' }).format(new Date(x))
    const subject = `${s.name} — rapport ${r.kind === 'hebdo' ? 'hebdomadaire' : 'mensuel'}${r.revision > 1 ? ` (révision ${r.revision})` : ''}`
    const text = [
      `Période : du ${fmt(r.period_start)} au ${fmt(new Date(new Date(r.period_end).getTime() - 1).toISOString())} inclus.`,
      r.revision_note ? `Motif de révision : ${r.revision_note}` : '',
      '',
      `Tâches terminées : ${i.terminees ?? 0}`,
      `Respect des délais : ${pct(i.delais)} (${i.delais?.num ?? 0}/${i.delais?.den ?? 0})`,
      `Validées du premier coup : ${pct(i.premier_coup)} (${i.premier_coup?.num ?? 0}/${i.premier_coup?.den ?? 0})`,
      `En retard ou bloquées : ${(d.retard_ou_bloquees ?? []).length}`,
      '',
      `Rapport complet : ${Deno.env.get('APP_URL')}/#/rapports/${r.id}`,
    ].filter((x) => x !== null).join('\n')

    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${Deno.env.get('RESEND_API_KEY')}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: Deno.env.get('REPORT_FROM'), to: s.report_email_recipients, subject, text }),
    })
    const ok = res.ok
    await db.from('job_runs').insert({ job: 'email-rapport', period_start: r.period_start, status: ok ? 'succes' : 'erreur',
      message: ok ? `${s.report_email_recipients.length} destinataire(s)` : `Envoi refusé (${res.status})`, finished_at: new Date().toISOString() })
    if (ok) { await db.from('reports').update({ emailed_at: new Date().toISOString() }).eq('id', r.id); sent++ }
  }
  return Response.json({ envoyes: sent })
})
