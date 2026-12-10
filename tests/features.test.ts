import { describe, expect, it } from 'vitest'
import { classifyFromAnswers, scoreLevel, globalScore, computeStats, weeklyPeriod, stageTimes, sumStageTimes, fmtChrono, workingSeconds, isWorkingNow, taskEarnings, projectFamily, projectEarnings, unallocated, deadline, isLate, pausedSeconds, fmtRemaining } from '../src/lib/metrics'
import { easter, gabonHolidays } from '../src/lib/holidays'

describe('classement automatique par questions', () => {
  it('un « oui » côté urgence rend la tâche urgente', () => {
    expect(classifyFromAnswers({ bloque: true }, true).urgency).toBe('urgent')
  })
  it('deux « non » : l’échéance décide, sinon non urgente', () => {
    expect(classifyFromAnswers({ bloque: false, consequence: false }, true).urgency).toBeNull()
    expect(classifyFromAnswers({ bloque: false, consequence: false }, false).urgency).toBe('non_urgent')
  })
  it('importance : 2 « oui » sur 4 suffisent', () => {
    expect(classifyFromAnswers({ client: true, risque: true }, false).importance).toBe('important')
  })
  it('importance : peu importante dès que 2 « oui » ne sont plus possibles', () => {
    expect(classifyFromAnswers({ client: false, engagement: false, risque: false }, false).importance).toBe('peu_important')
    expect(classifyFromAnswers({ client: true, engagement: false }, false).importance).toBeNull()
  })
})

describe('note de performance', () => {
  it('couleur selon la note', () => {
    expect(scoreLevel(85)).toBe('vert'); expect(scoreLevel(80)).toBe('vert')
    expect(scoreLevel(79)).toBe('orange'); expect(scoreLevel(60)).toBe('orange')
    expect(scoreLevel(59)).toBe('rouge'); expect(scoreLevel(null)).toBe('gris')
  })
  it('les critères non calculables sont exclus et les poids renormalisés', () => {
    const p = weeklyPeriod(new Date('2026-12-09T10:00:00Z'))
    const t = { id: '1', title: 'x', status: 'livree', assignee_id: 'a', due_initial: null, due_revised: null, urgency: null, importance: null,
      points: 1, estimate_minutes: null, blocked: false, delay_cause: null, submitted_at: null, work_done_at: null,
      internal_validated_at: new Date(p.start.getTime() + 3600_000).toISOString(), delivered_at: null } as any
    // Sans échéance : délais et engagements non calculables, premier coup = 100 %.
    expect(globalScore(computeStats([t], [], p), { delais: 40, premier_coup: 30, engagements: 30 })).toBe(100)
  })
})

describe('jours fériés du Gabon', () => {
  it('Pâques', () => {
    expect(easter(2026)).toEqual({ m: 4, d: 5 })
    expect(easter(2027)).toEqual({ m: 3, d: 28 })
  })
  it('2026 : fêtes fixes et mobiles', () => {
    const h = Object.fromEntries(gabonHolidays(2026).map((x) => [x.date, x.name]))
    expect(h['2026-08-17']).toBe('Fête de l’indépendance')
    expect(h['2026-04-06']).toBe('Lundi de Pâques')
    expect(h['2026-05-14']).toBe('Ascension')
    expect(h['2026-05-25']).toBe('Lundi de Pentecôte')
    expect(h['2026-12-25']).toBe('Noël')
  })
})

