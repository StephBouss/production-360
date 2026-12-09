import { describe, it, expect } from 'vitest'
import {
  splitContribution, checkDeliverableAllocation, quadrant, suggestUrgency, ratio, formatRatio, computeStats,
  weeklyPeriod, monthlyPeriod, financeIndicators, topPriorities, formatXAF, globalScore, type TaskLike,
} from '../src/lib/metrics'

const base: TaskLike = {
  id: 't', title: 'x', status: 'a_faire', assignee_id: 'a', due_initial: null, due_revised: null, urgency: null,
  importance: null, points: null, estimate_minutes: null, blocked: false, delay_cause: null, submitted_at: null,
  work_done_at: null, internal_validated_at: null, delivered_at: null,
}
const T = (o: Partial<TaskLike>): TaskLike => ({ ...base, ...o })

describe('valeur financière', () => {
  it('répartit 300 000 FCFA à 60/40 sans créer de valeur', () => {
    const r = splitContribution(300_000, [{ profileId: 'a', shareBp: 6000 }, { profileId: 'b', shareBp: 4000 }])
    expect(r.parts.map((p) => p.amount)).toEqual([180_000, 120_000])
    expect(r.unattributed).toBe(0)
  })
  it('affiche le reliquat comme non attribué', () => {
    const r = splitContribution(100_000, [{ profileId: 'a', shareBp: 7000 }])
    expect(r.unattributed).toBe(30_000)
  })
  it('arrondit à l’inférieur : le total ne dépasse jamais la valeur', () => {
    const r = splitContribution(100_001, [{ profileId: 'a', shareBp: 3333 }, { profileId: 'b', shareBp: 3333 }, { profileId: 'c', shareBp: 3334 }])
    const sum = r.parts.reduce((s, p) => s + p.amount, 0)
    expect(sum + r.unattributed).toBe(100_001)
    expect(sum).toBeLessThanOrEqual(100_001)
  })
  it('refuse une répartition > 100 %', () => {
    expect(() => splitContribution(1000, [{ profileId: 'a', shareBp: 6000 }, { profileId: 'b', shareBp: 5000 }])).toThrow()
  })
  it('refuse les montants non entiers', () => {
    expect(() => splitContribution(10.5, [])).toThrow()
  })
  it('les livrables ne dépassent pas la prestation', () => {
    expect(checkDeliverableAllocation(300_000, [200_000, 100_000]).ok).toBe(true)
    expect(checkDeliverableAllocation(300_000, [200_000, 100_001]).ok).toBe(false)
  })
  it('sépare commandé, livré, facturé (avoirs déduits) et encaissé (remboursements déduits)', () => {
    const p = monthlyPeriod(new Date('2026-12-02T10:00:00Z'))
    const f = financeIndicators({
      lines: [{ status: 'acceptee', accepted_at: '2026-11-05T10:00:00Z', amount_ht: 500_000 },
              { status: 'devis', accepted_at: null, amount_ht: 900_000 }],
      delivered: [{ delivered_at: '2026-11-20T10:00:00Z', value_ht: 300_000 }],
      invoices: [{ issued_on: '2026-11-21', amount_ht: 300_000, tax_amount: 54_000, is_credit_note: false },
                 { issued_on: '2026-11-25', amount_ht: 50_000, tax_amount: 9_000, is_credit_note: true }],
      payments: [{ received_on: '2026-11-28', amount_ttc: 200_000, is_refund: false },
                 { received_on: '2026-11-29', amount_ttc: 20_000, is_refund: true }],
    }, p)
    expect(f).toEqual({ commande_ht: 500_000, livre_ht: 300_000, facture_ht: 250_000, facture_ttc: 295_000, encaisse_ttc: 180_000 })
  })
  it('formate en FCFA', () => expect(formatXAF(300000)).toBe('300 000 FCFA'))
})

