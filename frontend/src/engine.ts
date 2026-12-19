import type { Appointment, CycleEdge, ExchangeProposal, WeatherInfo } from './types'


export function findRecoveryCycle(
  appointments: Appointment[],
  maxCycleLength = 3
): ExchangeProposal | null {
  const byId = new Map(appointments.map((a) => [a.id, a]))
  const adj = new Map<string, string[]>()

  for (const a of appointments) {
    const targets: string[] = []
    for (const b of appointments) {
      if (a.id === b.id) continue
      if (a.availableSlots.includes(b.slotTime)) {
        targets.push(b.id)
      }
    }
    adj.set(a.id, targets)
  }

  const delayedIds = appointments
    .filter((a) => a.status === 'delayed')
    .map((a) => a.id)

  const candidates: string[][] = []

  function dfs(start: string, current: string, path: string[]) {
    const neighbors = adj.get(current) || []
    for (const next of neighbors) {
      if (next === start && path.length >= 2) {
        candidates.push([...path])
        continue
      }
      if (path.length < maxCycleLength && !path.includes(next)) {
        dfs(start, next, [...path, next])
      }
    }
  }

  const startNodes = delayedIds.length > 0 ? delayedIds : appointments.map((a) => a.id)
  for (const start of startNodes) {
    dfs(start, start, [start])
  }

  if (candidates.length === 0) return null

  candidates.sort((a, b) => {
    const aDelayed = a.filter((id) => byId.get(id)?.status === 'delayed').length
    const bDelayed = b.filter((id) => byId.get(id)?.status === 'delayed').length
    if (bDelayed !== aDelayed) return bDelayed - aDelayed
    return b.length - a.length
  })

  const best = candidates[0]
  const edges: CycleEdge[] = best.map((fromId, idx) => {
    const toId = best[(idx + 1) % best.length]
    const fromApt = byId.get(fromId)!
    const toApt = byId.get(toId)!
    return {
      fromId,
      toId,
      fromName: fromApt.studentName,
      toName: toApt.studentName,
      fromSlot: fromApt.slotTime,
      targetSlot: toApt.slotTime,
    }
  })

  const consents: Record<string, 'pending'> = {}
  for (const id of best) {
    consents[id] = 'pending'
  }

  return {
    id: `prop-${Math.random().toString(36).slice(2, 8)}`,
    cycleIds: best,
    edges,
    consents,
    recoveredCount: best.length,
    createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    status: 'pending',
  }
}

export function applyAtomicExchange(
  appointments: Appointment[],
  proposal: ExchangeProposal
): Appointment[] {
  const newSlotById = new Map<string, string>()
  for (const edge of proposal.edges) {
    newSlotById.set(edge.fromId, edge.targetSlot)
  }

  return appointments.map((apt) => {
    const updatedSlot = newSlotById.get(apt.id)
    if (!updatedSlot) return apt
    return {
      ...apt,
      slotTime: updatedSlot,
      status: 'recovered',
      delayReason: undefined,
    }
  })
}

export async function fetchLiveVisibility(
  city = 'Delhi NCR',
  lat = 28.6139,
  lon = 77.209
): Promise<WeatherInfo> {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,visibility`
  const res = await fetch(url)
  if (!res.ok) throw new Error('Weather fetch failed')
  const data = await res.json()
  const visibilityMeters = Math.round(data.current?.visibility ?? 450)
  const temperatureC = Math.round(data.current?.temperature_2m ?? 9)

  let fogSeverity: WeatherInfo['fogSeverity'] = 'clear'
  if (visibilityMeters <= 500) fogSeverity = 'dense'
  else if (visibilityMeters <= 1500) fogSeverity = 'moderate'

  return {
    city,
    visibilityMeters,
    temperatureC,
    fogSeverity,
    updatedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    source: 'open-meteo',
  }
}

export async function requestRemoteProposal(
  apiBaseUrl: string,
  appointments: Appointment[]
): Promise<ExchangeProposal | null> {
  const res = await fetch(`${apiBaseUrl.replace(/\/$/, '')}/proposals/recover`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ appointments }),
  })
  if (!res.ok) throw new Error('Backend recovery request failed')
  const data = await res.json()
  return data.proposal ?? null
}

export async function commitRemoteProposal(
  apiBaseUrl: string,
  proposalId: string,
  proposal: ExchangeProposal
): Promise<{ txId: string }> {
  const res = await fetch(`${apiBaseUrl.replace(/\/$/, '')}/proposals/${proposalId}/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ proposal }),
  })
  if (!res.ok) throw new Error('Backend atomic commit failed')
  return res.json()
}
