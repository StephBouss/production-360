// Tests des migrations, règles d'accès (RLS) et rapports dans un PostgreSQL embarqué (PGlite).
// Le schéma « auth » de Supabase est simulé : auth.uid() lit le claim courant.
import { describe, it, expect, beforeAll } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const MIG = join(__dirname, '..', 'supabase', 'migrations')
let db: PGlite
const ADMIN = '00000000-0000-0000-0000-00000000000a'
const MANAGER = '00000000-0000-0000-0000-00000000000b'
const ALICE = '00000000-0000-0000-0000-00000000000c'
const BOB = '00000000-0000-0000-0000-00000000000d'

async function as<T = any>(uid: string, sql: string, params: any[] = []): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid])
    await tx.exec('set local role authenticated')
    const r = await tx.query(sql, params)
    return r.rows as T[]
  })
}
const sys = async (sql: string, params: any[] = []) => (await db.query(sql, params)).rows as any[]

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
    grant usage on schema public to authenticated;
    alter default privileges in schema public grant all on tables to authenticated;
    alter default privileges in schema public grant all on sequences to authenticated;
  `)
  for (const f of readdirSync(MIG).sort()) {
    if (f.includes('storage') || f.includes('cron')) continue // spécifique Supabase (storage, pg_cron, pg_net)
    await db.exec(readFileSync(join(MIG, f), 'utf8'))
  }
  // Comptes : le premier inscrit devient admin
  for (const [id, name] of [[ADMIN, 'Admin'], [MANAGER, 'Resp'], [ALICE, 'Alice'], [BOB, 'Bob']]) {
    await sys(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, jsonb_build_object('full_name', $3::text))`,
      [id, `${name.toLowerCase()}@test.ga`, name])
  }
  await as(ADMIN, `update profiles set role = 'manager', finance = 'read' where id = $1`, [MANAGER])
})

describe('comptes et rôles', () => {
  it('le premier compte est administrateur avec droits financiers', async () => {
    const r = await sys(`select role, finance from profiles where id = $1`, [ADMIN])
    expect(r[0]).toEqual({ role: 'admin', finance: 'write' })
  })
  it('un collaborateur ne peut pas s’attribuer un rôle', async () => {
    await expect(as(ALICE, `update profiles set role = 'admin' where id = $1`, [ALICE])).rejects.toThrow(/administrateur/)
  })
})

