// Calculs métier purs (sans accès réseau) — mêmes définitions que supabase/migrations/*_reports.sql
// Montants : entiers FCFA. Parts : points de base (10000 = 100 %).

export type TaskStatus =
  | 'a_planifier' | 'a_faire' | 'en_cours' | 'en_validation' | 'en_attente_client' | 'chez_fournisseur'
  | 'a_corriger' | 'livree' | 'suspendue' | 'annulee'
export type DelayCause = 'production' | 'client' | 'brief' | 'dependance' | 'autre_personne'

export interface TaskLike {
  id: string
  title: string
  status: TaskStatus
  assignee_id: string | null
  due_initial: string | null
  due_revised: string | null
  urgency: 'urgent' | 'non_urgent' | null
  importance: 'important' | 'peu_important' | null
  points: number | null
  estimate_minutes: number | null
  blocked: boolean
  delay_cause: DelayCause | null
  submitted_at: string | null
  work_done_at: string | null
  internal_validated_at: string | null
  delivered_at: string | null
  paused_seconds?: number | null   // pauses terminées (vérification interne, validation client)
  paused_since?: string | null     // pause en cours
}

export const STATUS_LABEL: Record<TaskStatus, string> = {
  a_planifier: 'Reçue · à planifier', a_faire: 'Reçue', en_cours: 'En production', en_validation: 'Vérification interne',
  a_corriger: 'Retouche', en_attente_client: 'Transmise au client', chez_fournisseur: 'Chez le fournisseur', livree: 'Clôturée',
  suspendue: 'Suspendue', annulee: 'Annulée',
}
export const OPEN_STATUSES: TaskStatus[] = ['a_planifier', 'a_faire', 'en_cours', 'en_validation', 'a_corriger', 'en_attente_client', 'chez_fournisseur']
/** Étapes d'attente : le temps est en pause jusqu'au retour (vérification interne ou client). */
export const WAITING_STATUSES: TaskStatus[] = ['en_validation', 'en_attente_client']
export const isWaiting = (s: TaskStatus) => WAITING_STATUSES.includes(s)

// ───────── Temps écoulé par étape (calculé depuis l'historique des statuts) ─────────
export type Stage = 'reception' | 'production' | 'verification' | 'retouche' | 'client' | 'fournisseur' | 'pause'
export const STAGE_OF: Partial<Record<TaskStatus, Stage>> = {
  a_planifier: 'reception', a_faire: 'reception', en_cours: 'production', en_validation: 'verification',
  a_corriger: 'retouche', en_attente_client: 'client', chez_fournisseur: 'fournisseur', suspendue: 'pause',
}
export const STAGE_LABEL: Record<Stage, string> = {
  reception: 'Reçue, avant démarrage', production: 'Production', verification: 'Vérification interne',
  retouche: 'Retouches', client: 'Validation client', fournisseur: 'Chez le fournisseur', pause: 'Suspendue',
}
export interface StatusEvent { kind: string; at: string; data?: { avant?: string; apres?: string } | null }
export interface StageTimes {
  seconds: Record<Stage, number>
  minutes: Record<Stage, number>
  totalSeconds: number     // de la réception à la clôture (ou maintenant)
  total: number            // idem, en minutes
  current: Stage | null    // étape dont le chronomètre tourne (null si clôturée / annulée)
  retouches: number        // nombre de passages en retouche
  sentToClientAt: string | null
  closed: boolean
}

const emptyStages = (): Record<Stage, number> => ({ reception: 0, production: 0, verification: 0, retouche: 0, client: 0, fournisseur: 0, pause: 0 })

/** Heures ouvrées : seul ce temps est compté par les chronomètres (lundi–vendredi, hors jours fériés). */
export interface WorkHours {
  startMin: number                  // début de journée, minutes depuis minuit (480 = 08:00)
  endMin: number                    // fin de journée (1020 = 17:00)
  lunchStart?: number | null        // pause déjeuner, non comptée (720 = 12:00)
  lunchEnd?: number | null
  tz?: string
  isHoliday?: (dateKey: string) => boolean
}

