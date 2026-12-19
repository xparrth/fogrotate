import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CloudFog,
  Database,
  GitBranch,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react'
import { CycleGraph } from './components/CycleGraph'
import {
  applyAtomicExchange,
  commitRemoteProposal,
  fetchLiveVisibility,
  findRecoveryCycle,
  requestRemoteProposal,
} from './engine'
import { ALL_SLOTS, INITIAL_APPOINTMENTS } from './types'
import type {
  Appointment,
  ConsentState,
  ExchangeProposal,
  TransactionLog,
  WeatherInfo,
} from './types'

export default function App() {
  const [appointments, setAppointments] = useState<Appointment[]>(INITIAL_APPOINTMENTS)
  const [proposal, setProposal] = useState<ExchangeProposal | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [apiBaseUrl, setApiBaseUrl] = useState('')
  const [showApiConfig, setShowApiConfig] = useState(false)
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [weather, setWeather] = useState<WeatherInfo>({
    city: 'Delhi NCR',
    visibilityMeters: 320,
    temperatureC: 8,
    fogSeverity: 'dense',
    updatedAt: 'Live',
    source: 'simulated',
  })
  const [logs, setLogs] = useState<TransactionLog[]>([
    {
      id: 'log-init',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      type: 'WEATHER',
      message: 'Winter fog monitor initialized for Delhi NCR.',
    },
  ])

  const addLog = (type: TransactionLog['type'], message: string, txId?: string) => {
    setLogs((prev) => [
      {
        id: `log-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        type,
        message,
        txId,
      },
      ...prev.slice(0, 14),
    ])
  }

  useEffect(() => {
    fetchLiveVisibility()
      .then((info) => {
        setWeather(info)
        addLog(
          'WEATHER',
          `Open-Meteo visibility: ${info.visibilityMeters}m (${info.fogSeverity.toUpperCase()}).`
        )
      })
      .catch(() => {})
  }, [])

  const stats = useMemo(() => {
    const delayed = appointments.filter((a) => a.status === 'delayed').length
    const feasible = appointments.length - delayed
    const recovered = appointments.filter((a) => a.status === 'recovered').length
    return { delayed, feasible, recovered, total: appointments.length }
  }, [appointments])

  const allApproved = useMemo(() => {
    if (!proposal || proposal.status !== 'pending') return false
    return proposal.cycleIds.every((id) => proposal.consents[id] === 'approved')
  }, [proposal])

  const anyDeclined = useMemo(() => {
    if (!proposal) return false
    return proposal.cycleIds.some((id) => proposal.consents[id] === 'declined')
  }, [proposal])

  const triggerFogDemo = () => {
    setErrorMsg(null)
    setProposal(null)
    setEditingId(null)
    setWeather({
      city: 'Delhi NCR',
      visibilityMeters: 180,
      temperatureC: 7,
      fogSeverity: 'dense',
      updatedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      source: 'simulated',
    })
    setAppointments((prev) =>
      prev.map((apt) =>
        apt.id === 'apt-1'
          ? {
              ...apt,
              slotTime: '09:00 AM',
              availableSlots: ['09:40 AM'],
              status: 'delayed',
              delayReason: 'Dense fog delayed morning train — arrives 09:40 AM',
            }
          : apt
      )
    )
    addLog('WEATHER', 'Dense fog disruption simulated (180m visibility). Aarav Sharma delayed to 09:40 AM.')
  }

  const toggleAvailableSlot = (aptId: string, slot: string) => {
    setAppointments((prev) =>
      prev.map((apt) => {
        if (apt.id !== aptId) return apt
        const exists = apt.availableSlots.includes(slot)
        const nextSlots = exists
          ? apt.availableSlots.filter((s) => s !== slot)
          : [...apt.availableSlots, slot]
        const isDelayed = !nextSlots.includes(apt.slotTime)
        return {
          ...apt,
          availableSlots: nextSlots,
          status: isDelayed ? 'delayed' : 'scheduled',
          delayReason: isDelayed ? 'Reported fog transport delay' : undefined,
        }
      })
    )
  }

  const runRecovery = async () => {
    setBusy(true)
    setErrorMsg(null)
    try {
      const found = apiBaseUrl.trim()
        ? await requestRemoteProposal(apiBaseUrl.trim(), appointments)
        : findRecoveryCycle(appointments, 3)

      if (!found) {
        setProposal(null)
        setErrorMsg('No feasible directed exchange cycle found for the current availability windows.')
        addLog('ROLLBACK', 'DFS completed: no valid multi-party cycle found.')
      } else {
        setProposal(found)
        addLog(
          'PROPOSAL',
          `Discovered ${found.cycleIds.length}-way directed cycle (${found.id}) with 0 extra slots needed.`
        )
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Recovery engine error')
    } finally {
      setBusy(false)
    }
  }

  const updateConsent = (studentId: string, state: ConsentState) => {
    if (!proposal || proposal.status !== 'pending') return
    const nextConsents = { ...proposal.consents, [studentId]: state }
    const student = appointments.find((a) => a.id === studentId)
    if (state === 'declined') {
      setProposal({ ...proposal, consents: nextConsents, status: 'aborted' })
      addLog('ROLLBACK', `${student?.studentName ?? studentId} declined. Atomic exchange safely aborted.`)
    } else {
      setProposal({ ...proposal, consents: nextConsents })
      addLog('CONSENT', `${student?.studentName ?? studentId} approved the slot exchange.`)
    }
  }

  const approveAll = () => {
    if (!proposal || proposal.status !== 'pending') return
    const nextConsents: Record<string, ConsentState> = {}
    for (const id of proposal.cycleIds) {
      nextConsents[id] = 'approved'
    }
    setProposal({ ...proposal, consents: nextConsents })
    addLog('CONSENT', `All ${proposal.cycleIds.length} participants approved proposal ${proposal.id}.`)
  }

  const commitAtomic = async () => {
    if (!proposal || !allApproved) return
    setBusy(true)
    setErrorMsg(null)
    try {
      let txId = `ddb-tx-${Math.random().toString(36).slice(2, 10)}`
      if (apiBaseUrl.trim()) {
        const res = await commitRemoteProposal(apiBaseUrl.trim(), proposal.id, proposal)
        txId = res.txId
      }
      setAppointments((prev) => applyAtomicExchange(prev, proposal))
      setProposal({ ...proposal, status: 'committed' })
      addLog(
        'ATOMIC_COMMIT',
        `Committed ${proposal.cycleIds.length}-way swap atomically. Zero double bookings.`,
        txId
      )
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Atomic commit failed')
    } finally {
      setBusy(false)
    }
  }

  const resetAll = () => {
    setAppointments(INITIAL_APPOINTMENTS)
    setProposal(null)
    setEditingId(null)
    setErrorMsg(null)
    addLog('WEATHER', 'Schedule reset to initial fully booked morning state.')
  }

  const severityStyles =
    weather.fogSeverity === 'dense'
      ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
      : weather.fogSeverity === 'moderate'
        ? 'bg-sky-500/15 text-sky-300 border-sky-500/40'
        : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800/80 bg-slate-950/90 backdrop-blur sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400">
              <CloudFog className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-white">FogRotate</h1>
              <p className="text-xs text-slate-400">Weather-Aware Multi-Party Appointment Recovery</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className={`flex items-center gap-2 px-3 py-1.5 rounded-full border text-xs font-medium ${severityStyles}`}>
              <CloudFog className="w-3.5 h-3.5" />
              <span>
                {weather.city}: {weather.visibilityMeters}m • {weather.temperatureC}°C ({weather.fogSeverity.toUpperCase()})
              </span>
            </div>

            <button
              onClick={() => setShowApiConfig((v) => !v)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs text-slate-300 transition"
            >
              <Database className="w-3.5 h-3.5 text-sky-400" />
              {apiBaseUrl.trim() ? 'AWS API Connected' : 'Local Engine'}
            </button>

            <button
              onClick={resetAll}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs text-slate-300 transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset
            </button>
          </div>
        </div>

        {showApiConfig && (
          <div className="border-t border-slate-800 bg-slate-900/90 px-4 sm:px-6 py-3">
            <div className="max-w-7xl mx-auto flex flex-wrap items-center gap-3">
              <label className="text-xs text-slate-300 font-medium">AWS API Gateway URL:</label>
              <input
                type="url"
                value={apiBaseUrl}
                onChange={(e) => setApiBaseUrl(e.target.value)}
                placeholder="https://xxxx.execute-api.ap-south-1.amazonaws.com/Prod"
                className="flex-1 min-w-[260px] rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
              />
              <span className="text-xs text-slate-400">
                Leave empty to use built-in DFS simulator
              </span>
            </div>
          </div>
        )}
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <p className="text-xs text-slate-400">Feasible Appointments</p>
            <p className="text-2xl font-bold text-white mt-1">
              {stats.feasible}/{stats.total}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {stats.delayed > 0 ? `${stats.delayed} disrupted by fog` : 'All slots achievable'}
            </p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <p className="text-xs text-slate-400">Additional Slots Needed</p>
            <p className="text-2xl font-bold text-emerald-400 mt-1">0</p>
            <p className="text-xs text-slate-500 mt-1">100% fully booked schedule</p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <p className="text-xs text-slate-400">Slots Recovered</p>
            <p className="text-2xl font-bold text-sky-400 mt-1">{stats.recovered}</p>
            <p className="text-xs text-slate-500 mt-1">Via atomic cycle exchanges</p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 flex flex-col justify-between">
            <p className="text-xs text-slate-400">Quick Demo Action</p>
            <button
              onClick={triggerFogDemo}
              className="mt-2 w-full flex items-center justify-center gap-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-xs font-semibold py-2 px-3 transition"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              Simulate Dense Fog Delay
            </button>
          </div>
        </section>

        {errorMsg && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200 flex items-center gap-2">
            <XCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-7 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-white">Morning Appointment Schedule</h2>
                <p className="text-xs text-slate-400">
                  University Admin Office • All 6 slots booked • Click any row to update fog availability
                </p>
              </div>
              <button
                onClick={runRecovery}
                disabled={busy}
                className="flex items-center gap-2 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold text-xs px-4 py-2.5 transition shadow-lg shadow-sky-500/20"
              >
                {busy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                Run DFS Cycle Recovery
              </button>
            </div>

            <div className="space-y-2.5">
              {appointments.map((apt) => {
                const isEditing = editingId === apt.id
                const inCycle = proposal?.cycleIds.includes(apt.id)
                const badgeClass =
                  apt.status === 'delayed'
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                    : apt.status === 'recovered'
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : 'bg-slate-800 text-slate-300 border-slate-700'

                return (
                  <div
                    key={apt.id}
                    className={`rounded-xl border p-4 transition ${
                      inCycle
                        ? 'border-sky-500/50 bg-sky-950/20'
                        : 'border-slate-800 bg-slate-900/50 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 font-mono text-xs font-semibold text-sky-300">
                          {apt.slotTime}
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-white">{apt.studentName}</span>
                            <span className="text-[11px] font-mono text-slate-500">{apt.rollNumber}</span>
                          </div>
                          <p className="text-xs text-slate-400">{apt.purpose}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className={`px-2.5 py-1 rounded-full border text-[11px] font-medium capitalize ${badgeClass}`}>
                          {apt.status}
                        </span>
                        <button
                          onClick={() => setEditingId(isEditing ? null : apt.id)}
                          className="text-xs text-sky-400 hover:text-sky-300 px-2 py-1 rounded-md hover:bg-slate-800 transition"
                        >
                          {isEditing ? 'Done' : 'Check-in'}
                        </button>
                      </div>
                    </div>

                    {apt.delayReason && (
                      <p className="mt-2 text-xs text-amber-300/90 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        {apt.delayReason}
                      </p>
                    )}

                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-slate-500 mr-1">Can attend:</span>
                      {apt.availableSlots.map((slot) => (
                        <span
                          key={slot}
                          className="px-2 py-0.5 rounded bg-slate-800/80 text-[11px] font-mono text-slate-300"
                        >
                          {slot}
                        </span>
                      ))}
                    </div>

                    {isEditing && (
                      <div className="mt-3 pt-3 border-t border-slate-800">
                        <p className="text-xs text-slate-400 mb-2">
                          Select slots {apt.studentName.split(' ')[0]} can realistically reach today:
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {ALL_SLOTS.map((slot) => {
                            const active = apt.availableSlots.includes(slot)
                            return (
                              <button
                                key={slot}
                                onClick={() => toggleAvailableSlot(apt.id, slot)}
                                className={`px-2.5 py-1 rounded-lg text-xs font-mono border transition ${
                                  active
                                    ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-600'
                                }`}
                              >
                                {slot}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </section>

          <section className="lg:col-span-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <GitBranch className="w-4 h-4 text-sky-400" />
                <h2 className="text-base font-semibold text-white">Cycle Visualizer & Atomic Consent</h2>
              </div>
            </div>

            <CycleGraph appointments={appointments} proposal={proposal} />

            {proposal && (
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-white">Multi-Party Consent</h3>
                    <p className="text-xs text-slate-400">
                      Every participant must approve before DynamoDB commits the swap
                    </p>
                  </div>
                  {proposal.status === 'pending' && (
                    <button
                      onClick={approveAll}
                      className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
                    >
                      Approve All
                    </button>
                  )}
                </div>

                <div className="space-y-2">
                  {proposal.edges.map((edge) => {
                    const state = proposal.consents[edge.fromId]
                    return (
                      <div
                        key={edge.fromId}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white truncate">{edge.fromName}</p>
                          <p className="text-[11px] font-mono text-slate-400 flex items-center gap-1 mt-0.5">
                            <span>{edge.fromSlot}</span>
                            <ArrowRight className="w-3 h-3 text-sky-400" />
                            <span className="text-emerald-300">{edge.targetSlot}</span>
                          </p>
                        </div>

                        {proposal.status === 'pending' ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => updateConsent(edge.fromId, 'approved')}
                              className={`px-2.5 py-1 rounded-md text-xs font-medium transition ${
                                state === 'approved'
                                  ? 'bg-emerald-500 text-slate-950'
                                  : 'bg-slate-800 text-slate-300 hover:bg-emerald-500/20 hover:text-emerald-300'
                              }`}
                            >
                              Approve
                            </button>
                            <button
                              onClick={() => updateConsent(edge.fromId, 'declined')}
                              className="px-2.5 py-1 rounded-md text-xs font-medium bg-slate-800 text-slate-300 hover:bg-rose-500/20 hover:text-rose-300 transition"
                            >
                              Decline
                            </button>
                          </div>
                        ) : (
                          <span
                            className={`text-xs font-medium capitalize ${
                              state === 'approved' ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {state}
                          </span>
                        )}
                      </div>
                    )
                  })}
                </div>

                {proposal.status === 'pending' && (
                  <button
                    onClick={commitAtomic}
                    disabled={!allApproved || busy}
                    className="w-full flex items-center justify-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-semibold text-xs py-2.5 transition"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    {allApproved
                      ? 'Commit Atomic Exchange (All-or-Nothing)'
                      : 'Waiting for Unanimous Consent'}
                  </button>
                )}

                {proposal.status === 'committed' && (
                  <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-200 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>Atomic transaction committed. All {proposal.cycleIds.length} slots updated simultaneously.</span>
                  </div>
                )}

                {anyDeclined && proposal.status === 'aborted' && (
                  <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-200 flex items-center gap-2">
                    <XCircle className="w-4 h-4 shrink-0" />
                    <span>Exchange aborted. Zero bookings were modified.</span>
                  </div>
                )}
              </div>
            )}

            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2.5">
                Transaction & Event Log
              </h3>
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {logs.map((entry) => (
                  <div key={entry.id} className="text-xs border-l-2 border-slate-700 pl-2.5 py-0.5">
                    <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
                      <span>{entry.type}</span>
                      <span>{entry.timestamp}</span>
                    </div>
                    <p className="text-slate-300 mt-0.5">{entry.message}</p>
                    {entry.txId && (
                      <p className="text-[10px] font-mono text-emerald-400 mt-0.5">TX: {entry.txId}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  )
}
