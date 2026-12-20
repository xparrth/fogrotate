import type {
  Appointment,
  ConsentState,
  CycleEdge,
  ExchangeProposal,
  WeatherInfo,
} from './types'

interface RawSlot {
  slot_id: string
  starts_at: string
  duration_minutes: number
}

interface RawAppointment {
  appointment_id: string
  participant_id: string
  slot: RawSlot
  earliest_start: string
  latest_start: string
}

interface RawMove {
  appointment_id: string
  participant_id: string
  from_slot_id: string
  to_slot_id: string
  from_start: string
  to_start: string
}

interface RawProposal {
  proposal_id: string
  cycle: string[]
  moves: RawMove[]
  recovered_count: number
}

export interface AwsSessionData {
  token: string
  appointments: Appointment[]
  rawProposalId: string | null
  participantByAppt: Record<string, string>
}

const DEMO_PROFILES: Record<string, { name: string; roll: string; purpose: string }> = {
  P1: { name: 'Aarav Sharma', roll: '2025IMG014', purpose: 'Document Verification' },
  P2: { name: 'Diya Nair', roll: '2025BEE029', purpose: 'Document Verification' },
  P3: { name: 'Kabir Verma', roll: '2025BMS041', purpose: 'Document Verification' },
}

function formatSlotTime(iso: string): string {
  return new Date(iso)
    .toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Kolkata',
    })
    .toUpperCase()
}

function listWindowSlots(startIso: string, endIso: string, stepMins: number): string[] {
  const slots: string[] = []
  let cur = new Date(startIso).getTime()
  const end = new Date(endIso).getTime()
  const stepMs = Math.max(stepMins, 5) * 60_000

  while (cur <= end && slots.length < 12) {
    slots.push(formatSlotTime(new Date(cur).toISOString()))
    cur += stepMs
  }
  return slots
}

export function findRecoveryCycle(
  appointments: Appointment[],
  maxLen = 3
): ExchangeProposal | null {
  const byId = new Map(appointments.map((a) => [a.id, a]))
  const adj = new Map<string, string[]>()

  for (const a of appointments) {
    const next: string[] = []
    for (const b of appointments) {
      if (a.id !== b.id && a.availableSlots.includes(b.slotTime)) {
        next.push(b.id)
      }
    }
    adj.set(a.id, next)
  }

  const delayedIds = new Set(
    appointments.filter((a) => a.status === 'delayed').map((a) => a.id)
  )
  if (delayedIds.size === 0) return null
  const starts = [...delayedIds]
  const cycles: string[][] = []

  function dfs(origin: string, curr: string, path: string[]) {
    for (const nxt of adj.get(curr) ?? []) {
      if (nxt === origin && path.length >= 2) {
        cycles.push([...path])
        continue
      }
      if (path.length < maxLen && !path.includes(nxt)) {
        dfs(origin, nxt, [...path, nxt])
      }
    }
  }

  for (const s of starts) {
    dfs(s, s, [s])
  }

  if (cycles.length === 0) return null

  cycles.sort((a, b) => {
    const aSaved = a.filter((id) => delayedIds.has(id)).length
    const bSaved = b.filter((id) => delayedIds.has(id)).length
    return bSaved - aSaved || a.length - b.length
  })

  const cycleIds = cycles[0]
  const edges: CycleEdge[] = cycleIds.map((fromId, i) => {
    const toId = cycleIds[(i + 1) % cycleIds.length]
    const from = byId.get(fromId)!
    const to = byId.get(toId)!
    return {
      fromId,
      toId,
      fromName: from.studentName,
      toName: to.studentName,
      fromSlot: from.slotTime,
      targetSlot: to.slotTime,
    }
  })

  const consents: Record<string, ConsentState> = {}
  for (const id of cycleIds) consents[id] = 'pending'

  return {
    id: `prop-${Date.now().toString(36)}`,
    cycleIds,
    edges,
    consents,
    recoveredCount: cycleIds.filter((id) => delayedIds.has(id)).length,
    createdAt: new Date().toLocaleTimeString(),
    status: 'pending',
  }
}

export function applyAtomicExchange(
  appointments: Appointment[],
  proposal: ExchangeProposal
): Appointment[] {
  const nextSlotById = new Map(proposal.edges.map((e) => [e.fromId, e.targetSlot]))
  return appointments.map((a) => {
    const nextSlot = nextSlotById.get(a.id)
    if (!nextSlot) return a
    return { ...a, slotTime: nextSlot, status: a.status === 'delayed' ? 'recovered' : 'rescheduled', delayReason: undefined }
  })
}