/** Secondes ouvrées entre deux instants (ms). */
export function workingSeconds(a: number, b: number, w: WorkHours): number {
  if (!(b > a)) return 0
  const tz = w.tz ?? 'Africa/Libreville'
  const p = zonedParts(new Date(a), tz)
  let day = Date.UTC(p.y, p.m - 1, p.d)
  let total = 0
  for (let i = 0; i < 4000; i++) {
    const d = new Date(day)
    const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1, dd = d.getUTCDate(), dow = d.getUTCDay()
    const midnight = zonedToUtc(y, m, dd, 0, tz).getTime()
    if (midnight >= b) break
    if (dow !== 0 && dow !== 6 && !w.isHoliday?.(ymd(y, m, dd))) {
      const s0 = Math.max(a, midnight + w.startMin * 60000)
      const s1 = Math.min(b, midnight + w.endMin * 60000)
      if (s1 > s0) {
        total += s1 - s0
        if (w.lunchStart != null && w.lunchEnd != null && w.lunchEnd > w.lunchStart) {
          const l0 = Math.max(s0, midnight + w.lunchStart * 60000)
          const l1 = Math.min(s1, midnight + w.lunchEnd * 60000)
          if (l1 > l0) total -= l1 - l0
        }
      }
    }
    day += 86400000
  }
  return Math.floor(total / 1000)
}

/** Vrai si l'instant tombe dans les heures ouvrées (le chronomètre avance). */
export function isWorkingNow(now: Date, w: WorkHours): boolean {
  const t = now.getTime()
  return workingSeconds(t, t + 1000, w) > 0
}

export function stageTimes(
  t: { status: TaskStatus; received_at: string; delivered_at?: string | null },
  events: StatusEvent[], now: Date = new Date(), work?: WorkHours,
): StageTimes {
  const span = (a: number, b: number) => (work ? workingSeconds(a, b, work) : Math.floor((b - a) / 1000))
  const seconds = emptyStages()
  const changes = events.filter((e) => e.kind === 'statut' && e.data?.apres)
    .slice().sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const start = Date.parse(t.received_at)
  let status = (changes[0]?.data?.avant ?? t.status) as TaskStatus
  let from = start
  let retouches = 0
  let sentToClientAt: string | null = null
  let end: number | null = null
  const add = (s: TaskStatus, a: number, b: number) => {
    const st = STAGE_OF[s]
    if (st && b > a) seconds[st] += span(a, b)
  }
  for (const e of changes) {
    const at = Math.max(Date.parse(e.at), start)
    const next = e.data!.apres as TaskStatus
    add(status, from, at)
    if (next === 'a_corriger') retouches++
    if (next === 'en_attente_client') sentToClientAt = e.at
    status = next; from = at
    if (next === 'livree' || next === 'annulee') { end = at; break }
  }
  const closed = t.status === 'livree' || t.status === 'annulee'
  if (end === null) {
    end = closed ? Math.max(Date.parse(t.delivered_at ?? '') || from, from) : Math.max(now.getTime(), from)
    add(status, from, end)
  }
  const minutes = emptyStages()
  for (const k of Object.keys(seconds) as Stage[]) minutes[k] = Math.round(seconds[k] / 60)
  // le temps d'attente (vérification interne, validation client) et le temps chez le fournisseur n'entrent pas dans le total
  const totalSeconds = Math.max(0, (end > start ? span(start, end) : 0) - seconds.verification - seconds.client - seconds.fournisseur)
  return {
    seconds, minutes, totalSeconds, total: Math.round(totalSeconds / 60),
    current: closed ? null : STAGE_OF[t.status] ?? null, retouches, sentToClientAt, closed,
  }
}

/** Additionne les chronomètres de plusieurs tâches (vue globale). */
export function sumStageTimes(list: StageTimes[]): { seconds: Record<Stage, number>; totalSeconds: number; running: number } {
  const seconds = emptyStages()
  let totalSeconds = 0, running = 0
  for (const r of list) {
    for (const k of Object.keys(seconds) as Stage[]) seconds[k] += r.seconds[k]
    totalSeconds += r.totalSeconds
    if (r.current) running++
  }
  return { seconds, totalSeconds, running }
}

/** Affichage chronomètre en heures (les heures peuvent dépasser 24) : 27:12:45 */
export function fmtChrono(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60
  return [h, m, x].map((n) => String(n).padStart(2, '0')).join(':')
}
export const CAUSE_LABEL: Record<DelayCause, string> = {
  production: 'Erreur / retard de production', client: 'Validation ou retour client', brief: 'Modification du brief',
  dependance: 'Dépendance indisponible', autre_personne: 'Attente d’une autre personne',
}

// ───────── Montants ─────────
export function formatXAF(n: number | null | undefined): string {
  if (n === null || n === undefined) return 'Non calculable'
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(n).replace(/ | /g, ' ') + ' FCFA'
}

export function assertInt(n: number, label = 'montant') {
  if (!Number.isSafeInteger(n)) throw new Error(`Le ${label} doit être un entier en FCFA.`)
}

