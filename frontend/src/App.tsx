import { useEffect, useState } from 'react'
import {
  AlertTriangle, ArrowRight, Check, CheckCircle2, ChevronDown, CloudFog, Database,
  Download, GitBranch, LoaderCircle, LockKeyhole, RotateCcw, ShieldCheck, XCircle,
} from 'lucide-react'
import { CycleGraph } from './components/CycleGraph'
import {
  applyAtomicExchange, commitAwsExchange, createAwsProposal, fetchLiveVisibility,
  findRecoveryCycle, sendAwsDecision, startAwsDemoSession, verifyAwsExchange, fetchAwsProposal,
} from './engine'
import { INITIAL_APPOINTMENTS } from './types'
import { StudentReview } from './components/StudentReview'
import { StudentPortal } from './components/StudentPortal'
import { Workspace } from './components/Workspace'
import type { Appointment, ExchangeProposal, WeatherInfo } from './types'

const delays = [
  { minutes: 20, time: '09:20 AM', label: '+20 min' },
  { minutes: 40, time: '09:40 AM', label: '+40 min' },
  { minutes: 60, time: '10:00 AM', label: '+60 min' },
] as const
type Delay = typeof delays[number]['minutes']
const initialUrl = import.meta.env.VITE_API_BASE_URL ?? '/'
const fresh = () => INITIAL_APPOINTMENTS.slice(0, 3).map(a => ({ ...a }))
const timeNow = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
type Event = { time: string; message: string; kind: 'info' | 'success' | 'warning' }
type Phase = 'ready' | 'reported' | 'review' | 'unavailable' | 'committed' | 'aborted'
const slotKey = (items: Appointment[]) => items.map(a => `${a.id}:${a.slotTime}`).sort().join('|')

export default function App() {
  const params = new URLSearchParams(window.location.hash.slice(1))
  const invitation = params.get('review')
  const booking = params.get('booking')
  const student = params.get('student')
  if (invitation) return <StudentReview invite={invitation} baseUrl={params.get('api') || initialUrl}/>
  if (booking || student) return <StudentPortal base={params.get('api') || initialUrl} bookingToken={booking ?? undefined} studentToken={student ?? undefined}/>
  if (new URLSearchParams(window.location.search).has('student-portal')) return <StudentEntry/>
  if (new URLSearchParams(window.location.search).has('workspace')) return <Workspace base={new URLSearchParams(window.location.search).get('api') || initialUrl || '/'}/>
  return <Dashboard/>
}

function StudentEntry() {
  const [link,setLink]=useState('')
  const [error,setError]=useState('')
  return <div className="student-page"><div className="student-review-card"><div className="brand"><div className="brand-icon"><CloudFog size={25}/></div><div><strong>FogRotate</strong><span>Student portal</span></div></div><h1>Open your appointment</h1><p>Paste the private appointment, booking or exchange link given to you by the office.</p>{error&&<div role="alert" className="notice error">{error}</div>}<form className="workspace-form" onSubmit={e=>{e.preventDefault();try{const url=new URL(link);const fields=new URLSearchParams(url.hash.slice(1));if(url.origin!==location.origin||!['student','booking','review'].some(key=>fields.has(key)))throw Error();location.assign(url.href)}catch{setError('Use a valid FogRotate link from this installation.')}}}><label>Appointment link<input type="url" required value={link} onChange={e=>setLink(e.target.value)} autoComplete="off"/></label><button className="button primary">Open link</button></form><a href="/" className="button secondary">Back to home</a></div></div>
}