export async function fetchLiveVisibility(): Promise<WeatherInfo> {
  try {
    const url =
      'https://api.open-meteo.com/v1/forecast?latitude=28.6139&longitude=77.2090&current=temperature_2m,visibility'
    const res = await fetch(url,{signal:AbortSignal.timeout(10000)})
    if (!res.ok) throw new Error('weather fetch failed')

    const data = await res.json()
    if (!Number.isFinite(data.current?.visibility) || !Number.isFinite(data.current?.temperature_2m)) {
      throw new Error('incomplete weather data')
    }
    const visibilityMeters = Math.round(data.current.visibility)
    const temperatureC = Math.round(data.current.temperature_2m)
    const fogSeverity =
      visibilityMeters <= 500
        ? 'dense'
        : visibilityMeters <= 1500
          ? 'moderate'
          : 'clear'

    return {
      city: 'Delhi NCR',
      visibilityMeters,
      temperatureC,
      fogSeverity,
      updatedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      source: 'open-meteo',
    }
  } catch {
    return {
      city: 'Delhi NCR',
      visibilityMeters: 420,
      temperatureC: 9,
      fogSeverity: 'dense',
      updatedAt: 'Fallback',
      source: 'simulated',
    }
  }
}

function mapSchedule(rawList: RawAppointment[], recoveredIds: string[] = [], movedIds: string[] = []) {
  const recoveredSet = new Set(recoveredIds)
  const movedSet = new Set(movedIds)
  const participantByAppt: Record<string, string> = {}

  const appointments: Appointment[] = rawList.map((a) => {
    participantByAppt[a.appointment_id] = a.participant_id
    const profile = DEMO_PROFILES[a.participant_id]
    const slotTime = formatSlotTime(a.slot.starts_at)
    const availableSlots = listWindowSlots(
      a.earliest_start,
      a.latest_start,
      a.slot.duration_minutes
    )

    const startMs = new Date(a.slot.starts_at).getTime()
    const isDelayed =
      startMs < new Date(a.earliest_start).getTime() ||
      startMs > new Date(a.latest_start).getTime()

    const status = recoveredSet.has(a.appointment_id)
      ? 'recovered'
      : isDelayed
        ? 'delayed'
        : movedSet.has(a.appointment_id)
          ? 'rescheduled'
          : 'scheduled'

    return {
      id: a.appointment_id,
      studentName: profile?.name ?? a.participant_id,
      rollNumber: profile?.roll ?? a.participant_id,
      purpose: profile?.purpose ?? 'Verification Desk',
      slotTime,
      availableSlots,
      status,
      delayReason: isDelayed ? 'Fog delay reported in AWS DynamoDB session' : undefined,
    }
  })

  return { appointments, participantByAppt }
}

function mapRemoteProposal(
  raw: RawProposal,
  decisions?: Record<string, string>,
  backendStatus?: string
): ExchangeProposal {
  const byFromSlot = new Map(raw.moves.map((m) => [m.from_slot_id, m]))

  const edges: CycleEdge[] = raw.moves.map((m, i) => {
    const target = byFromSlot.get(m.to_slot_id) ?? raw.moves[(i + 1) % raw.moves.length]
    const fromProfile = DEMO_PROFILES[m.participant_id]
    const toProfile = DEMO_PROFILES[target.participant_id]

    return {
      fromId: m.appointment_id,
      toId: target.appointment_id,
      fromName: fromProfile?.name ?? m.participant_id,
      toName: toProfile?.name ?? target.participant_id,
      fromSlot: formatSlotTime(m.from_start),
      targetSlot: formatSlotTime(m.to_start),
    }
  })

  const consents: Record<string, ConsentState> = {}
  for (const m of raw.moves) {
    const d = decisions?.[m.participant_id]
    consents[m.appointment_id] =
      d === 'approved' ? 'approved' : d === 'rejected' ? 'declined' : 'pending'
  }

  const status =
    backendStatus === 'committed'
      ? 'committed'
      : backendStatus === 'rejected'
        ? 'aborted'
        : 'pending'

  return {
    id: raw.proposal_id,
    cycleIds: raw.cycle.length > 0 ? raw.cycle : edges.map((e) => e.fromId),
    edges,
    consents,
    recoveredCount: raw.recovered_count,
    createdAt: new Date().toLocaleTimeString(),
    status,
  }
}

async function readError(res: Response, fallback: string): Promise<string> {
  try {
    const body = await res.json()
    return body?.error?.message ?? `${fallback} (${res.status})`
  } catch {
    return `${fallback} (${res.status})`
  }
}