describe('finances', () => {
  let line: string, deliv: string
  beforeAll(async () => {
    const [c] = await as(ADMIN, `insert into clients (name) values ('Client A') returning id`)
    const [p] = await as(ADMIN, `insert into projects (client_id, name) values ($1, 'Projet A') returning id`, [c.id])
    const [st] = await sys(`insert into service_types (name) values ('Vidéo') returning id`)
    const [l] = await as(ADMIN, `insert into service_lines (project_id, service_type_id, label, status) values ($1, $2, 'Clip', 'acceptee') returning id`, [p.id, st.id])
    line = l.id
    await as(ADMIN, `insert into service_line_amounts (service_line_id, amount_ht) values ($1, 300000)`, [line])
    const [d] = await as(ADMIN, `insert into deliverables (service_line_id, title) values ($1, 'Clip 30s') returning id`, [line])
    deliv = d.id
    await as(ADMIN, `insert into deliverable_values values ($1, 300000)`, [deliv])
  })
  it('un collaborateur ne voit aucun montant', async () => {
    expect(await as(ALICE, `select * from service_line_amounts`)).toHaveLength(0)
    expect(await as(ALICE, `select * from deliverable_values`)).toHaveLength(0)
  })
  it('consultation sans modification pour un profil « read »', async () => {
    expect(await as(MANAGER, `select * from service_line_amounts`)).toHaveLength(1)
    const r = await as(MANAGER, `update service_line_amounts set amount_ht = 1 returning *`)
    expect(r).toHaveLength(0) // aucune ligne modifiable
  })
  it('les livrables ne dépassent pas la prestation', async () => {
    const [d2] = await as(ADMIN, `insert into deliverables (service_line_id, title) values ($1, 'Bonus') returning id`, [line])
    await expect(as(ADMIN, `insert into deliverable_values values ($1, 1)`, [d2.id])).rejects.toThrow(/dépasse/)
  })
  it('répartition 60/40 = 180 000 + 120 000, jamais > 100 %', async () => {
    await as(MANAGER, `insert into contribution_splits (deliverable_id, profile_id, share_bp) values ($1, $2, 6000), ($1, $3, 4000)`, [deliv, ALICE, BOB])
    await expect(as(MANAGER, `insert into contribution_splits (deliverable_id, profile_id, share_bp) values ($1, $2, 1)`, [deliv, MANAGER])).rejects.toThrow(/100/)
    const r = await sys(`select sum(300000 * share_bp / 10000)::int as total from contribution_splits where deliverable_id = $1`, [deliv])
    expect(r[0].total).toBe(300000)
    expect((await sys(`select count(*)::int n from contribution_split_history`))[0].n).toBe(2)
  })
  it('un collaborateur ne voit que sa propre part', async () => {
    const r = await as(ALICE, `select profile_id from contribution_splits`)
    expect(r.map((x) => x.profile_id)).toEqual([ALICE])
  })
  it('livraison d’un livrable : preuve ou validation obligatoire', async () => {
    await expect(as(MANAGER, `update deliverables set status = 'livre' where id = $1`, [deliv])).rejects.toThrow(/preuve/)
    await as(MANAGER, `update deliverables set status = 'livre', delivery_proof = 'BL signé' where id = $1`, [deliv])
    const mine = await as(ALICE, `select contribution_xaf::int c from my_contribution(now() - interval '1 day', now() + interval '1 day')`)
    expect(mine[0].c).toBe(180000)
  })
})

describe('tâches', () => {
  let task: string
  beforeAll(async () => {
    const [t] = await as(MANAGER, `insert into tasks (title, assignee_id, due_initial, points, estimate_minutes) values ('Affiche', $1, now() + interval '1 day', 3, 120) returning id`, [ALICE])
    task = t.id
    await as(MANAGER, `insert into tasks (title, assignee_id) values ('Tâche de Bob', $1)`, [BOB])
  })
  it('un collaborateur ne voit que ses tâches', async () => {
    const r = await as(ALICE, `select title from tasks`)
    expect(r.map((x) => x.title)).toEqual(['Affiche'])
  })
  it('l’échéance initiale est conservée ; la révision exige un motif', async () => {
    await expect(as(ALICE, `update tasks set due_initial = now() where id = $1`, [task])).rejects.toThrow(/initiale/)
    await expect(as(ALICE, `update tasks set due_revised = now() + interval '3 days' where id = $1`, [task])).rejects.toThrow(/motif/)
    await as(ALICE, `update tasks set due_revised = now() + interval '3 days', due_change_reason = 'Brief modifié' where id = $1`, [task])
    const ev = await sys(`select kind from task_events where task_id = $1 order by id`, [task])
    expect(ev.map((e) => e.kind)).toContain('echeance_revisee')
  })
  it('l’exécutant ne peut ni valider ni livrer', async () => {
    await as(ALICE, `update tasks set status = 'en_validation' where id = $1`, [task])
    await expect(as(ALICE, `update tasks set internal_validated_at = now() where id = $1`, [task])).rejects.toThrow(/responsable/)
    await expect(as(ALICE, `update tasks set status = 'livree', delivery_proof = 'x' where id = $1`, [task])).rejects.toThrow(/responsable/)
  })
  it('pas de livraison sans preuve ni validation', async () => {
    await expect(as(MANAGER, `update tasks set status = 'livree' where id = $1`, [task])).rejects.toThrow(/preuve/)
  })
  it('retour en correction : cause obligatoire et tracée', async () => {
    await expect(as(MANAGER, `update tasks set status = 'a_corriger' where id = $1`, [task])).rejects.toThrow(/cause/)
    await as(MANAGER, `update tasks set status = 'a_corriger', return_cause = 'client' where id = $1`, [task])
    await as(ALICE, `update tasks set status = 'en_validation' where id = $1`, [task])
    await as(MANAGER, `update tasks set internal_validated_at = now(), status = 'livree' where id = $1`, [task])
    const r = await sys(`select status, submitted_at is not null s, delivered_by from tasks where id = $1`, [task])
    expect(r[0]).toMatchObject({ status: 'livree', s: true, delivered_by: MANAGER })
  })
  it('un collaborateur ne voit pas les évaluations des autres', async () => {
    await as(MANAGER, `insert into evaluations (profile_id, period_start, period_end, strengths) values ($1, '2026-11-01', '2026-11-30', 'Rigueur')`, [BOB])
    expect(await as(ALICE, `select * from evaluations`)).toHaveLength(0)
    expect(await as(BOB, `select * from evaluations`)).toHaveLength(1)
  })
})

