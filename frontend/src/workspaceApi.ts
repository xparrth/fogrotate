export interface Slot {
  slot_id: string
  service_id: string
  resource_id: string
  starts_at: string
  duration_minutes: number
}
export interface Booking {
  appointment_id: string
  participant_id: string
  student_name: string | null
  slot: Slot
  earliest_start: string
  latest_start: string
  allow_exchange: boolean
  version: number
}
export interface Schedule {
  schedule_id: string
  appointments: Booking[]
  available_slots: Slot[]
}
export interface Move {
  appointment_id: string
  participant_id: string
  from_slot_id: string
  to_slot_id: string
  from_start: string
  to_start: string
}
export interface Recommendation {
  proposal_id: string
  cycle: string[]
  moves: Move[]
  recovered_count: number
}
export interface WorkspaceData {
  mode: string
  schedule: Schedule
  revision: number
  disrupted_count: number
  recommendations: Recommendation[]
  proposal_count: number
}
export interface ProposalRecord {
  proposal: Recommendation
  status: 'pending' | 'approved' | 'rejected' | 'committed'
  decisions: Record<string, 'pending' | 'approved' | 'rejected'>
  invitations?: Record<string, string>
}
export async function api<T>(base: string, path: string, token?: string, body?: object): Promise<T> {
  const response = await fetch(`${base.replace(/\/$/, '')}/api/v1/demo/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error?.message ?? `Request failed (${response.status})`)
  return data as T
}
export const isDelayed = (a: Booking) => Date.parse(a.slot.starts_at) < Date.parse(a.earliest_start) || Date.parse(a.slot.starts_at) > Date.parse(a.latest_start)
export const label = (a: Booking) => a.student_name ?? a.participant_id
export const localDateTime = (iso: string) => new Date(Date.parse(iso) + 330 * 60000).toISOString().slice(0,16)
export const ist = (value: string) => `${value}:00+05:30`
export const displayTime = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:true })
export const newId = () => crypto.randomUUID()
export function tomorrowAt(hour=9, minute=0) {
  const tomorrow = new Date(Date.now() + 86400000 + 330*60000).toISOString().slice(0,10)
  return `${tomorrow}T${String(hour).padStart(2,'0')}:${String(minute).padStart(2,'0')}`
}
export function linkFor(kind: 'booking' | 'student' | 'review', token: string, base: string) {
  return `${window.location.origin}${window.location.pathname}#${new URLSearchParams({ [kind]: token, api: base })}`
}
export function sampleSchedule(count = 60): Booking[] {
  const start = Date.parse(ist(tomorrowAt()))
  const rowTime = (index: number) => new Date(start + index * 20 * 60000).toISOString()
  return Array.from({ length: count }, (_, i) => {
    const desk = Math.floor(i / 10)
    const j = i % 10
    const booked = rowTime(j)
    // A reproducible three-cycle per desk; the rest retain their original slots.
    const earliest = rowTime(j === 0 ? 2 : j === 1 ? 0 : j === 2 ? 1 : j)
    const latest = rowTime(j === 0 ? 2 : j)
    return { appointment_id: newId(), participant_id: newId(), student_name: `Sample student ${String(i+1).padStart(2,'0')}`,
      slot: { slot_id: newId(), service_id: 'verification', resource_id: `Desk ${desk+1}`, starts_at: booked, duration_minutes: 20 },
      earliest_start: earliest, latest_start: latest, allow_exchange: true, version: 0 }
  })
}