/** Répartit une valeur entre contributeurs. Arrondi à l'inférieur : le reliquat va en « Non attribué ». */
export function splitContribution(valueHt: number, splits: { profileId: string; shareBp: number }[]) {
  assertInt(valueHt)
  const total = splits.reduce((s, x) => s + x.shareBp, 0)
  if (splits.some((s) => !Number.isInteger(s.shareBp) || s.shareBp <= 0)) throw new Error('Part invalide.')
  if (total > 10000) throw new Error('La répartition dépasse 100 %.')
  const parts = splits.map((s) => ({ profileId: s.profileId, amount: Math.floor((valueHt * s.shareBp) / 10000) }))
  const attributed = parts.reduce((s, p) => s + p.amount, 0)
  return { parts, unattributed: valueHt - attributed, totalBp: total }
}

/** Vérifie que la somme des valeurs des livrables ne dépasse pas le montant de la prestation. */
export function checkDeliverableAllocation(lineAmountHt: number, values: number[]) {
  values.forEach((v) => assertInt(v))
  const total = values.reduce((s, v) => s + v, 0)
  return { ok: total <= lineAmountHt, allocated: total, remaining: lineAmountHt - total }
}

export interface FinanceRows {
  lines: { status: string; accepted_at: string | null; amount_ht: number | null }[]
  delivered: { delivered_at: string | null; value_ht: number | null }[]
  invoices: { issued_on: string; amount_ht: number; tax_amount: number; is_credit_note: boolean }[]
  payments: { received_on: string; amount_ttc: number; is_refund: boolean }[]
}
/** Quatre indicateurs distincts. Ils ne sont jamais additionnés entre eux. */
export function financeIndicators(rows: FinanceRows, p: Period) {
  const inTs = (s: string | null) => !!s && new Date(s) >= p.start && new Date(s) < p.end
  const inDate = (d: string) => d >= p.startDate && d < p.endDate
  const sum = (a: number[]) => a.reduce((s, x) => s + x, 0)
  return {
    commande_ht: sum(rows.lines.filter((l) => l.status === 'acceptee' && inTs(l.accepted_at)).map((l) => l.amount_ht ?? 0)),
    livre_ht: sum(rows.delivered.filter((d) => inTs(d.delivered_at)).map((d) => d.value_ht ?? 0)),
    facture_ht: sum(rows.invoices.filter((i) => inDate(i.issued_on)).map((i) => (i.is_credit_note ? -i.amount_ht : i.amount_ht))),
    facture_ttc: sum(rows.invoices.filter((i) => inDate(i.issued_on))
      .map((i) => (i.is_credit_note ? -1 : 1) * (i.amount_ht + i.tax_amount))),
    encaisse_ttc: sum(rows.payments.filter((x) => inDate(x.received_on)).map((x) => (x.is_refund ? -x.amount_ttc : x.amount_ttc))),
  }
}

export function estimatedMargin(deliveredHt: number, directCostsHt: number, internalCosts: number, missing: boolean) {
  return { value: deliveredHt - directCostsHt - internalCosts, incomplete: missing }
}

// ───────── Ratios ─────────
export interface Ratio { num: number; den: number; taux: number | null }
export function ratio(num: number, den: number): Ratio {
  return { num, den, taux: den === 0 ? null : Math.round((num / den) * 10000) / 10000 }
}
export function formatRatio(r: Ratio | { taux: number | null } | null | undefined): string {
  if (!r || r.taux === null || r.taux === undefined) return 'Non calculable'
  return `${Math.round(r.taux * 100)} %`
}

// ───────── Eisenhower ─────────
export type Quadrant = 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'A_QUALIFIER'
export const QUADRANTS: Record<Quadrant, { title: string; action: string; tone: string }> = {
  Q1: { title: 'Urgent et important', action: 'Traiter en priorité', tone: 'rose' },
  Q2: { title: 'Important, non urgent', action: 'Planifier', tone: 'mint' },
  Q3: { title: 'Urgent, peu important', action: 'Déléguer ou négocier', tone: 'yellow' },
  Q4: { title: 'Ni urgent ni important', action: 'Réexaminer ou reporter', tone: 'slate' },
  A_QUALIFIER: { title: 'À qualifier', action: 'Compléter urgence et importance', tone: 'zinc' },
}

export function effectiveDue(t: Pick<TaskLike, 'due_initial' | 'due_revised'>): Date | null {
  const d = t.due_revised ?? t.due_initial
  return d ? new Date(d) : null
}

/** Suggestion d'urgence selon l'échéance (seuil configurable, 48 h par défaut). */
export function suggestUrgency(t: Pick<TaskLike, 'due_initial' | 'due_revised' | 'paused_seconds' | 'paused_since'>, now: Date, thresholdHours = 48) {
  const due = deadline(t, now)
  if (!due) return null
  return due.getTime() - now.getTime() <= thresholdHours * 3600_000 ? 'urgent' : 'non_urgent'
}