export async function startAwsDemoSession(baseUrl: string, delayMinutes = 40): Promise<AwsSessionData> {
  const url = baseUrl.replace(/\/$/, '')
  const res = await fetch(`${url}/api/v1/demo/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ arrival_delay_minutes: delayMinutes }),
  })
  if (!res.ok) throw new Error(await readError(res, 'Could not start AWS session'))

  const data = await res.json()
  const { appointments, participantByAppt } = mapSchedule(data.schedule.appointments)
  const topRec = data.recommendations?.[0] ?? null

  return {
    token: data.session_token,
    appointments,
    rawProposalId: topRec?.proposal_id ?? null,
    participantByAppt,
  }
}

export async function createAwsProposal(
  baseUrl: string,
  token: string,
  proposalId: string
): Promise<ExchangeProposal> {
  const url = baseUrl.replace(/\/$/, '')
  const res = await fetch(`${url}/api/v1/demo/proposals`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ proposal_id: proposalId }),
  })
  if (!res.ok) throw new Error(await readError(res, 'Could not create proposal'))

  const data = await res.json()
  return { ...mapRemoteProposal(data.proposal, data.decisions, data.status), invitations: data.invitations ?? {} }
}

export async function sendAwsDecision(
  baseUrl: string,
  token: string,
  proposalId: string,
  participantId: string,
  decision: 'approved' | 'rejected'
): Promise<ExchangeProposal> {
  const url = baseUrl.replace(/\/$/, '')
  const res = await fetch(`${url}/api/v1/demo/decisions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      proposal_id: proposalId,
      participant_id: participantId,
      decision,
    }),
  })
  if (!res.ok) throw new Error(await readError(res, 'Decision update failed'))

  const data = await res.json()
  return mapRemoteProposal(data.proposal, data.decisions, data.status)
}

export async function commitAwsExchange(
  baseUrl: string,
  token: string,
  proposalId: string,
  recoveredIds: string[]
): Promise<{ appointments: Appointment[]; proposal: ExchangeProposal; revision: number }> {
  const url = baseUrl.replace(/\/$/, '')
  const res = await fetch(`${url}/api/v1/demo/commit`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ proposal_id: proposalId }),
  })
  if (!res.ok) throw new Error(await readError(res, 'Atomic commit failed'))

  const data = await res.json()
  const proposal = mapRemoteProposal(
    data.exchange.proposal,
    data.exchange.decisions,
    'committed'
  )
  const { appointments } = mapSchedule(data.schedule.appointments, recoveredIds, proposal.cycleIds)

  return { appointments, proposal, revision: data.revision }
}

export async function verifyAwsExchange(
  baseUrl: string,
  token: string,
  proposalId: string
): Promise<{ appointments: Appointment[]; proposal: ExchangeProposal; revision: number }> {
  const url = baseUrl.replace(/\/$/, '')
  const options = { headers: { Authorization: `Bearer ${token}` } }
  const [sessionResponse, proposalResponse] = await Promise.all([
    fetch(`${url}/api/v1/demo/session`, options),
    fetch(`${url}/api/v1/demo/proposal?proposal_id=${encodeURIComponent(proposalId)}`, options),
  ])
  if (!sessionResponse.ok) throw new Error(await readError(sessionResponse, 'Could not read saved schedule'))
  if (!proposalResponse.ok) throw new Error(await readError(proposalResponse, 'Could not read saved proposal'))
  const session = await sessionResponse.json()
  const record = await proposalResponse.json()
  return {
    appointments: mapSchedule(session.schedule.appointments).appointments,
    proposal: mapRemoteProposal(record.proposal, record.decisions, record.status),
    revision: session.revision,
  }
}

export async function fetchAwsProposal(baseUrl: string, token: string, proposalId: string): Promise<ExchangeProposal> {
  const url = baseUrl.replace(/\/$/, '')
  const res = await fetch(`${url}/api/v1/demo/proposal?proposal_id=${encodeURIComponent(proposalId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) throw new Error(await readError(res, 'Could not refresh consent'))
  const data = await res.json()
  return mapRemoteProposal(data.proposal, data.decisions, data.status)
}

export interface StudentReviewData {
  studentName: string
  deadline?: string | null
  fromSlot: string
  targetSlot: string
  decision: 'pending' | 'approved' | 'rejected'
  status: 'pending' | 'approved' | 'rejected' | 'committed' | 'cancelled' | 'expired'
}

export async function getStudentReview(
  baseUrl: string,
  invite: string,
  decision?: 'approved' | 'rejected'
): Promise<StudentReviewData> {
  const url = baseUrl.replace(/\/$/, '')
  const res = await fetch(`${url}/api/v1/demo/review`, {
    method: decision ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${invite}`, 'Content-Type': 'application/json' },
    ...(decision ? { body: JSON.stringify({ decision }) } : {}),
  })
  if (!res.ok) throw new Error(await readError(res, 'Student invitation unavailable'))
  const data = await res.json()
  return {
    studentName: data.student_name ?? DEMO_PROFILES[data.participant_id]?.name ?? data.participant_id,
    fromSlot: new Date(data.from_start).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }),
    targetSlot: new Date(data.to_start).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }),
    deadline: data.decision_deadline,
    decision: data.decision,
    status: data.proposal_status,
  }
}
