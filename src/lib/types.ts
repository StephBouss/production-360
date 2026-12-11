import type { TaskLike, DelayCause } from './metrics'

export type Role = 'admin' | 'manager' | 'member' | 'finance'
export interface Profile {
  id: string; full_name: string; email: string | null; role: Role; finance: 'none' | 'read' | 'write'
  weekly_capacity_minutes: number; active: boolean
}
export interface Settings {
  name: string; timezone: string; is_demo: boolean; urgency_threshold_hours: number
  weekly_report_enabled: boolean; weekly_report_dow: number; weekly_report_hour: number
  monthly_report_enabled: boolean; monthly_report_hour: number
  report_email_enabled: boolean; report_email_recipients: string[]
  score_enabled: boolean; score_weights: Record<string, number>
  work_day_start: number; work_day_end: number // minutes depuis minuit
  lunch_start: number | null; lunch_end: number | null // pause déjeuner (null = aucune)
}
export interface Task extends TaskLike {
  client_id: string | null; project_id: string | null; service_line_id: string | null; deliverable_id: string | null
  requester: string | null; received_at: string; brief: string | null; created_by: string | null
  due_change_reason: string | null; blocked_reason: string | null; waiting_on: string | null
  is_internal: boolean; internal_validated_by: string | null; delivered_by: string | null
  delivery_proof: string | null; return_cause: DelayCause | null
  recurrence: 'aucune' | 'quotidienne' | 'hebdomadaire' | 'mensuelle'; created_at: string; updated_at: string
  provider_id?: string | null
  return_expected_on: string | null; return_set_by: string | null
  needs_supplier: boolean; supplier_sent_at: string | null
}
export interface Client {
  id: string; name: string; contact: string | null; is_internal: boolean
  phone?: string | null; email?: string | null; city?: string | null; address?: string | null; tax_id?: string | null; note?: string | null
}
export interface Project {
  id: string; client_id: string; name: string; reference: string | null; archived: boolean
  kind: 'projet' | 'campagne'; parent_id: string | null; description: string | null; start_on: string | null; end_on: string | null
}
export interface ServiceType { id: string; name: string; is_internal: boolean; active: boolean; position: number; subcontracted?: boolean }
export interface ServiceLine {
  id: string; project_id: string; service_type_id: string; label: string; status: 'devis' | 'acceptee' | 'annulee'
  accepted_at: string | null; billable: boolean; sales_owner_id: string | null
}
export interface Deliverable {
  id: string; service_line_id: string; title: string; status: 'en_cours' | 'valide' | 'livre'
  validated_at: string | null; delivered_at: string | null; delivery_proof: string | null
}

export type RateUnit = 'heure' | 'jour' | 'forfait' | 'unite'
export interface Provider {
  id: string; name: string; specialty: string | null; contact_name: string | null; phone: string | null; email: string | null
  city: string | null; rate_ht: number | null; rate_unit: RateUnit; rating: number | null; note: string | null; active: boolean; created_at: string
}
export interface Objective { id: string; profile_id: string | null; label: string; unit: string | null; target: number | null; current: number | null; period_start: string; period_end: string }