/** L'importance doit être renseignée explicitement ; elle n'est jamais déduite du montant. */
export function quadrant(t: TaskLike, now: Date, thresholdHours = 48): Quadrant {
  const urgency = t.urgency ?? suggestUrgency(t, now, thresholdHours)
  if (!urgency || !t.importance) return 'A_QUALIFIER'
  if (t.importance === 'important') return urgency === 'urgent' ? 'Q1' : 'Q2'
  return urgency === 'urgent' ? 'Q3' : 'Q4'
}

// ───────── Questionnaire de classement (création de tâche) ─────────
export type Answer = boolean | null // null = pas encore répondu
export const URGENCY_QUESTIONS = [
  { key: 'bloque', label: 'Quelqu’un attend-il cette tâche pour avancer (client, collègue, imprimeur) ?' },
  { key: 'consequence', label: 'Un retard de 24 h aurait-il une conséquence immédiate (diffusion, impression, rendez-vous) ?' },
] as const
export const IMPORTANCE_QUESTIONS = [
  { key: 'client', label: 'Est-ce un livrable pour un client ?' },
  { key: 'engagement', label: 'Un engagement est-il en jeu (délai promis, contrat, campagne) ?' },
  { key: 'risque', label: 'Ne pas la faire créerait-il un risque (perte de client, pénalité, image) ?' },
  { key: 'objectif', label: 'Fait-elle avancer un objectif de l’agence ?' },
] as const
export type QualifAnswers = Partial<Record<(typeof URGENCY_QUESTIONS)[number]['key'] | (typeof IMPORTANCE_QUESTIONS)[number]['key'], Answer>>

/**
 * Classe automatiquement une tâche à partir des réponses.
 * Urgence : un « oui » suffit → urgente. Deux « non » → l'échéance décide (null) ; sans échéance → non urgente.
 * Importance : au moins 2 « oui » sur 4 → importante ; si 2 « oui » ne sont plus atteignables → peu importante ; sinon à qualifier.
 */
export function classifyFromAnswers(a: QualifAnswers, hasDue: boolean) {
  const u = URGENCY_QUESTIONS.map((x) => a[x.key] ?? null)
  const urgency: TaskLike['urgency'] = u.some((v) => v === true) ? 'urgent'
    : u.every((v) => v === false) ? (hasDue ? null : 'non_urgent') : null
  const i = IMPORTANCE_QUESTIONS.map((x) => a[x.key] ?? null)
  const yes = i.filter((v) => v === true).length, open = i.filter((v) => v === null).length
  const importance: TaskLike['importance'] = yes >= 2 ? 'important' : yes + open < 2 ? 'peu_important' : null
  return { urgency, importance }
}

// ───────── Note de performance ─────────
export const DEFAULT_SCORE_WEIGHTS = { delais: 40, premier_coup: 30, engagements: 30 }
export const SCORE_LABEL: Record<string, string> = { delais: 'Délais (ajusté)', premier_coup: 'Premier coup', engagements: 'Engagements tenus' }
export type ScoreLevel ='vert' | 'orange' | 'rouge' | 'gris'
/** Vert ≥ 80 %, orange de 60 à 79 %, rouge < 60 %, gris si non calculable. */
export function scoreLevel(score: number | null): ScoreLevel {
  if (score === null) return 'gris'
  return score >= 80 ? 'vert' : score >= 60 ? 'orange' : 'rouge'
}

const ACTIONABLE: TaskStatus[] =['a_planifier', 'a_faire', 'en_cours', 'a_corriger']
/** Trois priorités proposées pour aujourd'hui (simple proposition, rien n'est modifié). */
export function topPriorities<T extends TaskLike>(tasks: T[], now: Date, thresholdHours = 48, n = 3) {
  const rank: Record<Quadrant, number> = { Q1: 0, Q2: 1, A_QUALIFIER: 2, Q3: 3, Q4: 4 }
  return tasks
    .filter((t) => ACTIONABLE.includes(t.status) && !t.blocked)
    .map((t) => ({ t, q: quadrant(t, now, thresholdHours), due: effectiveDue(t)?.getTime() ?? Infinity }))
    .sort((a, b) => rank[a.q] - rank[b.q] || a.due - b.due)
    .slice(0, n)
}

/** Secondes de pause cumulées à l'instant « now » (pauses terminées + pause en cours). */
export function pausedSeconds(t: Pick<TaskLike, 'paused_seconds' | 'paused_since'>, now: Date): number {
  const running = t.paused_since ? Math.max(0, Math.floor((now.getTime() - Date.parse(t.paused_since)) / 1000)) : 0
  return Number(t.paused_seconds ?? 0) + running
}

