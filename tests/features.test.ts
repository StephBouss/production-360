import { describe, expect, it } from 'vitest'
import { classifyFromAnswers, scoreLevel, globalScore, computeStats, weeklyPeriod } from '../src/lib/metrics'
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
