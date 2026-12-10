// Production 360 — envoi des relances sur les téléphones (Web Push), Supabase Edge Function (Deno).
// Appelée toutes les heures par pg_cron (migration *_cron_relances.sql), juste après run_return_reminders().
// - N'envoie que les relances pas encore envoyées (pushed_at vide) des 2 derniers jours.
// - Supprime les abonnements expirés (404 / 410).
// Secrets (côté serveur uniquement) : PUSH_SECRET, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, APP_URL.
// SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY sont fournis automatiquement par Supabase.
import { createClient } from 'npm:@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'

Deno.serve(async (req) => {
  const secret = Deno.env.get('PUSH_SECRET')
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) return new Response('Non autorisé', { status: 401 })
  if (!Deno.env.get('VAPID_PUBLIC_KEY') || !Deno.env.get('VAPID_PRIVATE_KEY')) return new Response('Clés VAPID manquantes', { status: 500 })
  const app = Deno.env.get('APP_URL') ?? 'https://production-360.vercel.app'
  webpush.setVapidDetails(app, Deno.env.get('VAPID_PUBLIC_KEY')!, Deno.env.get('VAPID_PRIVATE_KEY')!)
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

  const { data: notes, error } = await db.from('notifications').select('id, profile_id, task_id, title, body')
    .is('pushed_at', null).gte('created_at', new Date(Date.now() - 2 * 864e5).toISOString()).limit(200)
  if (error) return new Response(error.message, { status: 500 })
  if (!notes?.length) return Response.json({ envoyees: 0 })

  const { data: subs, error: se } = await db.from('push_subscriptions').select('id, profile_id, endpoint, p256dh, auth')
    .in('profile_id', [...new Set(notes.map((n) => n.profile_id))])
  if (se) return new Response(se.message, { status: 500 })

  let sent = 0
  const expired = new Set<string>()
  for (const n of notes) {
    const payload = JSON.stringify({ title: n.title, body: n.body ?? '', tag: n.id, url: n.task_id ? `/#/taches/${n.task_id}` : '/' })
    for (const s of (subs ?? []).filter((x) => x.profile_id === n.profile_id && !expired.has(x.id))) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400 })
        sent++
      } catch (e: any) {
        if (e?.statusCode === 404 || e?.statusCode === 410) expired.add(s.id)
      }
    }
    // marquée envoyée même sans appareil abonné : la relance reste visible dans la cloche
    await db.from('notifications').update({ pushed_at: new Date().toISOString() }).eq('id', n.id)
  }
  if (expired.size) await db.from('push_subscriptions').delete().in('id', [...expired])
  return Response.json({ relances: notes.length, envoyees: sent, abonnements_expires: expired.size })
})