describe('stageTimes', () => {
  const ev = (at: string, avant: string, apres: string) => ({ kind: 'statut', at, data: { avant, apres } })
  const base = '2026-12-01T08:00:00Z'
  it('répartit le temps par étape jusqu’à la clôture', () => {
    const r = stageTimes({ status: 'livree', received_at: base, delivered_at: '2026-12-01T20:00:00Z' }, [
      ev('2026-12-01T09:00:00Z', 'a_faire', 'en_cours'),
      ev('2026-12-01T12:00:00Z', 'en_cours', 'en_validation'),
      ev('2026-12-01T13:00:00Z', 'en_validation', 'a_corriger'),
      ev('2026-12-01T14:00:00Z', 'a_corriger', 'en_validation'),
      ev('2026-12-01T14:30:00Z', 'en_validation', 'en_attente_client'),
      ev('2026-12-01T20:00:00Z', 'en_attente_client', 'livree'),
      { kind: 'bloquee', at: '2026-12-01T10:00:00Z', data: {} },
    ])
    expect(r.minutes).toEqual({ reception: 60, production: 180, verification: 90, retouche: 60, client: 330, fournisseur: 0, pause: 0 })
    expect(r.total).toBe(300) // 720 min moins 90 de vérification et 330 chez le client (temps en pause)
    expect(r.retouches).toBe(1)
    expect(r.closed).toBe(true)
    expect(r.current).toBeNull()
    expect(r.sentToClientAt).toBe('2026-12-01T14:30:00Z')
  })
  it('compte l’étape en cours jusqu’à maintenant', () => {
    const r = stageTimes({ status: 'en_cours', received_at: base }, [ev('2026-12-01T09:00:00Z', 'a_faire', 'en_cours')], new Date('2026-12-01T11:00:00Z'))
    expect(r.minutes.reception).toBe(60)
    expect(r.minutes.production).toBe(120)
    expect(r.total).toBe(180)
    expect(r.current).toBe('production')
  })
  it('sans historique, tout le temps va à l’étape actuelle', () => {
    const r = stageTimes({ status: 'a_faire', received_at: base }, [], new Date('2026-12-01T10:00:00Z'))
    expect(r.minutes.reception).toBe(120)
  })
})

describe('chronomètres', () => {
  it('format et cumul global', () => {
    expect(fmtChrono(3725)).toBe('01:02:05')
    expect(fmtChrono(90061)).toBe('25:01:01')
    const a = stageTimes({ status: 'en_cours', received_at: '2026-12-01T08:00:00Z' }, [], new Date('2026-12-01T09:00:00Z'))
    const b = stageTimes({ status: 'livree', received_at: '2026-12-01T08:00:00Z', delivered_at: '2026-12-01T08:30:00Z' }, [
      { kind: 'statut', at: '2026-12-01T08:30:00Z', data: { avant: 'en_validation', apres: 'livree' } }])
    const g = sumStageTimes([a, b])
    expect(g.seconds.production).toBe(3600)
    expect(g.seconds.verification).toBe(1800)
    expect(g.totalSeconds).toBe(3600) // la vérification interne est en pause
    expect(g.running).toBe(1)
  })
})

describe('heures ouvrées (Libreville, UTC+1)', () => {
  const w = { startMin: 480, endMin: 1020, isHoliday: (k: string) => k === '2026-12-25' }
  const T = (s: string) => Date.parse(s)
  it('ignore la nuit et le week-end', () => {
    // vendredi 16:00 → lundi 09:00 (heure locale) = 1 h + 1 h
    expect(workingSeconds(T('2026-12-04T15:00:00Z'), T('2026-12-07T08:00:00Z'), w)).toBe(7200)
  })
  it('ignore les jours fériés', () => {
    // jeudi 24/12 16:00 → lundi 28/12 09:00 : 1 h (jeudi) + 0 (25 férié) + 1 h (lundi)
    expect(workingSeconds(T('2026-12-24T15:00:00Z'), T('2026-12-28T08:00:00Z'), w)).toBe(7200)
  })
  it('borne au début et à la fin de journée', () => {
    // mardi 06:00 → 20:00 local = 9 h ouvrées
    expect(workingSeconds(T('2026-12-08T05:00:00Z'), T('2026-12-08T19:00:00Z'), w)).toBe(9 * 3600)
    expect(isWorkingNow(new Date('2026-12-08T10:00:00Z'), w)).toBe(true)
    expect(isWorkingNow(new Date('2026-12-08T17:30:00Z'), w)).toBe(false)
    expect(isWorkingNow(new Date('2026-12-05T10:00:00Z'), w)).toBe(false)
  })
  it('stageTimes ne compte que les heures ouvrées', () => {
    const r = stageTimes({ status: 'en_cours', received_at: '2026-12-04T15:00:00Z' },
      [{ kind: 'statut', at: '2026-12-04T15:30:00Z', data: { avant: 'a_faire', apres: 'en_cours' } }],
      new Date('2026-12-07T08:00:00Z'), w)
    expect(r.seconds.reception).toBe(1800)
    expect(r.seconds.production).toBe(1800 + 3600)
    expect(r.totalSeconds).toBe(7200)
  })
})