describe('rapports', () => {
  it('période hebdo : samedi précédent 00 h → samedi 00 h exclu (Libreville)', async () => {
    const [w] = await sys(`select period_start, period_end from weekly_period('2026-12-12 07:30+00')`)
    expect(new Date(w.period_start).toISOString()).toBe('2026-12-04T23:00:00.000Z')
    expect(new Date(w.period_end).toISOString()).toBe('2026-12-11T23:00:00.000Z')
    const [w2] = await sys(`select period_end from weekly_period('2026-12-12 06:30+00')`)
    expect(new Date(w2.period_end).toISOString()).toBe('2026-12-04T23:00:00.000Z')
  })
  it('période mensuelle : mois civil précédent', async () => {
    const [m] = await sys(`select period_start, period_end from monthly_period('2027-01-01 07:30+00')`)
    expect(new Date(m.period_start).toISOString()).toBe('2026-11-30T23:00:00.000Z')
    expect(new Date(m.period_end).toISOString()).toBe('2026-12-31T23:00:00.000Z')
  })
  it('relances sans doublon et journal d’exécution', async () => {
    await sys(`select run_scheduled_reports('2026-12-12 07:30+00')`)
    await sys(`select run_scheduled_reports('2026-12-12 08:30+00')`)
    await sys(`select run_scheduled_reports('2026-12-12 09:30+00')`)
    const n = await sys(`select count(*)::int n from reports where kind = 'hebdo' and scope = 'equipe'`)
    expect(n[0].n).toBe(1)
    const runs = await sys(`select status from job_runs where job = 'rapport_hebdo' order by id`)
    expect(runs.map((r) => r.status)).toEqual(['succes', 'ignore', 'ignore'])
  })
  it('période sans données : indicateurs « non calculables » (null), pas zéro', async () => {
    await sys(`select run_scheduled_reports('2026-06-13 07:30+00')`) // samedi 13 juin 2026 : semaine sans activité
    const [r] = await sys(`select data from reports where kind = 'hebdo' and scope = 'equipe' and period_start = '2026-06-05 23:00+00'`)
    expect(r.data.indicateurs.terminees).toBe(0)
    expect(r.data.indicateurs.delais.taux).toBeNull()
    expect(r.data.indicateurs.premier_coup.taux).toBeNull()
    // la semaine en cours, elle, contient la tâche livrée pendant les tests
    const [cur] = await sys(`select data from reports where kind = 'hebdo' and scope = 'equipe' and period_start = '2026-12-04 23:00+00'`)
    expect(cur.data.indicateurs.terminees).toBe(1)
    expect(cur.data.indicateurs.premier_coup).toEqual({ num: 0, den: 1, taux: 0 })
  })
  it('une correction crée une révision identifiable, l’instantané initial est conservé', async () => {
    const [r] = await sys(`select period_start from reports where kind = 'hebdo' and scope = 'equipe' and period_start = '2026-12-04 23:00+00'`)
    await expect(as(ALICE, `select regenerate_report('hebdo', $1, 'test')`, [r.period_start])).rejects.toThrow(/responsable/)
    await as(MANAGER, `select regenerate_report('hebdo', $1, 'Correction des temps')`, [r.period_start])
    const revs = await sys(`select revision, revision_note from reports where kind = 'hebdo' and scope = 'equipe' and period_start = $1 order by revision`, [r.period_start])
    expect(revs).toEqual([{ revision: 1, revision_note: null }, { revision: 2, revision_note: 'Correction des temps' }])
  })
  it('les montants du rapport ne sont visibles que des profils finance', async () => {
    expect(await as(ALICE, `select * from report_finance`)).toHaveLength(0)
    expect((await as(MANAGER, `select * from report_finance`)).length).toBeGreaterThan(0)
  })
  it('un collaborateur ne voit que son rapport personnel', async () => {
    const r = await as(ALICE, `select scope, profile_id from reports`)
    expect(r.length).toBeGreaterThan(0)
    expect(r.every((x) => x.scope === 'personnel' && x.profile_id === ALICE)).toBe(true)
  })
  it('un collaborateur ne peut pas déclencher le planificateur', async () => {
    await expect(as(ALICE, `select run_scheduled_reports()`)).rejects.toThrow(/permission/)
  })
  it('les fonctions de calcul internes ne sont pas appelables directement', async () => {
    await expect(as(ALICE, `select compute_finance(now() - interval '1 day', now())`)).rejects.toThrow(/permission/)
    await expect(as(ALICE, `select compute_stats(now() - interval '1 day', now(), null)`)).rejects.toThrow(/permission/)
    await expect(as(ALICE, `select build_report('hebdo', now() - interval '7 day', now(), null)`)).rejects.toThrow(/permission/)
  })
  it('synthèse financière réservée aux profils finance', async () => {
    await expect(as(ALICE, `select finance_summary(now() - interval '1 day', now() + interval '1 day')`)).rejects.toThrow(/finances non autorisé/)
    const [r] = await as(MANAGER, `select finance_summary(now() - interval '1 day', now() + interval '1 day') f`)
    expect(r.f.livre_ht).toBe(300000)
  })
  it('catalogue initial : 10 types dont « Travaux internes »', async () => {
    const r = await sys(`select name, is_internal from service_types where name = 'Travaux internes'`)
    expect(r[0]?.is_internal).toBe(true)
  })
  it('finance du mois : livré compté une fois, facturé et encaissé séparés', async () => {
    const [f] = await sys(`select compute_finance(now() - interval '1 day', now() + interval '1 day') f`)
    expect(f.f.livre_ht).toBe(300000)
    expect(f.f.non_attribue_ht).toBe(0)
    expect(f.f.facture_ht).toBe(0)
    expect(f.f.encaisse_ttc).toBe(0)
    expect(f.f.marge_incomplete).toBe(true) // coûts non confirmés
  })
})

