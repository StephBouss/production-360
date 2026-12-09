import { describe, expect, it } from 'vitest'
import { classifyFromAnswers, scoreLevel, globalScore, computeStats, weeklyPeriod, stageTimes, sumStageTimes, fmtChrono } from '../src/lib/metrics'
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
    expect(r.minutes).toEqual({ reception: 60, production: 180, verification: 90, retouche: 60, client: 330, pause: 0 })
    expect(r.total).toBe(720)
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
    expect(fmtChrono(90061)).toBe('1 j 01:01:01')
    const a = stageTimes({ status: 'en_cours', received_at: '2026-12-01T08:00:00Z' }, [], new Date('2026-12-01T09:00:00Z'))
    const b = stageTimes({ status: 'livree', received_at: '2026-12-01T08:00:00Z', delivered_at: '2026-12-01T08:30:00Z' }, [
      { kind: 'statut', at: '2026-12-01T08:30:00Z', data: { avant: 'en_validation', apres: 'livree' } }])
    const g = sumStageTimes([a, b])
    expect(g.seconds.production).toBe(3600)
    expect(g.seconds.verification).toBe(1800)
    expect(g.totalSeconds).toBe(5400)
    expect(g.running).toBe(1)
  })
})
