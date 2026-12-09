import { describe, it, expect } from 'vitest'
import {
  splitContribution, checkDeliverableAllocation, quadrant, suggestUrgency, ratio, formatRatio, computeStats,
  weeklyPeriod, monthlyPeriod, financeIndicators, topPriorities, formatXAF, globalScore, type TaskLike,
  objectiveProgress, clientKpis, providerStats, workload, workWindow,
} from '../src/lib/metrics'
import { isGabonHoliday } from '../src/lib/holidays'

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

describe('objectifs, clients et prestataires', () => {
  it('avancement d’un objectif', () => {
    expect(objectiveProgress({ target: null, current: 3 })).toBeNull()
    expect(objectiveProgress({ target: 0, current: 3 })).toBeNull()
    expect(objectiveProgress({ target: 20, current: 5 })).toEqual({ pct: 25, bar: 25, reached: false })
    expect(objectiveProgress({ target: 10, current: 12 })).toEqual({ pct: 120, bar: 100, reached: true })
    expect(objectiveProgress({ target: 10, current: null })).toEqual({ pct: 0, bar: 0, reached: false })
  })
  const now = new Date('2026-12-09T10:00:00Z')
  const data = {
    clients: [{ id: 'c1', is_internal: false }, { id: 'c2', is_internal: false }, { id: 'int', is_internal: true }],
    projects: [{ id: 'p1', client_id: 'c1', archived: false }, { id: 'p2', client_id: 'c2', archived: true }, { id: 'pi', client_id: 'int', archived: false }],
    lines: [
      { id: 'l1', project_id: 'p1', status: 'acceptee' as const }, { id: 'l2', project_id: 'p1', status: 'devis' as const },
      { id: 'l3', project_id: 'p2', status: 'annulee' as const }, { id: 'li', project_id: 'pi', status: 'acceptee' as const },
    ],
    deliverables: [{ id: 'd1', service_line_id: 'l1', status: 'livre' as const }, { id: 'd2', service_line_id: 'l1', status: 'en_cours' as const }],
    tasks: [
      { ...T({ id: 'a', due_initial: '2026-12-01T10:00:00Z' }), project_id: 'p1' },
      { ...T({ id: 'b', status: 'livree' }), project_id: 'p1' },
      { ...T({ id: 'c' }), project_id: 'pi' },
    ],
    amounts: { l1: 500000, l2: 200000, l3: 100000, li: 999 },
    invoices: [{ project_id: 'p1', amount_ht: 300000, is_credit_note: false }, { project_id: 'p1', amount_ht: 50000, is_credit_note: true }],
  }
  it('indicateurs clients globaux (hors clients internes)', () => {
    const k = clientKpis(data, now)
    expect(k).toMatchObject({ clients: 2, clientsActifs: 1, projetsActifs: 1, prestations: 3, enDevis: 1, acceptees: 1, annulees: 1,
      livrables: 2, livres: 1, tachesOuvertes: 1, tachesEnRetard: 1, commandeHt: 500000, enDevisHt: 200000, factureHt: 250000, resteAFacturerHt: 250000 })
    expect(k.tauxAcceptation.taux).toBe(0.5)
    expect(k.tauxLivraison.taux).toBe(0.5)
  })
  it('indicateurs d’un client ; montants masqués sans droit finance', () => {
    const k = clientKpis({ ...data, amounts: undefined, invoices: undefined }, now, 'c2')
    expect(k).toMatchObject({ clients: 1, clientsActifs: 0, prestations: 1, annulees: 1, commandeHt: null, factureHt: null, resteAFacturerHt: null })
    expect(k.tauxLivraison.taux).toBeNull()
  })
  it('statistiques d’un prestataire', () => {
    const costs = [
      { provider_id: 'x', amount_ht: 100000, incurred_on: '2026-11-20', project_id: 'p1' },
      { provider_id: 'x', amount_ht: 150000, incurred_on: '2026-12-03', project_id: 'p2' },
      { provider_id: 'y', amount_ht: 999, incurred_on: '2026-12-03', project_id: 'p1' },
      { provider_id: null, amount_ht: 1, incurred_on: '2026-12-03', project_id: 'p1' },
    ]
    const tasks = [{ ...T({ id: 'a' }), provider_id: 'x' }, { ...T({ id: 'b', status: 'livree' }), provider_id: 'x' }, T({ id: 'c' })]
    expect(providerStats('x', costs, tasks, '2026-12-01')).toEqual({
      depenses: 2, totalHt: 250000, periodeHt: 150000, derniere: '2026-12-03', projets: 2, tachesEnCours: 1, tachesTotal: 2 })
  })
})

describe('charge sur 5 jours ouvrés (lundi–vendredi, fériés du Gabon)', () => {
  const W = { startMin: 480, endMin: 1020, tz: 'Africa/Libreville', isHoliday: isGabonHoliday }
  it('mercredi 10 h : du mercredi au mardi suivant, week-end exclu du décompte', () => {
    const now = new Date('2026-12-09T09:00:00Z') // mer. 10:00 à Libreville
    const win = workWindow(now, W)
    expect(win).toMatchObject({ weekdays: 5, workingDays: 5 })
    expect(new Date(win.end).toISOString()).toBe('2026-12-15T23:00:00.000Z') // mer. 16 à 00:00 locale
    const tasks = [
      T({ id: 'a', due_initial: '2026-12-15T16:00:00Z', estimate_minutes: 600 }), // mar. 17:00 : dans la fenêtre
      T({ id: 'b', due_initial: '2026-12-16T08:00:00Z', estimate_minutes: 600 }), // mer. suivant : hors fenêtre
      T({ id: 'c', due_initial: '2026-12-05T08:00:00Z', estimate_minutes: 120 }), // en retard : compté
      T({ id: 'd', due_initial: '2026-12-12T08:00:00Z', estimate_minutes: null }), // samedi, sans estimation
    ]
    const w = workload(tasks, 2400, now, W)
    expect(w).toMatchObject({ minutes: 720, capacityMinutes: 2400, workingDays: 5, sansEstimation: 1 })
    expect(w.taux).toBeCloseTo(0.3)
  })
  it('vendredi après 17 h : la fenêtre commence lundi', () => {
    const win = workWindow(new Date('2026-12-11T17:30:00Z'), W) // ven. 18:30
    expect(new Date(win.end).toISOString()).toBe('2026-12-18T23:00:00.000Z') // sam. 19 à 00:00 locale
  })
  it('un jour férié dans la fenêtre réduit la capacité (Noël)', () => {
    const w = workload([], 2400, new Date('2026-12-21T09:00:00Z'), W) // lun. 21 → ven. 25 (férié)
    expect(w).toMatchObject({ workingDays: 4, capacityMinutes: 1920 })
  })
})
