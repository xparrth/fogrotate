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
  student_id?: string | null
  travel_zone?: import("./fogWeather").ZoneId | null
  travel_via?: import("./fogWeather").ZoneId | null
  travel_destination?: import("./fogWeather").ZoneId | null
  travel_minutes?: number
  slot: Slot
  earliest_start: string
  latest_start: string
  allow_exchange: boolean
  priority?: number
  move_count?: number
  max_shift_minutes?: number | null
  version: number
}
export interface Schedule {
  cutoff_minutes?: number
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
export interface WaitlistEntry { request_id:string; student_name:string; student_id:string; service:string; earliest:string; latest:string; created_at:string }
export interface WorkspaceData {
  mode: string
  schedule: Schedule
  revision: number
  disrupted_count: number
  recommendations: Recommendation[]
  proposal_count: number
  waitlist?: WaitlistEntry[]
  booking_history?: {appointment_id:string;student_name:string;starts_at:string;status:string;at:string}[]
  recommendations_offset?: number
  recommendations_next?: number | null
}
export interface ProposalRecord {
  proposal: Recommendation
  status: 'pending' | 'approved' | 'rejected' | 'committed' | 'cancelled' | 'expired'
  decisions: Record<string, 'pending' | 'approved' | 'rejected'>
  invitations?: Record<string, string>
}
export async function api<T>(base: string, path: string, token?: string, body?: object): Promise<T> {
  let response: Response
  for (let attempt = 0;; attempt++) {
    response = await fetch(`${base.replace(/\/$/, '')}/api/v1/demo/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(35000),
    })
    if (body !== undefined || ![429,503].includes(response.status) || attempt >= 2) break
    await new Promise(resolve=>setTimeout(resolve,500*2**attempt))
  }
  let data
  try { data = await response.json() } catch { throw new Error(`Backend unavailable or returned an invalid response (${response.status}).`) }
  if (!response.ok) throw new Error(data.error?.message ?? data.message ?? `Request failed (${response.status})`)
  return data as T
}
export const isDelayed = (a: Booking) => Date.parse(a.slot.starts_at) < Date.parse(a.earliest_start) || Date.parse(a.slot.starts_at) > Date.parse(a.latest_start)
export const label = (a: Booking) => a.student_name ?? a.participant_id
export const localDateTime = (iso: string) => new Date(Date.parse(iso) + 330 * 60000).toISOString().slice(0,16)
export const ist = (value: string) => `${value}:00+05:30`
export const displayTime = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:true })
export const newId = () => crypto.randomUUID()
export function tomorrowAt(hour=9, minute=0) {
  const tomorrow = new Date(Date.now() + 86400000 + 330*60000).toISOString().slice(0,10)
  return `${tomorrow}T${String(hour).padStart(2,'0')}:${String(minute).padStart(2,'0')}`
}
export function linkFor(kind: 'booking' | 'student' | 'review', token: string, base: string) {
  return `${window.location.origin}${window.location.pathname}#${new URLSearchParams({ [kind]: token, api: base })}`
}
export function sampleSchedule(count = 30, cycleLength = 10, openCount = 3): { appointments: Booking[]; available_slots: Slot[] } {
  if (![count,cycleLength,openCount].every(Number.isSafeInteger) || count < 2 || cycleLength < 2 || cycleLength > count || openCount < 0) {
    throw new Error('Choose a valid sample size and exchange length.')
  }
  if (count * 500 + openCount * 170 > 300 * 1024) throw new Error('Sample data is too large; use a smaller schedule.')
  const start = Date.parse(ist(tomorrowAt()))
  const rowTime = (index: number) => new Date(start + Math.floor(index/24)*86400000+(index%24)*20*60000).toISOString()
  const makeSlot = (desk: string, index: number): Slot => ({
    slot_id: newId(), service_id: 'verification', resource_id: desk,
    starts_at: rowTime(index), duration_minutes: 20,
  })
  const appointments = Array.from({ length: count }, (_, i): Booking => {
    const inCycle = i < cycleLength
    const j = inCycle ? i : (i-cycleLength)%10
    const desk = inCycle ? 'Desk 1' : 'Desk '+(2+Math.floor((i-cycleLength)/10))
    // Exactly one forced cycle: first student needs the final slot;
    // each other participant can take their immediate predecessor's slot.
    const earliest = rowTime(inCycle ? (j === 0 ? cycleLength-1 : j-1) : j)
    const latest = rowTime(inCycle && j === 0 ? cycleLength-1 : j)
    return { appointment_id: newId(), participant_id: newId(), student_name: `Sample student ${String(i+1).padStart(2,'0')}`, student_id: `SAMPLE-${i+1}`, travel_zone: (['north','north-east','west','central','south','noida','gurugram','ghaziabad'] as const)[i%8], travel_destination: 'central', travel_minutes: 60,
      slot: makeSlot(desk,j), earliest_start: earliest, latest_start: latest, allow_exchange: true, version: 0 }
  })
  const nextDesk = 2+Math.ceil((count-cycleLength)/10)
  const available_slots = Array.from({length:openCount},(_,i)=>makeSlot('Desk '+(nextDesk+Math.floor(i/10)),i%10))
  return {appointments,available_slots}
}