/** Échéance à tenir : l'échéance est repoussée du temps passé en attente de retour. */
export function deadline(t: Pick<TaskLike, 'due_initial' | 'due_revised' | 'paused_seconds' | 'paused_since'>, now: Date): Date | null {
  const due = effectiveDue(t)
  return due ? new Date(due.getTime() + pausedSeconds(t, now) * 1000) : null
}

/** Temps restant avant l'échéance, en clair : « 2 j 3 h », « 5 h 20 », « 12 min ». */
export function fmtRemaining(ms: number): string {
  const m = Math.max(0, Math.round(Math.abs(ms) / 60000))
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mn = m % 60
  if (d > 0) return `${d} j${h ? ` ${h} h` : ''}`
  if (h > 0) return `${h} h${mn ? ` ${String(mn).padStart(2, '0')}` : ''}`
  return `${mn} min`
}

export function isLate(t: TaskLike, now: Date) {
  if (!OPEN_STATUSES.includes(t.status) || isWaiting(t.status) || t.internal_validated_at) return false
  const due = deadline(t, now)
  return !!due && due < now
}

// ───────── Performance ─────────
export const doneAt = (t: TaskLike) => t.internal_validated_at ?? t.delivered_at
export const handedAt = (t: TaskLike) => t.submitted_at ?? t.work_done_at ?? t.delivered_at

export function computeStats(tasks: TaskLike[], returns: { task_id: string; cause: DelayCause; at: string }[], p: Period) {
  const within = (s: string | null) => !!s && new Date(s) >= p.start && new Date(s) < p.end
  const done = tasks.filter((t) => within(doneAt(t)))
  const ids = new Set(tasks.map((t) => t.id))
  const returned = new Set(returns.map((r) => r.task_id))
  const handed = (t: TaskLike) => new Date(handedAt(t) ?? doneAt(t)!)
  const withDue = done.filter((t) => t.due_initial)
  const onTime = withDue.filter((t) => handed(t) <= new Date(t.due_initial!))
  const excused = withDue.filter((t) => handed(t) > new Date(t.due_initial!) && t.delay_cause && t.delay_cause !== 'production')
  const withCommit = done.filter((t) => effectiveDue(t))
  const kept = withCommit.filter((t) => handed(t) <= effectiveDue(t)!)
  const periodReturns = returns.filter((r) => ids.has(r.task_id) && within(r.at))
  return {
    terminees: done.length,
    volume_pondere: done.reduce((s, t) => s + (t.points ?? 0), 0),
    sans_complexite: done.filter((t) => t.points === null).length,
    delais: ratio(onTime.length, withDue.length),
    delais_ajustes: ratio(onTime.length, withDue.length - excused.length),
    engagements: ratio(kept.length, withCommit.length),
    premier_coup: ratio(done.filter((t) => !returned.has(t.id)).length, done.length),
    corrections_production: periodReturns.filter((r) => r.cause === 'production').length,
    corrections_autres: periodReturns.filter((r) => r.cause !== 'production').length,
    temps_prevu_min: done.reduce((s, t) => s + (t.estimate_minutes ?? 0), 0),
    bloquees: tasks.filter((t) => t.blocked && t.status !== 'livree' && t.status !== 'annulee').length,
  }
}

/** Note globale en % : moyenne pondérée des critères calculables (poids renormalisés). null si aucun ne l'est. */
export function globalScore(stats: ReturnType<typeof computeStats>, weights: Record<string, number>) {
  const map: Record<string, number | null> = {
    delais: stats.delais_ajustes.taux, premier_coup: stats.premier_coup.taux, engagements: stats.engagements.taux,
  }
  let total = 0, wsum = 0
  for (const [k, w] of Object.entries(weights)) {
    if (!(k in map) || w <= 0) continue
    if (map[k] === null) continue
    total += map[k]! * w; wsum += w
  }
  return wsum === 0 ? null : Math.round((total / wsum) * 100)
}

/**
 * Fenêtre de charge : les `weekdays` prochains jours du lundi au vendredi (aujourd'hui compris
 * si la journée de travail n'est pas finie). Les jours fériés restent dans la fenêtre mais
 * ne comptent pas comme jours ouvrés : ils réduisent la capacité.
 */
export function workWindow(now: Date, w: WorkHours, weekdays = 5) {
  const tz = w.tz ?? 'Africa/Libreville'
  const p = zonedParts(now, tz)
  let day = Date.UTC(p.y, p.m - 1, p.d)
  let seen = 0, workingDays = 0, end = now.getTime()
  for (let i = 0; i < 40 && seen < weekdays; i++, day += 86400000) {
    const d = new Date(day)
    const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1, dd = d.getUTCDate(), dow = d.getUTCDay()
    if (dow === 0 || dow === 6) continue
    const midnight = zonedToUtc(y, m, dd, 0, tz).getTime()
    if (i === 0 && now.getTime() >= midnight + w.endMin * 60000) continue
    seen++
    if (!w.isHoliday?.(ymd(y, m, dd))) workingDays++
    end = zonedToUtc(y, m, dd, 0, tz).getTime() + 86400000
  }
  return { end, weekdays: seen, workingDays }
}