describe('campagnes et facturation des tâches', () => {
  let client: string, campaign: string, project: string, task: string, invoice: string, quote: string
  beforeAll(async () => {
    ;[{ id: client }] = await as(ADMIN, `insert into clients (name) values ('Client C') returning id`)
    ;[{ id: campaign }] = await as(MANAGER, `insert into projects (client_id, name, kind) values ($1, 'Campagne Noël', 'campagne') returning id`, [client])
    ;[{ id: project }] = await as(MANAGER, `insert into projects (client_id, name, parent_id) values ($1, 'Affichage', $2) returning id`, [client, campaign])
    ;[{ id: task }] = await as(MANAGER, `insert into tasks (title, project_id, assignee_id) values ('Affiche 4x3', $1, $2) returning id`, [project, ALICE])
    ;[{ id: invoice }] = await as(ADMIN, `insert into invoices (project_id, number, amount_ht, issued_on) values ($1, 'F-C-1', 500000, current_date) returning id`, [project])
    ;[{ id: quote }] = await as(ADMIN, `insert into quotes (project_id, number, amount_ht, issued_on) values ($1, 'D-C-1', 800000, current_date) returning id`, [project])
  })
  it('un projet ne se rattache qu’à une campagne du même client', async () => {
    await expect(as(MANAGER, `insert into projects (client_id, name, parent_id) values ($1, 'X', $2)`, [client, project])).rejects.toThrow(/campagne/)
    const [{ id: other }] = await as(ADMIN, `insert into clients (name) values ('Autre') returning id`)
    await expect(as(MANAGER, `insert into projects (client_id, name, parent_id) values ($1, 'Y', $2)`, [other, campaign])).rejects.toThrow(/même client/)
    await expect(as(MANAGER, `update projects set kind = 'projet' where id = $1`, [campaign])).rejects.toThrow(/contient des projets/)
  })
  it('les parts des tâches ne dépassent pas le document', async () => {
    await as(ADMIN, `insert into task_billing (task_id, invoice_id, amount_ht) values ($1, $2, 300000)`, [task, invoice])
    await as(ADMIN, `insert into task_billing (task_id, quote_id, amount_ht) values ($1, $2, 800000)`, [task, quote])
    const [{ id: t2 }] = await as(MANAGER, `insert into tasks (title, project_id) values ('Affiche abribus', $1) returning id`, [project])
    await expect(as(ADMIN, `insert into task_billing (task_id, invoice_id, amount_ht) values ($1, $2, 200001)`, [t2, invoice])).rejects.toThrow(/dépasse/)
    await as(ADMIN, `insert into task_billing (task_id, invoice_id, amount_ht) values ($1, $2, 200000)`, [t2, invoice])
    await expect(as(ADMIN, `update invoices set amount_ht = 400000 where id = $1`, [invoice])).rejects.toThrow(/inférieur/)
    await expect(as(ADMIN, `insert into task_billing (task_id, invoice_id, quote_id, amount_ht) values ($1, $2, $3, 1)`, [t2, invoice, quote])).rejects.toThrow()
  })
  it('le PDF est rangé sous le dossier du document', async () => {
    await as(ADMIN, `update invoices set file_path = 'invoices/' || id || '/1.pdf' where id = $1`, [invoice])
    await expect(as(ADMIN, `update invoices set file_path = 'quotes/' || id || '/1.pdf' where id = $1`, [invoice])).rejects.toThrow(/invoices_file_path/)
    await expect(as(ADMIN, `update quotes set file_path = 'quotes/autre/1.pdf' where id = $1`, [quote])).rejects.toThrow(/quotes_file_path/)
  })
  it('montants : lecture seule pour « read », invisibles pour un collaborateur', async () => {
    expect(await as(MANAGER, `select * from task_billing`)).toHaveLength(3)
    expect(await as(MANAGER, `update quotes set status = 'accepte' returning *`)).toHaveLength(0)
    expect(await as(ALICE, `select * from task_billing`)).toHaveLength(0)
    expect(await as(ALICE, `select * from quotes`)).toHaveLength(0)
  })
  it('supprimer la facture retire ses rattachements', async () => {
    await as(ADMIN, `delete from invoices where id = $1`, [invoice])
    expect(await sys(`select * from task_billing where invoice_id = $1`, [invoice])).toHaveLength(0)
  })
})