describe('Eisenhower', () => {
  const now = new Date('2026-12-09T10:00:00Z')
  it('suggère l’urgence selon le seuil de 48 h', () => {
    expect(suggestUrgency(T({ due_initial: '2026-12-10T10:00:00Z' }), now)).toBe('urgent')
    expect(suggestUrgency(T({ due_initial: '2026-12-12T10:00:00Z' }), now)).toBe('non_urgent')
    expect(suggestUrgency(T({ due_initial: '2026-12-12T10:00:00Z' }), now, 96)).toBe('urgent')
  })
  it('reste « À qualifier » sans importance', () => {
    expect(quadrant(T({ due_initial: '2026-12-10T10:00:00Z' }), now)).toBe('A_QUALIFIER')
    expect(quadrant(T({ importance: 'important' }), now)).toBe('A_QUALIFIER')
  })
  it('classe les quatre quadrants', () => {
    expect(quadrant(T({ urgency: 'urgent', importance: 'important' }), now)).toBe('Q1')
    expect(quadrant(T({ urgency: 'non_urgent', importance: 'important' }), now)).toBe('Q2')
    expect(quadrant(T({ urgency: 'urgent', importance: 'peu_important' }), now)).toBe('Q3')
    expect(quadrant(T({ urgency: 'non_urgent', importance: 'peu_important' }), now)).toBe('Q4')
  })
  it('propose 3 priorités sans tâches bloquées', () => {
    const ts = [
      T({ id: '1', urgency: 'non_urgent', importance: 'peu_important' }),
      T({ id: '2', urgency: 'urgent', importance: 'important', blocked: true }),
      T({ id: '3', urgency: 'urgent', importance: 'important' }),
      T({ id: '4', urgency: 'non_urgent', importance: 'important', due_initial: '2026-12-20T00:00:00Z' }),
      T({ id: '5', urgency: 'non_urgent', importance: 'important', due_initial: '2026-12-15T00:00:00Z' }),
    ]
    expect(topPriorities(ts, now).map((x) => x.t.id)).toEqual(['3', '5', '4'])
  })
})

describe('performance', () => {
  const p = weeklyPeriod(new Date('2026-12-12T09:00:00Z'))
  it('affiche « Non calculable » quand le dénominateur est nul', () => {
    expect(ratio(0, 0).taux).toBeNull()
    expect(formatRatio(ratio(0, 0))).toBe('Non calculable')
    const s = computeStats([], [], p)
    expect(s.delais.taux).toBeNull()
    expect(s.premier_coup.taux).toBeNull()
  })
  it('ne pénalise pas un retard dû au client, mais conserve le brut', () => {
    const tasks = [
      T({ id: 'a', due_initial: '2026-12-08T10:00:00Z', submitted_at: '2026-12-08T09:00:00Z', internal_validated_at: '2026-12-08T12:00:00Z' }),
      T({ id: 'b', due_initial: '2026-12-08T10:00:00Z', submitted_at: '2026-12-09T09:00:00Z', internal_validated_at: '2026-12-09T12:00:00Z', delay_cause: 'client' }),
    ]
    const s = computeStats(tasks, [], p)
    expect(s.delais).toEqual({ num: 1, den: 2, taux: 0.5 })
    expect(s.delais_ajustes).toEqual({ num: 1, den: 1, taux: 1 })
  })
  it('engagement tenu selon l’échéance révisée, délai selon l’initiale', () => {
    const t = T({ id: 'a', due_initial: '2026-12-07T10:00:00Z', due_revised: '2026-12-10T10:00:00Z',
      submitted_at: '2026-12-09T09:00:00Z', internal_validated_at: '2026-12-09T10:00:00Z' })
    const s = computeStats([t], [], p)
    expect(s.delais.taux).toBe(0)
    expect(s.engagements.taux).toBe(1)
  })
  it('validation du premier coup et corrections de production', () => {
    const tasks = [T({ id: 'a', internal_validated_at: '2026-12-08T12:00:00Z' }), T({ id: 'b', internal_validated_at: '2026-12-08T12:00:00Z' })]
    const s = computeStats(tasks, [{ task_id: 'b', cause: 'production', at: '2026-12-07T12:00:00Z' }], p)
    expect(s.premier_coup).toEqual({ num: 1, den: 2, taux: 0.5 })
    expect(s.corrections_production).toBe(1)
  })
  it('score global : null si un critère est non calculable', () => {
    expect(globalScore(computeStats([], [], p), { delais: 40, premier_coup: 30, engagements: 30 })).toBeNull()
  })
})

describe('périodes (Africa/Libreville, UTC+1)', () => {
  it('hebdo : samedi 08 h → samedi précédent 00 h au samedi courant 00 h exclu', () => {
    const p = weeklyPeriod(new Date('2026-12-12T07:00:00Z')) // samedi 08:00 à Libreville
    expect(p.startDate).toBe('2026-12-05')
    expect(p.endDate).toBe('2026-12-12')
    expect(p.start.toISOString()).toBe('2026-12-04T23:00:00.000Z')
    expect(p.end.toISOString()).toBe('2026-12-11T23:00:00.000Z')
  })
  it('hebdo : samedi 07 h 59 → encore la semaine précédente', () => {
    expect(weeklyPeriod(new Date('2026-12-12T06:59:00Z')).endDate).toBe('2026-12-05')
  })
  it('mensuel : le 1er à 08 h → mois civil précédent', () => {
    const p = monthlyPeriod(new Date('2027-01-01T07:00:00Z'))
    expect([p.startDate, p.endDate]).toEqual(['2026-12-01', '2027-01-01'])
    expect(p.start.toISOString()).toBe('2026-11-30T23:00:00.000Z')
  })
})