const DEFAULT_WORK: WorkHours = { startMin: 480, endMin: 1020 }

/**
 * Charge sur les 5 prochains jours ouvrés : temps estimé des tâches ouvertes à échéance dans la fenêtre
 * (retards compris) / capacité hebdomadaire ramenée au nombre de jours réellement travaillés (fériés exclus).
 */
export function workload(tasks: TaskLike[], weeklyCapacityMinutes: number, now: Date, w: WorkHours = DEFAULT_WORK) {
  const win = workWindow(now, w)
  const capacityMinutes = Math.round((weeklyCapacityMinutes * win.workingDays) / 5)
  const open = tasks.filter((t) => OPEN_STATUSES.includes(t.status))
  const planned = open.filter((t) => (effectiveDue(t)?.getTime() ?? Infinity) < win.end)
  const minutes = planned.reduce((s, t) => s + (t.estimate_minutes ?? 0), 0)
  return {
    minutes, capacityMinutes, open: open.length, workingDays: win.workingDays,
    sansEstimation: planned.filter((t) => t.estimate_minutes === null).length,
    taux: capacityMinutes === 0 ? null : minutes / capacityMinutes,
  }
}

/** Libellé de la charge : « Charge sur 5 jours ouvrés » (4 si un jour férié tombe dans la fenêtre). */
export const workloadLabel = (days: number) => `Charge sur ${days} jour${days > 1 ? 's' : ''} ouvré${days > 1 ? 's' : ''}`

// ───────── Périodes (fuseau de l'agence) ─────────
export interface Period { start: Date; end: Date; startDate: string; endDate: string; label: string }

function zonedParts(d: Date, tz: string) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' })
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]))
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday)
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second, dow }
}
/** Instant UTC correspondant à une date/heure locale du fuseau. */
export function zonedToUtc(y: number, m: number, d: number, h: number, tz: string): Date {
  const guess = Date.UTC(y, m - 1, d, h)
  const p = zonedParts(new Date(guess), tz)
  const offset = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - guess
  return new Date(guess - offset)
}
const ymd = (y: number, m: number, d: number) => {
  const x = new Date(Date.UTC(y, m - 1, d))
  return x.toISOString().slice(0, 10)
}
function mkPeriod(sy: number, sm: number, sd: number, ey: number, em: number, ed: number, tz: string, label: string): Period {
  return { start: zonedToUtc(sy, sm, sd, 0, tz), end: zonedToUtc(ey, em, ed, 0, tz), startDate: ymd(sy, sm, sd), endDate: ymd(ey, em, ed), label }
}

/** Dernière semaine complète : du jour J (00 h) précédent au jour J courant (00 h) exclu. */
export function weeklyPeriod(now: Date, tz = 'Africa/Libreville', dow = 6, hour = 8): Period {
  const p = zonedParts(now, tz)
  let back = (p.dow - dow + 7) % 7
  if (back === 0 && p.h < hour) back = 7
  const end = new Date(Date.UTC(p.y, p.m - 1, p.d - back))
  const start = new Date(Date.UTC(p.y, p.m - 1, p.d - back - 7))
  return mkPeriod(start.getUTCFullYear(), start.getUTCMonth() + 1, start.getUTCDate(),
    end.getUTCFullYear(), end.getUTCMonth() + 1, end.getUTCDate(), tz, 'Semaine')
}

/** Mois civil précédent (disponible à partir du 1er du mois à l'heure configurée). */
export function monthlyPeriod(now: Date, tz = 'Africa/Libreville', hour = 8): Period {
  const p = zonedParts(now, tz)
  let ey = p.y, em = p.m
  if (p.d === 1 && p.h < hour) { em -= 1; if (em === 0) { em = 12; ey -= 1 } }
  let sy = ey, sm = em - 1
  if (sm === 0) { sm = 12; sy -= 1 }
  return mkPeriod(sy, sm, 1, ey, em, 1, tz, 'Mois')
}