describe('membres et prestataires', () => {
  const NEW = '00000000-0000-0000-0000-0000000000e1', BAD = '00000000-0000-0000-0000-0000000000e2'
  let provider: string, task: string, project: string
  beforeAll(async () => {
    ;[{ id: provider }] = await as(MANAGER, `insert into providers (name, specialty, rate_ht, rate_unit, rating) values ('Studio Okoumé', 'Photo', 150000, 'jour', 4) returning id`)
    const [{ id: c }] = await as(ADMIN, `insert into clients (name) values ('Client P') returning id`)
    ;[{ id: project }] = await as(ADMIN, `insert into projects (client_id, name) values ($1, 'Shooting') returning id`, [c])
    ;[{ id: task }] = await as(MANAGER, `insert into tasks (title, project_id, assignee_id) values ('Photos produits', $1, $2) returning id`, [project, ALICE])
  })
  it('création serveur : rôle, finances et capacité lus dans app_metadata', async () => {
    await sys(`insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values ($1, 'nouveau@test.ga', '{"full_name":"Nouveau"}',
      '{"p360_role":"manager","p360_finance":"read","p360_capacity_minutes":1800}')`, [NEW])
    expect((await sys(`select full_name, role, finance, weekly_capacity_minutes from profiles where id = $1`, [NEW]))[0])
      .toEqual({ full_name: 'Nouveau', role: 'manager', finance: 'read', weekly_capacity_minutes: 1800 })
  })
  it('une inscription ne peut pas s’attribuer de droits via user_metadata', async () => {
    await sys(`insert into auth.users (id, email, raw_user_meta_data) values ($1, 'malin@test.ga', '{"full_name":"Malin","p360_role":"admin","p360_finance":"write"}')`, [BAD])
    expect((await sys(`select role, finance, weekly_capacity_minutes from profiles where id = $1`, [BAD]))[0])
      .toEqual({ role: 'member', finance: 'none', weekly_capacity_minutes: 2400 })
  })
  it('app_metadata écrit après l’insertion (comme Supabase Auth) : le profil est synchronisé', async () => {
    const LATE = '00000000-0000-0000-0000-0000000000e3'
    await sys(`insert into auth.users (id, email, raw_user_meta_data) values ($1, 'tardif@test.ga', '{"full_name":"Tardif"}')`, [LATE])
    await sys(`update auth.users set raw_app_meta_data = raw_app_meta_data || '{"provider":"email"}' where id = $1`, [LATE])
    expect((await sys(`select role, weekly_capacity_minutes from profiles where id = $1`, [LATE]))[0])
      .toEqual({ role: 'member', weekly_capacity_minutes: 2400 })
    await sys(`update auth.users set raw_app_meta_data = raw_app_meta_data || '{"p360_role":"manager","p360_finance":"read","p360_capacity_minutes":1500}' where id = $1`, [LATE])
    expect((await sys(`select role, finance, weekly_capacity_minutes from profiles where id = $1`, [LATE]))[0])
      .toEqual({ role: 'manager', finance: 'read', weekly_capacity_minutes: 1500 })
    // le garde-fou reste actif hors synchronisation
    await as(MANAGER, `update profiles set role = 'admin' where id = $1`, [LATE]).catch(() => null)
    await expect(sys(`update profiles set role = 'admin' where id = $1`, [LATE])).rejects.toThrow(/administrateur/)
    expect((await sys(`select role from profiles where id = $1`, [LATE]))[0].role).toBe('manager')
  })
  it('objectif avec unité', async () => {
    const [o] = await as(MANAGER, `insert into objectives (profile_id, label, unit, target, current, period_start, period_end)
      values ($1, 'Visuels livrés', 'livrables', 20, 5, current_date, current_date + 30) returning unit`, [NEW])
    expect(o.unit).toBe('livrables')
    expect(await as(ALICE, `select * from objectives where profile_id = $1`, [NEW])).toHaveLength(0)
  })
  it('prestataires : visibles des responsables, pas des collaborateurs', async () => {
    expect(await as(MANAGER, `select * from providers`)).toHaveLength(1)
    expect(await as(ALICE, `select * from providers`)).toHaveLength(0)
    await expect(as(ALICE, `insert into providers (name) values ('X')`)).rejects.toThrow()
    await expect(as(MANAGER, `insert into providers (name, rating) values ('Y', 6)`)).rejects.toThrow()
  })
  it('seul un responsable confie une tâche à un prestataire (et c’est historisé)', async () => {
    await expect(as(ALICE, `update tasks set provider_id = $1 where id = $2`, [provider, task])).rejects.toThrow(/prestataire/)
    await as(MANAGER, `update tasks set provider_id = $1 where id = $2`, [provider, task])
    expect(await sys(`select * from task_events where task_id = $1 and kind = 'prestataire'`, [task])).toHaveLength(1)
    await expect(as(ALICE, `update tasks set provider_id = null where id = $1`, [task])).rejects.toThrow(/prestataire/)
    await as(ALICE, `update tasks set title = 'Photos produits (v2)' where id = $1`, [task]) // le reste de la fiche reste modifiable
  })
  it('dépense rattachée au prestataire ; supprimer le prestataire détache sans effacer', async () => {
    const [{ id: dc }] = await as(ADMIN, `insert into direct_costs (project_id, label, amount_ht, incurred_on, provider_id) values ($1, 'Shooting 1 j', 150000, current_date, $2) returning id`, [project, provider])
    await as(ADMIN, `delete from providers where id = $1`, [provider])
    expect((await sys(`select provider_id from direct_costs where id = $1`, [dc]))[0].provider_id).toBeNull()
    expect((await sys(`select provider_id from tasks where id = $1`, [task]))[0].provider_id).toBeNull()
  })
})

