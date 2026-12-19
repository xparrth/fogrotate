import { useEffect, useState } from 'react'
import { CloudFog, Database, Plus, RefreshCw, ShieldCheck, Trash2, Users, GitBranch } from 'lucide-react'
import { api, displayTime, isDelayed, ist, label, linkFor, localDateTime, newId, sampleSchedule, tomorrowAt } from '../workspaceApi'
import type { Booking, ProposalRecord, Recommendation, Slot, WorkspaceData } from '../workspaceApi'
import type { Appointment, ExchangeProposal } from '../types'
import { CycleGraph } from './CycleGraph'
type Admin = { token: string; bookingToken: string }
type Draft = { name: string; service: string; desk: string; booked: string; earliest: string; latest: string; duration: number; allow: boolean }
const blank=():Draft=>({name:'',service:'verification',desk:'Desk 1',booked:tomorrowAt(),earliest:tomorrowAt(),latest:tomorrowAt(),duration:20,allow:true})
const toDraft=(a:Booking):Draft=>({name:label(a),service:a.slot.service_id,desk:a.slot.resource_id,booked:localDateTime(a.slot.starts_at),earliest:localDateTime(a.earliest_start),latest:localDateTime(a.latest_start),duration:a.slot.duration_minutes,allow:a.allow_exchange})
export function Workspace({base}:{base:string}) {
  const [session,setSession]=useState<Admin|null>(()=>{try{return JSON.parse(sessionStorage.getItem('fogrotate-workspace:'+base)??'null')}catch{return null}})
  const [data,setData]=useState<WorkspaceData|null>(null)
  const [draft,setDraft]=useState<Draft>(blank)
  const [editing,setEditing]=useState<Booking|null>(null)
  const [assigning,setAssigning]=useState<Slot|null>(null)
  const [createOpen,setCreateOpen]=useState(false)
  const [proposal,setProposal]=useState<ProposalRecord|null>(null)
  const [invites,setInvites]=useState<Record<string,string>>({})
  const [personalLink,setPersonalLink]=useState('')
  const [busy,setBusy]=useState('')
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  const [filter,setFilter]=useState('')
  const [verified,setVerified]=useState(false)
  const [showAll,setShowAll]=useState(false)
  const [sampleCount,setSampleCount]=useState(30)
  const [sampleCycle,setSampleCycle]=useState(10)
  const [sampleOpen,setSampleOpen]=useState(3)
  const key='fogrotate-workspace:'+base
  const clearPlan=()=>{setProposal(null);setInvites({});setVerified(false)}
  const refreshData=async(token:string)=>api<WorkspaceData>(base,'session',token)
  useEffect(()=>{
    if(!session)return
    let active=true
    refreshData(session.token).then(r=>{if(active)setData(r)}).catch(e=>{if(active)setError(e.message)})
    return()=>{active=false}
  // The session token determines the workspace; this effect is intentionally tied to it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[session,base])
  const run=async(name:string,fn:()=>Promise<void>)=>{setBusy(name);setError('');setMessage('');try{await fn()}catch(e){setError((e as Error).message)}finally{setBusy('')}}
  const newWorkspace=()=>run('Creating workspace',async()=>{
    const r=await api<WorkspaceData & {session_token:string;booking_token:string}>(base,'sessions',undefined,{workspace:true})
    const next={token:r.session_token,bookingToken:r.booking_token}
    sessionStorage.setItem(key,JSON.stringify(next));setSession(next);setData(r);clearPlan();setPersonalLink('');setEditing(null);setAssigning(null);setDraft(blank())
    setCreateOpen(false);setMessage('Schedule created.')
  })
  const refresh=()=>run('Refreshing schedule',async()=>{if(!session)return;const r=await refreshData(session.token);if(data?.revision!==r.revision){clearPlan();setPersonalLink('');setEditing(null);setAssigning(null);setDraft(blank())}setData(r);setMessage('Schedule refreshed.')})
  const save=async(appointments:Booking[],available_slots:Slot[])=>{
    if(!session||!data)throw Error('Create a workspace first')
    const r=await api<WorkspaceData>(base,'schedule',session.token,{revision:data.revision,appointments,available_slots})
    setData(r);clearPlan();setPersonalLink('');setEditing(null);setAssigning(null);setDraft(blank())
    setMessage('Schedule saved.')
  }
  const modify=(k:string,v:string|number|boolean)=>setDraft(d=>({...d,[k]:v}))
  const submit=(e:React.FormEvent)=>{
    e.preventDefault()
    if(!data)return
    void run('Saving appointment',async()=>{
      const slot:Slot=assigning??{slot_id:editing?.slot.slot_id??newId(),service_id:draft.service.trim(),resource_id:draft.desk.trim(),starts_at:ist(draft.booked),duration_minutes:draft.duration}
      if(!slot.service_id||!slot.resource_id)throw Error('Service and desk are required.')
      if(createOpen&&!editing){await save(data.schedule.appointments,[...data.schedule.available_slots,slot]);return}
      const row:Booking={appointment_id:editing?.appointment_id??newId(),participant_id:editing?.participant_id??newId(),student_name:draft.name.trim(),slot,earliest_start:ist(draft.earliest),latest_start:ist(draft.latest),allow_exchange:draft.allow,version:editing?.version??0}
      if(!row.student_name)throw Error('Student name is required.')
      await save([...data.schedule.appointments.filter(a=>a.appointment_id!==row.appointment_id),row],data.schedule.available_slots.filter(s=>s.slot_id!==assigning?.slot_id))
    })
  }
  const loadSample=()=>{if(!data)return;if((data.schedule.appointments.length||data.schedule.available_slots.length)&&!window.confirm('Replace this schedule with sample bookings?'))return;void run('Loading sample schedule',()=>{const sample=sampleSchedule(sampleCount,sampleCycle,sampleOpen);return save(sample.appointments,sample.available_slots)})}
  const cancel=(a:Booking)=>{if(!data||!window.confirm(`Cancel ${label(a)}’s booking and return the slot to the open inventory?`))return;void run('Cancelling booking',()=>save(data.schedule.appointments.filter(x=>x.appointment_id!==a.appointment_id),[...data.schedule.available_slots,a.slot]))}
  const generateLink=(a:Booking)=>run('Creating private student link',async()=>{
    if(!data||!session)return
    const r=await api<WorkspaceData & {access_token:string}>(base,'student-link',session.token,{participant_id:a.participant_id,revision:data.revision})
    clearPlan();setData(r);setPersonalLink(linkFor('student',r.access_token,base));setMessage(`Private student access link created for ${label(a)}.`)
  })
  const startProposal=(r:Recommendation)=>run('Creating recovery proposal',async()=>{
    if(!session)return
    let p:ProposalRecord
    try { p=await api<ProposalRecord>(base,'proposals',session.token,{proposal_id:r.proposal_id}) }
    catch (e) {
      // A proposal may already exist after returning from a student tab or refresh.
      try { p=await api<ProposalRecord>(base,`proposal?proposal_id=${r.proposal_id}`,session.token) }
      catch { throw e }
    }
    const inviteKey=key+':invite:'+r.proposal_id
    if(p.invitations)sessionStorage.setItem(inviteKey,JSON.stringify(p.invitations))
    const savedInvites:Record<string,string>=JSON.parse(sessionStorage.getItem(inviteKey)??'{}')
    setProposal(p);setInvites(p.invitations??savedInvites);setVerified(false)
  })
  const updateConsent=()=>run('Reading student decisions',async()=>{
    if(!session||!proposal)return
    setProposal(await api<ProposalRecord>(base,`proposal?proposal_id=${proposal.proposal.proposal_id}`,session.token))
  })
  const act=(participant_id:string,decision:'approved'|'rejected')=>run('Recording demo decision',async()=>{
    if(!session||!proposal)return
    setProposal(await api<ProposalRecord>(base,'decisions',session.token,{proposal_id:proposal.proposal.proposal_id,participant_id,decision}))
  })
  const commit=()=>run('Committing atomic exchange',async()=>{
    if(!session||!proposal)return
    const r=await api<WorkspaceData & {exchange:ProposalRecord}>(base,'commit',session.token,{proposal_id:proposal.proposal.proposal_id})
    setData(r);setProposal(r.exchange);setVerified(false);sessionStorage.removeItem(key+':invite:'+proposal.proposal.proposal_id);setMessage(`Exchange committed. ${r.disrupted_count} unresolved booking(s) remain.`)
  })
  const verify=()=>run('Verifying database records',async()=>{
    if(!session||!proposal||!data)return
    const [s,p]=await Promise.all([refreshData(session.token),api<ProposalRecord>(base,`proposal?proposal_id=${proposal.proposal.proposal_id}`,session.token)])
    if(s.revision!==data.revision||p.status!=='committed'||p.proposal.moves.some(m=>s.schedule.appointments.find(a=>a.appointment_id===m.appointment_id)?.slot.slot_id!==m.to_slot_id)||Object.values(p.decisions).some(d=>d!=='approved')||new Set(s.schedule.appointments.map(a=>a.slot.slot_id)).size!==s.schedule.appointments.length)throw Error('Saved records differ; refresh the workspace.')
    setVerified(true);setMessage('Verified saved schedule, moved slot IDs and unanimous consent.')
  })
  const rows=data?.schedule.appointments??[]
  const open=data?.schedule.available_slots??[]
  const names=new Map(rows.map(a=>[a.participant_id,label(a)]))
  const graphTime=(iso:string)=>new Date(iso).toLocaleTimeString("en-IN",{timeZone:"Asia/Kolkata",hour:"2-digit",minute:"2-digit",hour12:true}).toUpperCase()
  const graphAppointments:Appointment[]=rows.map(a=>({id:a.appointment_id,studentName:label(a),rollNumber:a.participant_id,purpose:a.slot.service_id,slotTime:graphTime(a.slot.starts_at),availableSlots:[],status:isDelayed(a)?'delayed':'scheduled'}))
  const graph:ExchangeProposal|null=proposal?{
    id:proposal.proposal.proposal_id,cycleIds:proposal.proposal.cycle,recoveredCount:proposal.proposal.recovered_count,createdAt:'',
    status:proposal.status==='committed'?'committed':proposal.status==='rejected'?'aborted':'pending',
    consents:Object.fromEntries(proposal.proposal.moves.map(m=>[m.appointment_id,proposal.decisions[m.participant_id]==='rejected'?'declined':proposal.decisions[m.participant_id]==='approved'?'approved':'pending'])),
    edges:proposal.proposal.moves.map(m=>{const target=proposal.proposal.moves.find(x=>x.from_slot_id===m.to_slot_id)!;return {fromId:m.appointment_id,toId:target.appointment_id,fromName:names.get(m.participant_id)??m.participant_id,toName:names.get(target.participant_id)??target.participant_id,fromSlot:graphTime(m.from_start),targetSlot:graphTime(m.to_start)}})
  }:null
  const filtered=rows.filter(a=>`${label(a)} ${a.slot.resource_id} ${a.slot.service_id}`.toLowerCase().includes(filter.toLowerCase()))
  const visible=showAll?filtered:filtered.slice(0,12)
  const active=!!proposal&&(proposal.status==='pending'||proposal.status==='approved')
  return <div className="app"><header className="topbar"><div className="topbar-inner"><div className="brand"><div className="brand-icon"><CloudFog size={25}/></div><div><strong>FogRotate</strong><span>Office scheduling</span></div></div><div className="header-actions"><span className="runtime"><Database size={16}/> AWS API</span><a className="button secondary" href={window.location.pathname}>Quick demo</a></div></div></header>
    <main>
      <div className="page-title"><div><h1>Appointments</h1></div></div>
      {error&&<div role="alert" className="notice error">{error}</div>}{message&&<div className="notice success">{message}</div>}{busy&&<div className="notice progress">{busy}…</div>}
      {!data ? <section className="panel"><h2>Create your schedule</h2><button className="button primary" disabled={!!busy} onClick={newWorkspace}>Create schedule</button>{session&&<button className="button secondary" disabled={!!busy} onClick={refresh}>Retry</button>}</section> :
      <>
      <section className="metrics"><article><span>Booked students</span><div className="metric-value">{rows.length}</div></article><article><span>Open slots</span><div className="metric-value">{open.length}</div></article><article><span>Disrupted bookings</span><div className="metric-value">{data.disrupted_count}</div><p>{rows.length-data.disrupted_count} feasible</p></article><article><span>Ranked cycles</span><div className="metric-value teal">{data.proposal_count??data.recommendations.length}</div></article></section>
      <section className="panel workspace-toolbar"><div className="section-heading"><div><h2>Shared schedule</h2></div><Users className="subtle"/></div><div className="toolbar-actions"><button className="button secondary" onClick={refresh} disabled={!!busy}><RefreshCw size={15}/> Refresh</button><a className="button primary" href={linkFor('booking',session!.bookingToken,base)} target="_blank" rel="noopener noreferrer">Student booking portal ↗</a><label className="inline-field">Sample size <input type="number" min="2" value={sampleCount} onChange={e=>{const count=Number(e.target.value);setSampleCount(count);if(sampleCycle>count)setSampleCycle(Math.max(2,count))}}/></label><label className="inline-field">Exchange size <input type="number" min="2" max={sampleCount} value={sampleCycle} onChange={e=>setSampleCycle(Number(e.target.value))}/></label><label className="inline-field">Open slots <input type="number" min="0" value={sampleOpen} onChange={e=>setSampleOpen(Number(e.target.value))}/></label><button className="button secondary" disabled={!!busy||active} onClick={loadSample}>Load sample schedule</button><button className="button secondary" disabled={!!busy} onClick={()=>{if(window.confirm('Create a new empty schedule?'))void newWorkspace()}}>New schedule</button></div></section>
      <div className="workspace-grid">
      <section className="panel">
        <div className="section-heading"><div><h2>{editing?'Edit booking':assigning?'Assign student':createOpen?'Publish open slot':'Create booking'}</h2><p>All times are India time (IST).</p></div><Plus className="subtle"/></div>
        {!editing&&<div className="toolbar-actions"><button className={createOpen?'button secondary':'button primary'} onClick={()=>setCreateOpen(false)}>Book student</button><button className={createOpen?'button primary':'button secondary'} onClick={()=>{setCreateOpen(true);setAssigning(null);setDraft(blank())}}>Open slot</button></div>}
        <form className="workspace-form" onSubmit={submit}>
          {(!createOpen||editing)&&<label>Student name<input required maxLength={80} value={draft.name} onChange={e=>modify('name',e.target.value)}/></label>}
          <div className="form-columns"><label>Service<input disabled={!!assigning} required value={draft.service} onChange={e=>modify('service',e.target.value)}/></label><label>Desk / resource<input disabled={!!assigning} required value={draft.desk} onChange={e=>modify('desk',e.target.value)}/></label></div>
          <div className="form-columns"><label>Booked time<input disabled={!!assigning} required type="datetime-local" value={draft.booked} onChange={e=>{const v=e.target.value;setDraft(d=>({...d,booked:v,...(!editing?{earliest:v,latest:v}:{})}))}}/></label><label>Duration (min)<input disabled={!!assigning} required type="number" min="1" max="240" value={draft.duration} onChange={e=>modify('duration',Number(e.target.value))}/></label></div>
          {(!createOpen||editing)&&<><div className="form-columns"><label>Earliest available<input required type="datetime-local" value={draft.earliest} onChange={e=>modify('earliest',e.target.value)}/></label><label>Latest available<input required type="datetime-local" value={draft.latest} onChange={e=>modify('latest',e.target.value)}/></label></div><label className="checkbox"><input type="checkbox" checked={draft.allow} onChange={e=>modify('allow',e.target.checked)}/> Consider for exchange</label></>}
          <button className="button primary full" disabled={!!busy||active}>{editing?'Save changes':createOpen?'Publish open slot':'Add booking'}</button>
          {(editing||assigning)&&<button type="button" className="button secondary full" onClick={()=>{setEditing(null);setAssigning(null);setDraft(blank())}}>Cancel edit</button>}
        </form>
        {personalLink&&<div className="notice compact"><a target="_blank" rel="noopener noreferrer" href={personalLink}>Open generated private student portal ↗</a></div>}
      </section>
      <section className="panel">
        <div className="section-heading"><div><h2>Recovery recommendations</h2></div><GitBranch className="subtle"/></div>
        {!proposal ? <>{data.recommendations.length===0?<div className="notice compact">{data.disrupted_count?'No safe future exchange found. Existing bookings remain unchanged.':'No disruptions to recover.'}</div>:<div className="recommendation-list">{data.recommendations.map(r=><div key={r.proposal_id} className="consent-row"><div><strong>{r.moves.length}-person exchange</strong><div className="swap-time">{r.recovered_count} recovered · {r.moves.map(m=>names.get(m.participant_id)).join(' → ')}</div></div><button className="button primary" disabled={!!busy} onClick={()=>startProposal(r)}>Review</button></div>)}</div>}</>:
        <><div className="plan-banner"><strong>{proposal.status==='committed'?'Atomic exchange committed':proposal.status==='rejected'?'Exchange declined; bookings unchanged':proposal.status==='approved'?'All students approved':'Awaiting student consent'}</strong><ShieldCheck size={21}/></div>
        {graph&&<CycleGraph appointments={graphAppointments} proposal={graph}/>}
        <div className="review-tools"><span>Open each participant’s scoped review link.</span><button className="button secondary" disabled={!!busy} onClick={updateConsent}>Refresh consent</button></div>
        {proposal.proposal.moves.map(m=><div className="consent-row" key={m.appointment_id}><div><strong>{names.get(m.participant_id)}</strong><div className="swap-time">{displayTime(m.from_start)} → {displayTime(m.to_start)}</div>{active&&invites[m.participant_id]&&<a className="student-link" href={linkFor('review',invites[m.participant_id],base)} target="_blank" rel="noopener noreferrer">Open student review ↗</a>}</div><span className="status">{proposal.decisions[m.participant_id]}</span>{active&&proposal.decisions[m.participant_id]==='pending'&&<div className="decisions"><button className="button reject" disabled={!!busy} onClick={()=>act(m.participant_id,'rejected')}>Decline</button><button className="button approve" disabled={!!busy} onClick={()=>act(m.participant_id,'approved')}>Approve</button></div>}</div>)}
        {active&&<><p className="demo-shortcut">Demo approvals</p><button className="button primary full" disabled={!!busy||proposal.status!=='approved'} onClick={commit}>Commit all moves atomically</button></>}
        {proposal.status==='committed'&&<button className="button primary full" onClick={verify} disabled={!!busy}>{verified?'Verified — read again':'Verify saved records'}</button>}
        <button className="button secondary full" onClick={()=>{clearPlan();void refresh()}} disabled={!!busy}>Back to recommendations</button>
        </>}
      </section>
      </div>
      <section className="panel workspace-toolbar"><div className="section-heading"><div><h2>Booked appointments ({rows.length})</h2></div><input className="search-input" placeholder="Search student, desk or service" value={filter} onChange={e=>setFilter(e.target.value)}/></div>
        <div className="table-scroll"><table className="workspace-table"><thead><tr><th>Student</th><th>Service / resource</th><th>Booked</th><th>Availability (IST)</th><th>Status</th><th>Manage</th></tr></thead><tbody>{visible.map(a=><tr key={a.appointment_id}><td><strong>{label(a)}</strong></td><td>{a.slot.service_id}<br/><small>{a.slot.resource_id}</small></td><td>{displayTime(a.slot.starts_at)}</td><td>{displayTime(a.earliest_start)} – {displayTime(a.latest_start)}</td><td><span className={`status ${isDelayed(a)?'delayed':'scheduled'}`}>{isDelayed(a)?'Delayed':'Booked'}</span></td><td><div className="table-actions"><button className="button secondary" disabled={!!busy||active} onClick={()=>{setEditing(a);setAssigning(null);setDraft(toDraft(a));setCreateOpen(false);window.scrollTo({top:0,behavior:'smooth'})}}>Edit</button><button className="button secondary" disabled={!!busy||active} onClick={()=>generateLink(a)}>Student link</button><button className="button reject" title="Cancel booking" aria-label={`Cancel ${label(a)}`} disabled={!!busy||active} onClick={()=>cancel(a)}><Trash2 size={15}/></button></div></td></tr>)}</tbody></table></div>
        {filtered.length>12&&<button className="button secondary" onClick={()=>setShowAll(!showAll)}>{showAll?'Show first 12':`Show all ${filtered.length}`}</button>}
        {rows.length===0&&<p>No appointments yet. Add a booking or publish an open slot.</p>}
      </section>
      <section className="panel workspace-toolbar"><div className="section-heading"><div><h2>Open slots ({open.length})</h2></div></div>
      <div className="open-slot-grid">{open.map(s=><div className="consent-row" key={s.slot_id}><div><strong>{displayTime(s.starts_at)}</strong><div className="swap-time">{s.service_id} · {s.resource_id}</div></div><button className="button secondary" disabled={!!busy||active} onClick={()=>{setEditing(null);setAssigning(s);setCreateOpen(false);const t=localDateTime(s.starts_at);setDraft({...blank(),service:s.service_id,desk:s.resource_id,booked:t,earliest:t,latest:t,duration:s.duration_minutes});window.scrollTo({top:0,behavior:'smooth'})}}>Assign student</button><button className="button reject" disabled={!!busy||active} onClick={()=>{if(window.confirm('Remove this open slot?'))void run('Removing open slot',()=>save(rows,open.filter(x=>x.slot_id!==s.slot_id)))}}>Remove</button></div>)}</div>{!open.length&&<p>No open slots. Publish one in the form above.</p>}</section>
      </>}
      
    </main></div>
}