/** Période courante pour le tableau de bord (aujourd'hui, 7 jours, mois en cours) et période comparable précédente. */
export function rollingPeriod(now: Date, kind: '7j' | 'mois', tz = 'Africa/Libreville'): { current: Period; previous: Period } {
  const p = zonedParts(now, tz)
  if (kind === 'mois') {
    const ny = p.m === 12 ? p.y + 1 : p.y, nm = p.m === 12 ? 1 : p.m + 1
    const py = p.m === 1 ? p.y - 1 : p.y, pm = p.m === 1 ? 12 : p.m - 1
    return { current: mkPeriod(p.y, p.m, 1, ny, nm, 1, tz, 'Ce mois'), previous: mkPeriod(py, pm, 1, p.y, p.m, 1, tz, 'Mois précédent') }
  }
  const e = new Date(Date.UTC(p.y, p.m - 1, p.d + 1)), s = new Date(Date.UTC(p.y, p.m - 1, p.d - 6)), s2 = new Date(Date.UTC(p.y, p.m - 1, p.d - 13))
  const mk = (a: Date, b: Date, l: string) => mkPeriod(a.getUTCFullYear(), a.getUTCMonth() + 1, a.getUTCDate(), b.getUTCFullYear(), b.getUTCMonth() + 1, b.getUTCDate(), tz, l)
  return { current: mk(s, e, '7 derniers jours'), previous: mk(s2, s, '7 jours précédents') }
}

export function localDateKey(d: Date, tz = 'Africa/Libreville') {
  const p = zonedParts(d, tz)
  return ymd(p.y, p.m, p.d)
}

// ───────── Facturation des tâches, projets et campagnes ─────────
export type QuoteStatus = 'brouillon' | 'envoye' | 'accepte' | 'refuse'
export interface InvoiceDoc { id: string; project_id: string; number: string; amount_ht: number; tax_amount: number; issued_on: string; is_credit_note: boolean; file_path?: string | null }
export interface QuoteDoc { id: string; project_id: string; number: string; amount_ht: number; tax_amount: number; issued_on: string; status: QuoteStatus; valid_until: string | null; file_path?: string | null }
export interface BillingLink { id: string; task_id: string; invoice_id: string | null; quote_id: string | null; amount_ht: number }
export interface Earnings { invoiced: number; quoted: number }

/**
 * Ce que rapporte chaque tâche : facturé = parts des factures (avoirs déduits),
 * devisé = parts des devis non refusés.
 */
export function taskEarnings(links: BillingLink[], invoices: InvoiceDoc[], quotes: QuoteDoc[]): Record<string, Earnings> {
  const inv = new Map(invoices.map((x) => [x.id, x])), quo = new Map(quotes.map((x) => [x.id, x]))
  const out: Record<string, Earnings> = {}
  for (const l of links) {
    const e = (out[l.task_id] ??= { invoiced: 0, quoted: 0 })
    const a = Number(l.amount_ht)
    if (l.invoice_id) { const d = inv.get(l.invoice_id); if (d) e.invoiced += d.is_credit_note ? -a : a }
    else if (l.quote_id) { const d = quo.get(l.quote_id); if (d && d.status !== 'refuse') e.quoted += a }
  }
  return out
}

/** Un projet et, pour une campagne, ses projets rattachés. */
export function projectFamily(projects: { id: string; parent_id?: string | null }[], id: string): string[] {
  return [id, ...projects.filter((p) => p.parent_id === id).map((p) => p.id)]
}

/** Totaux d'un ensemble de projets : facturé net, devisé (hors refusés), devis acceptés. */
export function projectEarnings(ids: string[], invoices: InvoiceDoc[], quotes: QuoteDoc[]) {
  const s = new Set(ids)
  const invoiced = invoices.filter((x) => s.has(x.project_id)).reduce((a, x) => a + (x.is_credit_note ? -1 : 1) * Number(x.amount_ht), 0)
  const q = quotes.filter((x) => s.has(x.project_id) && x.status !== 'refuse')
  return { invoiced, quoted: q.reduce((a, x) => a + Number(x.amount_ht), 0), accepted: q.filter((x) => x.status === 'accepte').reduce((a, x) => a + Number(x.amount_ht), 0) }
}

/** Montant restant d'un document après les parts déjà attribuées aux tâches. */
export function unallocated(doc: { id: string; amount_ht: number }, links: BillingLink[], kind: 'invoice' | 'quote') {
  const used = links.filter((l) => (kind === 'invoice' ? l.invoice_id : l.quote_id) === doc.id).reduce((a, l) => a + Number(l.amount_ht), 0)
  return Number(doc.amount_ht) - used
}

// ───────── Objectifs ─────────
/** Avancement d'un objectif : réalisé / cible, borné à 0-100 % pour la barre ; null sans cible. */
export function objectiveProgress(o: { target: number | null; current: number | null }) {
  if (o.target === null || o.target === undefined || Number(o.target) === 0) return null
  const pct = Math.round(((Number(o.current ?? 0)) / Number(o.target)) * 100)
  return { pct, bar: Math.max(0, Math.min(100, pct)), reached: pct >= 100 }
}