describe('pause déjeuner', () => {
  const w = { startMin: 480, endMin: 1020, lunchStart: 720, lunchEnd: 780 }
  it('retire la pause du temps compté', () => {
    // mardi 08:00 → 17:00 local = 9 h − 1 h de pause
    expect(workingSeconds(Date.parse('2026-12-08T07:00:00Z'), Date.parse('2026-12-08T16:00:00Z'), w)).toBe(8 * 3600)
    // 11:30 → 13:30 local = 1 h (30 min avant + 30 min après la pause)
    expect(workingSeconds(Date.parse('2026-12-08T10:30:00Z'), Date.parse('2026-12-08T12:30:00Z'), w)).toBe(3600)
    expect(isWorkingNow(new Date('2026-12-08T11:30:00Z'), w)).toBe(false)
  })
})

describe('facturation des tâches et campagnes', () => {
  const inv = [
    { id: 'f1', project_id: 'p1', number: 'F1', amount_ht: 500000, tax_amount: 0, issued_on: '2026-12-01', is_credit_note: false },
    { id: 'a1', project_id: 'p1', number: 'A1', amount_ht: 50000, tax_amount: 0, issued_on: '2026-12-02', is_credit_note: true },
  ]
  const quo = [
    { id: 'd1', project_id: 'p2', number: 'D1', amount_ht: 900000, tax_amount: 0, issued_on: '2026-12-01', status: 'accepte' as const, valid_until: null },
    { id: 'd2', project_id: 'p1', number: 'D2', amount_ht: 100000, tax_amount: 0, issued_on: '2026-12-01', status: 'refuse' as const, valid_until: null },
  ]
  const links = [
    { id: 'l1', task_id: 't1', invoice_id: 'f1', quote_id: null, amount_ht: 300000 },
    { id: 'l2', task_id: 't1', invoice_id: 'a1', quote_id: null, amount_ht: 50000 },
    { id: 'l3', task_id: 't1', invoice_id: null, quote_id: 'd1', amount_ht: 400000 },
    { id: 'l4', task_id: 't2', invoice_id: null, quote_id: 'd2', amount_ht: 100000 },
  ]
  it('une tâche : facturé net des avoirs, devis refusés exclus', () => {
    const e = taskEarnings(links, inv, quo)
    expect(e.t1).toEqual({ invoiced: 250000, quoted: 400000 })
    expect(e.t2).toEqual({ invoiced: 0, quoted: 0 })
  })
  it('une campagne additionne ses projets', () => {
    const projects = [{ id: 'c' }, { id: 'p1', parent_id: 'c' }, { id: 'p2', parent_id: 'c' }, { id: 'p3' }]
    const fam = projectFamily(projects, 'c')
    expect(fam).toEqual(['c', 'p1', 'p2'])
    expect(projectEarnings(fam, inv, quo)).toEqual({ invoiced: 450000, quoted: 900000, accepted: 900000 })
  })
  it('reste à attribuer sur un document', () => {
    expect(unallocated(inv[0], links, 'invoice')).toBe(200000)
    expect(unallocated(quo[0], links, 'quote')).toBe(500000)
  })
})

describe('pause pendant l’attente de retour', () => {
  const base = { id: 'x', title: 'T', assignee_id: null, due_revised: null, urgency: null, importance: null, points: null, estimate_minutes: null,
    blocked: false, delay_cause: null, submitted_at: null, work_done_at: null, internal_validated_at: null, delivered_at: null }
  const now = new Date('2026-12-10T12:00:00Z')
  it('une tâche en vérification ou chez le client n’est jamais en retard', () => {
    const t = { ...base, status: 'en_validation' as const, due_initial: '2026-12-09T12:00:00Z', paused_since: '2026-12-08T12:00:00Z' }
    expect(isLate(t, now)).toBe(false)
    expect(isLate({ ...t, status: 'en_attente_client' }, now)).toBe(false)
  })
  it('au retour, l’échéance est repoussée du temps de pause', () => {
    const t = { ...base, status: 'a_corriger' as const, due_initial: '2026-12-09T12:00:00Z', paused_seconds: 2 * 86400 }
    expect(deadline(t, now)!.toISOString()).toBe('2026-12-11T12:00:00.000Z')
    expect(isLate(t, now)).toBe(false)
    expect(isLate({ ...t, paused_seconds: 3600 }, now)).toBe(true)
  })
  it('la pause en cours s’ajoute aux pauses terminées', () => {
    expect(pausedSeconds({ paused_seconds: 60, paused_since: '2026-12-10T11:00:00Z' }, now)).toBe(3660)
    expect(fmtRemaining(26 * 3600_000)).toBe('1 j 2 h')
    expect(fmtRemaining(5 * 3600_000 + 20 * 60_000)).toBe('5 h 20')
    expect(fmtRemaining(12 * 60_000)).toBe('12 min')
  })
})
