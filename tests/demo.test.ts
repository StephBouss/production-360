// Vérifie que les données de démonstration passent toutes les règles métier et restent cohérentes.
import { beforeAll, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(__dirname, '..', 'supabase')
let db: PGlite
const sys = async (sql: string) => (await db.query(sql)).rows as any[]

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  `)
  for (const f of readdirSync(join(ROOT, 'migrations')).sort()) {
    if ((f.includes('storage') || f.includes('cron'))) continue
    await db.exec(readFileSync(join(ROOT, 'migrations', f), 'utf8'))
  }
  // équivalent PGlite de demo_users.sql
  const users = [['1', 'Awa Nguema'], ['2', 'Marc Ondo'], ['3', 'Clarisse Mba'], ['4', 'Junior Obiang'], ['5', 'Sylvie Ella']]
  for (const [n, name] of users)
    await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, jsonb_build_object('full_name', $3::text))`,
      [`d0000000-0000-4000-8000-00000000000${n}`, `u${n}@demo.p360.ga`, name])
  await db.exec(readFileSync(join(ROOT, 'seed', 'demo.sql'), 'utf8'))
})

describe('données de démonstration', () => {
  it('la base est marquée « démonstration »', async () => {
    expect((await sys(`select is_demo from agency_settings`))[0].is_demo).toBe(true)
  })
  it('les rôles sont attribués', async () => {
    const r = await sys(`select role, count(*)::int n from profiles group by role order by role`)
    expect(Object.fromEntries(r.map((x) => [x.role, x.n]))).toEqual({ admin: 1, manager: 1, member: 2, finance: 1 })
  })
  it('workflow : livraisons avec validation ou preuve, retour client tracé', async () => {
    const t = await sys(`select count(*)::int n from tasks where status = 'livree'`)
    expect(t[0].n).toBe(2)
    const r = await sys(`select cause from task_returns`)
    expect(r.map((x) => x.cause)).toEqual(['client'])
  })
  it('finances cohérentes : quatre indicateurs distincts, avoir déduit, marge incomplète', async () => {
    const [{ f }] = await sys(`select compute_finance(now() - interval '30 days', now() + interval '1 day') f`)
    expect(f.livre_ht).toBe(1400000)          // 600 000 + 800 000
    expect(f.facture_ht).toBe(1300000)        // 1 400 000 − avoir 100 000
    expect(f.facture_ttc).toBe(1534000)
    expect(f.encaisse_ttc).toBe(826000)
    expect(f.non_attribue_ht).toBe(240000)    // 30 % de 800 000
    expect(f.marge_incomplete).toBe(true)     // coût horaire de Junior absent
  })
  it('génère les rapports de la période sans erreur', async () => {
    const [{ n }] = await sys(`select generate_reports('hebdo', now() - interval '7 days', now()) n`)
    expect(n).toBe(5) // équipe + 4 profils non-finance
  })
})