// ───────── Clients & prestations : indicateurs ─────────
export interface KpiLine { id: string; project_id: string; status: 'devis' | 'acceptee' | 'annulee'; billable?: boolean }
export interface KpiDeliverable { id: string; service_line_id: string; status: 'en_cours' | 'valide' | 'livre' }
export interface ClientKpiInput {
  clients: { id: string; is_internal: boolean }[]
  projects: { id: string; client_id: string; archived: boolean }[]
  lines: KpiLine[]
  deliverables: KpiDeliverable[]
  tasks: (TaskLike & { project_id?: string | null })[]
  amounts?: Record<string, number>           // service_line_id → montant HT (profils finance)
  invoices?: { project_id: string; amount_ht: number; is_credit_note: boolean }[]
}
export interface ClientKpi {
  clients: number; clientsActifs: number; projetsActifs: number
  prestations: number; enDevis: number; acceptees: number; annulees: number; tauxAcceptation: Ratio
  livrables: number; livres: number; tauxLivraison: Ratio
  tachesOuvertes: number; tachesEnRetard: number
  commandeHt: number | null; enDevisHt: number | null; factureHt: number | null; resteAFacturerHt: number | null
}
/** Indicateurs globaux, ou d'un seul client si `clientId` est donné. */
export function clientKpis(d: ClientKpiInput, now: Date, clientId?: string): ClientKpi {
  const clients = clientId ? d.clients.filter((c) => c.id === clientId) : d.clients.filter((c) => !c.is_internal)
  const cIds = new Set(clients.map((c) => c.id))
  const projects = d.projects.filter((p) => cIds.has(p.client_id))
  const pIds = new Set(projects.map((p) => p.id))
  const lines = d.lines.filter((l) => pIds.has(l.project_id))
  const lIds = new Set(lines.map((l) => l.id))
  const dels = d.deliverables.filter((x) => lIds.has(x.service_line_id))
  const tasks = d.tasks.filter((t) => t.project_id && pIds.has(t.project_id))
  const open = tasks.filter((t) => OPEN_STATUSES.includes(t.status))
  const acc = lines.filter((l) => l.status === 'acceptee'), dev = lines.filter((l) => l.status === 'devis'), ann = lines.filter((l) => l.status === 'annulee')
  const sum = (ls: KpiLine[]) => ls.reduce((s, l) => s + (d.amounts?.[l.id] ?? 0), 0)
  const commande = d.amounts ? sum(acc) : null
  const facture = d.invoices ? d.invoices.filter((i) => pIds.has(i.project_id)).reduce((s, i) => s + (i.is_credit_note ? -1 : 1) * Number(i.amount_ht), 0) : null
  return {
    clients: clients.length,
    clientsActifs: clients.filter((c) => projects.some((p) => p.client_id === c.id && !p.archived)).length,
    projetsActifs: projects.filter((p) => !p.archived).length,
    prestations: lines.length, enDevis: dev.length, acceptees: acc.length, annulees: ann.length,
    tauxAcceptation: ratio(acc.length, acc.length + ann.length),
    livrables: dels.length, livres: dels.filter((x) => x.status === 'livre').length,
    tauxLivraison: ratio(dels.filter((x) => x.status === 'livre').length, dels.length),
    tachesOuvertes: open.length, tachesEnRetard: open.filter((t) => isLate(t, now)).length,
    commandeHt: commande, enDevisHt: d.amounts ? sum(dev) : null, factureHt: facture,
    resteAFacturerHt: commande !== null && facture !== null ? Math.max(0, commande - facture) : null,
  }
}

// ───────── Prestataires externes ─────────
export interface ProviderCost { provider_id: string | null; amount_ht: number; incurred_on: string; project_id: string }
export function providerStats(providerId: string, costs: ProviderCost[], tasks: (TaskLike & { provider_id?: string | null })[], since?: string) {
  const mine = costs.filter((c) => c.provider_id === providerId)
  const recent = since ? mine.filter((c) => c.incurred_on >= since) : mine
  const t = tasks.filter((x) => x.provider_id === providerId)
  return {
    depenses: mine.length,
    totalHt: mine.reduce((s, c) => s + Number(c.amount_ht), 0),
    periodeHt: recent.reduce((s, c) => s + Number(c.amount_ht), 0),
    derniere: mine.map((c) => c.incurred_on).sort().at(-1) ?? null,
    projets: new Set(mine.map((c) => c.project_id)).size,
    tachesEnCours: t.filter((x) => OPEN_STATUSES.includes(x.status)).length,
    tachesTotal: t.length,
  }
}