describe('client de la tâche', () => {
  it('une tâche se crée avec un client seul, sans projet', async () => {
    const [c] = await as(ADMIN, `insert into clients (name) values ('Client T') returning id`)
    const [t] = await as(MANAGER, `insert into tasks (title, client_id, brief, assignee_id) values ('Bannière web', $1, 'Format 728x90', $2) returning client_id, project_id`, [c.id, ALICE])
    expect(t).toEqual({ client_id: c.id, project_id: null })
  })
  it('rattachée à un projet, la tâche prend le client du projet', async () => {
    const [a] = await as(ADMIN, `insert into clients (name) values ('Client U') returning id`)
    const [b] = await as(ADMIN, `insert into clients (name) values ('Client V') returning id`)
    const [p] = await as(MANAGER, `insert into projects (client_id, name) values ($1, 'Projet V') returning id`, [b.id])
    const [t] = await as(MANAGER, `insert into tasks (title, client_id) values ('Flyer', $1) returning id`, [a.id])
    await as(MANAGER, `update tasks set project_id = $1 where id = $2`, [p.id, t.id])
    expect((await sys(`select client_id from tasks where id = $1`, [t.id]))[0].client_id).toBe(b.id)
    const row = (await sys(`select task_row(t) as r from tasks t where id = $1`, [t.id]))[0].r
    expect(row.client).toBe('Client V')
  })
})