function Dashboard() {
  const [apiUrl, setApiUrl] = useState(initialUrl)
  const [settings, setSettings] = useState(false)
  const [weather, setWeather] = useState<WeatherInfo | null>(null)
  const [delay, setDelay] = useState<Delay>(40)
  const [phase, setPhase] = useState<Phase>('ready')
  const [appointments, setAppointments] = useState<Appointment[]>(fresh)
  const [proposal, setProposal] = useState<ExchangeProposal | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const [candidate, setCandidate] = useState<string | null>(null)
  const [invitations, setInvitations] = useState<Record<string, string>>({})
  const [participants, setParticipants] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [revision, setRevision] = useState<number | null>(null)
  const [verified, setVerified] = useState(false)
  const [events, setEvents] = useState<Event[]>([])
  const awsMode = Boolean(apiUrl.trim())
  const arrival = delays.find(d => d.minutes === delay)!
  const disrupted = appointments.filter(a => a.status === 'delayed').length
  const recovered = appointments.filter(a => a.status === 'recovered').length
  const beforeDisrupted = phase === 'ready' ? 0 : 1
  const allApproved = !!proposal && proposal.cycleIds.every(id => proposal.consents[id] === 'approved')
  const approvedCount = proposal?.cycleIds.filter(id => proposal.consents[id] === 'approved').length ?? 0
  const currentStep = phase === 'ready' ? 0 : phase === 'reported' ? 1 : phase === 'committed' ? 3 : 2
  const addEvent = (message: string, kind: Event['kind'] = 'info') =>
    setEvents(prev => [{ message, kind, time: timeNow() }, ...prev].slice(0, 20))

  useEffect(() => {
    let active = true
    const refresh=()=>fetchLiveVisibility().then(info => { if (active) setWeather(info) })
    void refresh()
    const timer=setInterval(refresh,300000)
    return () => { active = false;clearInterval(timer) }
  }, [])

  const clear = () => {
    setPhase('ready')
    setAppointments(fresh())
    setProposal(null)
    setToken(null)
    setCandidate(null)
    setInvitations({})
    setParticipants({})
    setRevision(null)
    setVerified(false)
    setError('')
    setEvents([])
  }

  const report = async () => {
    setBusy('Saving arrival report')
    setError('')
    try {
      if (awsMode) {
        const session = await startAwsDemoSession(apiUrl.trim(), delay)
        setToken(session.token)
        setParticipants(session.participantByAppt)
        setCandidate(session.rawProposalId)
        setAppointments(session.appointments)
        addEvent(`Arrival report stored in DynamoDB: Aarav can arrive at ${arrival.time}.`, 'success')
      } else {
        setAppointments(fresh().map((a, i) => i === 0 ? {
          ...a, availableSlots: delay === 20 ? ['09:20 AM', '09:40 AM'] : [arrival.time], status: 'delayed', delayReason: 'Reported fog travel delay',
        } : a))
        addEvent('Arrival report simulated in browser.')
      }
      setPhase('reported')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save arrival report')
    } finally { setBusy('') }
  }

  const recover = async () => {
    setBusy('Finding safe exchanges')
    setError('')
    try {
      const found = awsMode
        ? token && candidate ? await createAwsProposal(apiUrl.trim(), token, candidate) : null
        : findRecoveryCycle(appointments)
      setProposal(found)
      setInvitations(found?.invitations ?? {})
      if (!found) {
        setPhase('unavailable')
        addEvent('No feasible exchange. Existing bookings remain unchanged.', 'warning')
      } else {
        setPhase('review')
        addEvent(`${found.cycleIds.length}-person cycle found; ${found.recoveredCount} disruption recoverable. Awaiting consent.`, 'success')
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Recovery failed') }
    finally { setBusy('') }
  }

  const decision = async (id: string, accept: boolean) => {
    if (!proposal || phase !== 'review') return
    setBusy('Recording decision')
    setError('')
    try {
      const next = awsMode && token
        ? await sendAwsDecision(apiUrl.trim(), token, proposal.id, participants[id], accept ? 'approved' : 'rejected')
        : { ...proposal, status: accept ? 'pending' as const : 'aborted' as const, consents: { ...proposal.consents, [id]: accept ? 'approved' as const : 'declined' as const } }
      setProposal(next)
      const name = appointments.find(a => a.id === id)?.studentName ?? id
      addEvent(`${name} ${accept ? 'accepted the new slot' : 'declined; no bookings changed'}.`, accept ? 'success' : 'warning')
      if (!accept) setPhase('aborted')
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not record decision') }
    finally { setBusy('') }
  }

  const refreshConsent = async () => {
    if (!proposal || !token || phase !== 'review') return
    setBusy('Refreshing student decisions')
    setError('')
    try {
      const next = await fetchAwsProposal(apiUrl.trim(), token, proposal.id)
      setProposal(next)
      if (next.status === 'aborted') {
        setPhase('aborted')
        addEvent('A student declined via their review link; bookings unchanged.', 'warning')
      } else {
        addEvent(`Read ${next.cycleIds.filter(id => next.consents[id] === 'approved').length} approved decisions from DynamoDB.`, 'success')
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not refresh student decisions') }
    finally { setBusy('') }
  }

  const studentLink = (id: string) => {
    const invite = invitations[participants[id]]
    if (!invite) return null
    return `${window.location.origin}${window.location.pathname}#${new URLSearchParams({ review: invite, api: apiUrl.trim() })}`
  }

  const commit = async () => {
    if (!proposal || !allApproved || phase !== 'review') return
    setBusy('Committing all moves atomically')
    setError('')
    try {
      if (awsMode && token) {
        const ids = appointments.filter(a => a.status === 'delayed').map(a => a.id)
        const result = await commitAwsExchange(apiUrl.trim(), token, proposal.id, ids)
        setAppointments(result.appointments)
        setProposal(result.proposal)
        setRevision(result.revision)
        addEvent(`DynamoDB transaction committed at schedule revision ${result.revision}.`, 'success')
      } else {
        setAppointments(applyAtomicExchange(appointments, proposal))
        setProposal({ ...proposal, status: 'committed' })
        addEvent('Browser-only exchange simulated.', 'success')
      }
      setPhase('committed')
    } catch (e) { setError(e instanceof Error ? e.message : 'Commit failed') }
    finally { setBusy('') }
  }

  const verify = async () => {
    if (!token || !proposal || phase !== 'committed') return
    setBusy('Reading saved records')
    setError('')
    setVerified(false)
    try {
      const saved = await verifyAwsExchange(apiUrl.trim(), token, proposal.id)
      if (saved.proposal.status !== 'committed' ||
        saved.revision !== revision ||
        slotKey(saved.appointments) !== slotKey(appointments) ||
        saved.appointments.some(a => a.status === 'delayed') ||
        new Set(saved.appointments.map(a => a.slotTime)).size !== saved.appointments.length ||
        !saved.proposal.cycleIds.every(id => saved.proposal.consents[id] === 'approved')) {
        throw new Error('Saved records did not match the displayed recovery.')
      }
      setVerified(true)
      addEvent('Independent DynamoDB read-back: committed proposal, unanimous consent, all feasible, unique slots.', 'success')
    } catch (e) { setError(e instanceof Error ? e.message : 'Verification failed') }
    finally { setBusy('') }
  }

  const download = () => {
    if (!proposal || phase !== 'committed') return
    const details = {
      product: 'FogRotate', mode: awsMode ? 'AWS API / demo' : 'browser simulation',
      simulated_arrival_delay_minutes: delay, proposal_id: proposal.id,
      schedule_revision: revision, read_back_verified: verified,
      recovered_appointments: recovered, additional_slots: 0,
      moves: proposal.edges.map(e => ({ student: e.fromName, from: e.fromSlot, to: e.targetSlot, consent: proposal.consents[e.fromId] })),
      schedule: appointments.map(a => ({ student: a.studentName, slot: a.slotTime, status: a.status })),
    }
    const url = URL.createObjectURL(new Blob([JSON.stringify(details, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url; link.download = 'fogrotate-recovery-receipt.json'; link.click()
    setTimeout(() => URL.revokeObjectURL(url), 500)
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand"><div className="brand-icon"><CloudFog size={25} strokeWidth={2}/></div><div><strong>FogRotate</strong><span>Campus scheduling</span></div></div>
          <div className="header-actions"><a className="button secondary" href="?student-portal=1">Student portal</a><a className="button primary" href={`?workspace=1&${new URLSearchParams({api:apiUrl.trim()||'/'})}`}>Manage appointments</a>
            <button className="runtime" onClick={() => setSettings(!settings)} aria-expanded={settings} disabled={!!busy}><Database size={15}/><span>{awsMode ? apiUrl.trim() === '/' ? 'AWS SAM Local' : 'AWS API' : 'Browser simulator'}</span><ChevronDown size={14}/></button>
            <button className="button ghost" onClick={clear} disabled={!!busy}><RotateCcw size={16}/> Reset demo</button>
          </div>
        </div>
        {settings && <div className="settings"><label htmlFor="api-url">Backend endpoint</label><input id="api-url" value={apiUrl} onChange={e => { clear(); setApiUrl(e.target.value) }} disabled={!!busy}/><span>Use / for SAM Local. Leave blank for browser-only simulation.</span></div>}
      </header>
      <main>
        <div className="page-title">
          <div><div className="context">UNIVERSITY ADMIN OFFICE <span>·</span> WINTER MORNING</div><h1>Appointment recovery</h1><p>Keep a fully booked morning moving, even when students are delayed.</p></div>
          <div className="weather-card"><CloudFog size={29}/><div><span>Delhi NCR · {weather?.source === 'open-meteo' ? 'Live weather' : 'Weather context'}</span><strong>{weather ? `${weather.temperatureC}°C  ·  ${weather.visibilityMeters.toLocaleString()} m visibility` : 'Fetching weather…'}</strong><small>{weather?.source === 'simulated' ? 'Fallback example · not live' : 'Context only · travel delay reported by student'}</small></div></div>
        </div>
        <div className="workflow" aria-label="Recovery progress">
          {['Report delay', 'Find exchange', 'Collect consent', 'Confirm recovery'].map((label, i) => <div key={label} className={i === currentStep ? 'step active' : i < currentStep ? 'step done' : 'step'}><span>{i < currentStep || phase === 'committed' ? <Check size={15}/> : i + 1}</span><b>{label}</b>{i < 3 && <ArrowRight className="step-arrow" size={16}/>}</div>)}
        </div>

        <section className="metrics" aria-label="Schedule metrics">
          <article><span>Feasible appointments</span><div className="metric-value">{appointments.length - disrupted}<small> / {appointments.length}</small></div><p>{disrupted ? `${disrupted} student needs help` : 'All students can attend'}</p></article>
          <article><span>Appointments recovered</span><div className="metric-value teal">{recovered}</div><p>{phase === 'committed' ? `${proposal?.cycleIds.length} slots exchanged` : 'Through a safe exchange'}</p></article>
          <article><span>Extra slots added</span><div className="metric-value">{phase === 'committed' ? '0' : '—'}</div><p>{phase === 'committed' ? 'Same booked capacity' : 'Confirmed after recovery'}</p></article>
          <article><span>Consent progress</span><div className="metric-value">{proposal ? approvedCount : '—'}{proposal && <small> / {proposal.cycleIds.length}</small>}</div><p>{phase === 'committed' ? 'Unanimous approval recorded' : 'No involuntary moves'}</p></article>
        </section>
        {error && <div className="notice error" role="alert"><AlertTriangle size={19}/>{error}</div>}
        {busy && <div className="notice progress" role="status"><LoaderCircle size={19} className="spin"/>{busy}…</div>}

        <div className="workspace">
          <div className="left-col">
            <section className="panel report">
              <div className="panel-heading"><div className="icon-tile amber"><CloudFog size={23}/></div><div><h2>Report a travel delay</h2><p>Simulated fog disruption · 180 m visibility</p></div></div>
              <div className="student-report"><div className="avatar amber">AS</div><div><strong>Aarav Sharma</strong><span>Document verification · 09:00 AM booking</span></div></div>
              <div className="field-label">Earliest arrival (reported by student)</div>
              <div className="delay-options" role="group" aria-label="Reported arrival time">
                {delays.map(d => <button key={d.minutes} className={delay === d.minutes ? 'option selected' : 'option'} aria-pressed={delay === d.minutes} disabled={!!busy || phase !== 'ready'} onClick={() => setDelay(d.minutes)}><strong>{d.time}</strong><span>{d.label}</span></button>)}
              </div>
              {phase === 'ready' ? <button className="button primary full" disabled={!!busy} onClick={report}>Report fog delay <ArrowRight size={18}/></button> : <div className="notice compact"><CheckCircle2 size={18}/> Arrival reported: {arrival.time}</div>}
            </section>

            <section className="panel schedule">
              <div className="section-heading"><div><h2>Morning schedule</h2><p>3 booked slots · 20 minutes each · one service desk</p></div><span className="pill">Fully booked</span></div>
              <div className="schedule-list">
                {[...appointments].sort((a,b) => a.slotTime.localeCompare(b.slotTime)).map(a => {
                  const move = proposal?.edges.find(e => e.fromId === a.id)
                  return <div className={`booking ${a.status}`} key={a.id}>
                    <div className="slot-time">{a.slotTime.replace(' AM','')}<small>AM</small></div>
                    <div className="booking-details"><div className="booking-name">{a.studentName} {a.status === 'recovered' && <CheckCircle2 size={15}/>}</div><p>{a.purpose}</p><div className="availability">Can attend: {a.availableSlots.join(' · ')}</div>{move && phase === 'committed' && <div className="moved-from">Previously {move.fromSlot}</div>}</div>
                    <span className={`status ${a.status}`}>{a.status === 'delayed' ? 'Delayed' : a.status === 'rescheduled' ? 'Moved' : a.status === 'recovered' ? 'Recovered' : 'Booked'}</span>
                  </div>
                })}
              </div>
            </section>
          </div>

          <div className="right-col">
            <section className="panel recovery">
              <div className="section-heading"><div><h2>Recovery plan</h2><p>Find a feasible cycle without opening a new slot.</p></div><GitBranch size={22} className="subtle"/></div>
              {phase === 'ready' && <div className="empty"><div className="empty-icon"><GitBranch size={33}/></div><h3>Ready for a disruption</h3><p>Report Aarav’s delayed arrival to start a recovery plan. Existing bookings are never moved without consent.</p></div>}
              {phase === 'reported' && <div className="empty"><div className="empty-icon"><GitBranch size={33}/></div><h3>One appointment at risk</h3><p>Search the availability windows for a two- or three-person exchange.</p><button className="button primary" disabled={!!busy} onClick={recover}>Find safe exchange <ArrowRight size={17}/></button></div>}
              {phase === 'unavailable' && <div className="empty"><div className="empty-icon warn"><AlertTriangle size={32}/></div><h3>No safe exchange found</h3><p>Aarav arrives after the last compatible slot. Keep existing bookings and refer him to the office for a new appointment.</p><div className="notice warning"><ShieldCheck size={18}/> No appointments modified.</div><button className="button secondary" onClick={clear} disabled={!!busy}>Try another arrival time</button></div>}
              {proposal && <><div className={`plan-banner ${phase === 'committed' ? 'success' : phase === 'aborted' ? 'warning' : ''}`}><div><strong>{phase === 'committed' ? 'Recovery complete' : phase === 'aborted' ? 'Exchange cancelled safely' : `${proposal.cycleIds.length}-person exchange found`}</strong><span>{phase === 'committed' ? 'All moves saved together' : phase === 'aborted' ? 'A participant declined; bookings preserved' : `Recover ${proposal.recoveredCount} appointment · preserve all booked slots`}</span></div>{phase === 'committed' ? <CheckCircle2 size={23}/> : <ShieldCheck size={23}/>}</div>
              <CycleGraph appointments={appointments} proposal={proposal}/>
              <div className="plan-note">{proposal.cycleIds.length === 3 ? 'Why three? Aarav can take Kabir’s slot, but Kabir cannot take Aarav’s. Diya closes the loop.' : 'A direct swap is feasible for both participants.'}</div>
              </>}
              {phase === 'aborted' && <button className="button secondary full" onClick={clear} disabled={!!busy}>Start a new scenario</button>}
            </section>
            {proposal && (phase === 'review' || phase === 'committed' || phase === 'aborted') && <section className="panel consent">
              <div className="section-heading"><div><h2>Student consent</h2><p>Open a student's private review link, or use the demo shortcuts.</p></div><span className="pill">{approvedCount}/{proposal.cycleIds.length} approved</span></div>
              {phase === 'review' && awsMode && Object.keys(invitations).length > 0 && <div className="review-tools"><span>Separate student tabs · participant-scoped invites</span><button className="button secondary" disabled={!!busy} onClick={refreshConsent}>Refresh consent</button></div>}
              <div className="consent-list">{proposal.edges.map(e => <div key={e.fromId} className="consent-row"><div><strong>{e.fromName}</strong><div className="swap-time">{e.fromSlot}<ArrowRight size={15}/><b>{e.targetSlot}</b></div>{phase === 'review' && studentLink(e.fromId) && proposal.consents[e.fromId] === 'pending' && <a className="student-link" href={studentLink(e.fromId)!} target="_blank" rel="noopener noreferrer">Open student review ↗</a>}</div>{phase === 'review' && proposal.consents[e.fromId] === 'pending' ? <div className="decisions"><button className="button reject" disabled={!!busy} onClick={() => decision(e.fromId, false)} aria-label={`Decline as ${e.fromName}`}>Decline</button><button className="button approve" disabled={!!busy} onClick={() => decision(e.fromId, true)} aria-label={`Approve as ${e.fromName}`}>Approve</button></div> : <span className={`status ${proposal.consents[e.fromId] === 'approved' ? 'recovered' : proposal.consents[e.fromId] === 'declined' ? 'delayed' : 'scheduled'}`}>{proposal.consents[e.fromId]}</span>}</div>)}</div>
              {phase === 'review' && <p className="demo-shortcut">Approve / Decline buttons are administrator demo shortcuts.</p>}
              {phase === 'review' && <button className="button primary full" disabled={!!busy || !allApproved} onClick={commit}>{allApproved ? <ShieldCheck size={18}/> : <LockKeyhole size={17}/>} {allApproved ? 'Commit atomic exchange' : 'Waiting for all students to approve'}</button>}
              {phase === 'committed' && <div className="notice success"><CheckCircle2 size={20}/> {beforeDisrupted} disruption resolved. {proposal.cycleIds.length} moves completed. No extra slots.</div>}
              {phase === 'aborted' && <div className="notice warning"><XCircle size={20}/> All original bookings preserved.</div>}
            </section>}
          </div>
        </div>

        {phase === 'committed' && proposal && <section className="panel receipt">
          <div className="section-heading"><div><h2>Recovery receipt</h2><p>{awsMode ? 'Server-confirmed transaction · read back the saved records for independent verification.' : 'Browser simulation · no database transaction was performed.'}</p></div><ShieldCheck size={25} className="subtle"/></div>
          <div className="receipt-details"><div><span>Proposal ID</span><code title={proposal.id}>{proposal.id.slice(0, 16)}…</code></div><div><span>Schedule revision</span><strong>{revision ?? 'Simulation'}</strong></div><div><span>Duplicate slot times</span><strong>{appointments.length - new Set(appointments.map(a => a.slotTime)).size}</strong></div><div><span>Saved-record verification</span><strong className={verified ? 'teal' : ''}>{verified ? 'Verified' : awsMode ? 'Not yet checked' : 'Not applicable'}</strong></div></div>
          <div className="receipt-buttons">{awsMode && <button className="button primary" disabled={!!busy} onClick={verify}><Database size={17}/> {verified ? 'Verify again' : 'Verify saved schedule'}</button>}<button className="button secondary" onClick={download}><Download size={17}/> Download receipt</button></div>
        </section>}

        <section className="panel activity"><div className="section-heading"><div><h2>Activity & audit trail</h2><p>Events from this demo session</p></div><span className="pill">{awsMode ? 'Lambda + DynamoDB' : 'Browser only'}</span></div>
          {events.length === 0 ? <p className="no-events">No changes yet. Report a delay to begin.</p> : <div className="event-list">{events.map((e,i) => <div key={i}><span className={`dot ${e.kind}`}/><time>{e.time}</time><span>{e.message}</span></div>)}</div>}
        </section>
        
      </main>
    </div>
  )
}
