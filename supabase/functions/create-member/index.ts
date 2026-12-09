// Production 360 — création d'un membre de l'équipe (Supabase Edge Function, Deno).
// - Appelée par l'application avec le jeton de la personne connectée.
// - Administrateur : tout rôle et tout accès aux finances.
//   Responsable Production : uniquement un « Collaborateur » sans accès aux finances.
// - Crée le compte (e-mail confirmé) avec un mot de passe provisoire renvoyé UNE fois à l'appelant,
//   puis les objectifs et, si l'appelant a le droit de saisie financière, le coût horaire.
// SUPABASE_URL, SUPABASE_ANON_KEY et SUPABASE_SERVICE_ROLE_KEY sont fournis par Supabase (jamais côté client).
import { createClient } from 'npm:@supabase/supabase-js@2'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
const fail = (error: string, status = 400) => json({ error }, status)

const ROLES = ['admin', 'manager', 'member', 'finance'] as const
const FIN = ['none', 'read', 'write'] as const
const DATE = /^\d{4}-\d{2}-\d{2}$/

function tempPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  const s = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')
  return `P360-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return fail('Méthode non autorisée.', 405)

  const url = Deno.env.get('SUPABASE_URL')!
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })

  // Qui appelle ?
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  const { data: who, error: whoErr } = await admin.auth.getUser(token)
  if (whoErr || !who?.user) return fail('Session invalide : reconnectez-vous.', 401)
  const { data: me } = await admin.from('profiles').select('role, finance, active').eq('id', who.user.id).single()
  if (!me?.active || !['admin', 'manager'].includes(me.role)) return fail('Seuls la direction et le responsable production peuvent créer un membre.', 403)
  const isAdmin = me.role === 'admin'

  let b: any
  try { b = await req.json() } catch { return fail('Requête invalide.') }
  const email = String(b.email ?? '').trim().toLowerCase()
  const fullName = String(b.full_name ?? '').trim()
  const role = String(b.role ?? 'member')
  const finance = String(b.finance ?? 'none')
  const hours = Number(b.weekly_capacity_hours ?? 40)
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('Adresse e-mail invalide.')
  if (!fullName) return fail('Saisissez le nom complet.')
  if (!ROLES.includes(role as any) || !FIN.includes(finance as any)) return fail('Rôle ou accès invalide.')
  if (!isAdmin && (role !== 'member' || finance !== 'none')) return fail('Un responsable ne peut créer qu’un collaborateur sans accès aux finances.', 403)
  if (!Number.isInteger(hours) || hours < 0 || hours > 80) return fail('Capacité invalide (0 à 80 h).')

  const objectives = Array.isArray(b.objectives) ? b.objectives : []
  for (const o of objectives) {
    if (!String(o.label ?? '').trim()) return fail('Chaque objectif doit avoir un intitulé.')
    if (!DATE.test(o.period_start ?? '') || !DATE.test(o.period_end ?? '') || o.period_end < o.period_start) return fail('Période d’objectif invalide.')
    if (o.target !== null && o.target !== undefined && !Number.isFinite(Number(o.target))) return fail('Cible d’objectif invalide.')
  }
  const hourly = b.hourly_cost_xaf === null || b.hourly_cost_xaf === undefined || b.hourly_cost_xaf === '' ? null : Number(b.hourly_cost_xaf)
  if (hourly !== null && (!Number.isSafeInteger(hourly) || hourly < 0)) return fail('Coût horaire invalide.')
  if (hourly !== null && me.finance !== 'write') return fail('Le coût horaire demande le droit de saisie financière.', 403)

  const password = tempPassword()
  const { data: created, error: cErr } = await admin.auth.admin.createUser({
    email, password, email_confirm: true,
    user_metadata: { full_name: fullName },
    app_metadata: { p360_role: role, p360_finance: finance, p360_capacity_minutes: hours * 60 },
  })
  if (cErr || !created?.user) {
    const msg = /already|exists|registered/i.test(cErr?.message ?? '') ? 'Un compte existe déjà avec cette adresse e-mail.' : (cErr?.message ?? 'Création impossible.')
    return fail(msg, 409)
  }
  const id = created.user.id

  // Le profil est créé par le trigger ; on vérifie et on complète.
  const { data: prof, error: pErr } = await admin.from('profiles').select('id, role, finance').eq('id', id).single()
  if (pErr || !prof) { await admin.auth.admin.deleteUser(id); return fail('Le profil n’a pas pu être créé.', 500) }

  const warnings: string[] = []
  if (objectives.length) {
    const rows = objectives.map((o: any) => ({
      profile_id: id, label: String(o.label).trim(), unit: o.unit ? String(o.unit).trim() : null,
      target: o.target === null || o.target === undefined || o.target === '' ? null : Number(o.target), current: 0,
      period_start: o.period_start, period_end: o.period_end,
    }))
    const { error } = await admin.from('objectives').insert(rows)
    if (error) warnings.push(`Objectifs non enregistrés : ${error.message}`)
  }
  if (hourly !== null) {
    const { error } = await admin.from('profile_costs').upsert({ profile_id: id, hourly_cost_xaf: hourly })
    if (error) warnings.push(`Coût horaire non enregistré : ${error.message}`)
  }

  return json({ id, email, full_name: fullName, temp_password: password, warnings })
})