describe('pause pendant la validation et relances', () => {
  let id: string
  it('le temps se met en pause en vérification et reprend au retour', async () => {
    const [t] = await as(MANAGER, `insert into tasks (title, status, assignee_id) values ('Affiche pause', 'en_cours', $1) returning id, paused_since`, [ALICE])
    id = t.id
    expect(t.paused_since).toBeNull()
    await as(MANAGER, `update tasks set status = 'en_validation' where id = $1`, [id])
    const [p] = await sys(`select paused_since, paused_seconds from tasks where id = $1`, [id])
    expect(p.paused_since).not.toBeNull()
    // on simule 1 h de pause
    await sys(`alter table tasks disable trigger tasks_pause`)
    await sys(`update tasks set paused_since = now() - interval '1 hour' where id = $1`, [id])
    await sys(`alter table tasks enable trigger tasks_pause`)
    await as(MANAGER, `update tasks set status = 'a_corriger', return_cause = 'production' where id = $1`, [id])
    const [r] = await sys(`select paused_since, paused_seconds from tasks where id = $1`, [id])
    expect(r.paused_since).toBeNull()
    expect(Number(r.paused_seconds)).toBeGreaterThanOrEqual(3600)
    expect(Number(r.paused_seconds)).toBeLessThan(3700)
  })
  it('les compteurs de pause ne se modifient pas à la main', async () => {
    await as(MANAGER, `update tasks set paused_seconds = 0, paused_since = now() where id = $1`, [id])
    const [r] = await sys(`select paused_since, paused_seconds from tasks where id = $1`, [id])
    expect(r.paused_since).toBeNull()
    expect(Number(r.paused_seconds)).toBeGreaterThanOrEqual(3600)
  })
  it('la date de retour n’existe que pendant l’attente', async () => {
    await as(MANAGER, `update tasks set return_expected_on = '2026-12-15' where id = $1`, [id])
    expect((await sys(`select return_expected_on from tasks where id = $1`, [id]))[0].return_expected_on).toBeNull()
    await as(ALICE, `update tasks set status = 'en_validation' where id = $1`, [id])
    await as(MANAGER, `update tasks set status = 'en_attente_client', internal_validated_at = now() where id = $1`, [id])
    await as(MANAGER, `update tasks set return_expected_on = '2026-12-15' where id = $1`, [id])
    const [r] = await sys(`select return_expected_on, return_set_by from tasks where id = $1`, [id])
    expect(r.return_set_by).toBe(MANAGER)
  })
  it('relance le jour du retour puis tous les 2 jours, sans doublon, à partir de 8 h', async () => {
    const run = async (at: string) => (await sys(`select run_return_reminders($1) n`, [at]))[0].n
    expect(await run('2026-12-15 06:30+00')).toBe(0) // 7 h 30 à Libreville
    expect(await run('2026-12-15 08:00+00')).toBe(1)
    expect(await run('2026-12-15 15:00+00')).toBe(0)
    expect(await run('2026-12-16 08:00+00')).toBe(0)
    expect(await run('2026-12-17 08:00+00')).toBe(1)
    expect(await run('2026-12-19 08:00+00')).toBe(1)
    const n = await sys(`select profile_id, body from notifications where task_id = $1 order by due_on`, [id])
    expect(n).toHaveLength(3)
    expect(n.every((x) => x.profile_id === MANAGER)).toBe(true)
    expect(n[0].body).toMatch(/aujourd'hui/)
    expect(n[2].body).toMatch(/4 jours de retard/)
  })
  it('chacun ne voit et ne marque que ses relances', async () => {
    expect(await as(ALICE, `select * from notifications`)).toHaveLength(0)
    const mine = await as(MANAGER, `select id from notifications`)
    expect(mine.length).toBe(3)
    await as(MANAGER, `update notifications set read_at = now() where id = $1`, [mine[0].id])
    await expect(as(MANAGER, `update notifications set title = 'x' where id = $1`, [mine[0].id])).rejects.toThrow(/permission/)
    await expect(as(MANAGER, `insert into notifications (profile_id, title) values ($1, 'x')`, [MANAGER])).rejects.toThrow(/permission/)
  })
  it('le retour du client arrête les relances', async () => {
    await as(MANAGER, `update tasks set status = 'a_corriger', return_cause = 'client' where id = $1`, [id])
    expect((await sys(`select return_expected_on from tasks where id = $1`, [id]))[0].return_expected_on).toBeNull()
    expect(await sys(`select run_return_reminders('2026-12-21 08:00+00') n`)).toEqual([{ n: 0 }])
  })
  it('abonnements : chacun gère les siens', async () => {
    await as(ALICE, `insert into push_subscriptions (endpoint, p256dh, auth) values ('https://push.example/a', 'k', 's')`)
    expect(await as(BOB, `select * from push_subscriptions`)).toHaveLength(0)
    await expect(as(BOB, `insert into push_subscriptions (profile_id, endpoint, p256dh, auth) values ($1, 'https://push.example/b', 'k', 's')`, [ALICE])).rejects.toThrow(/row-level security/)
  })
})
