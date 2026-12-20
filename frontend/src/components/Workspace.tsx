import { useEffect, useState } from 'react'
import { CloudFog, Database, Plus, RefreshCw, ShieldCheck, Trash2, Users, GitBranch } from 'lucide-react'
import { api, displayTime, isDelayed, ist, label, linkFor, localDateTime, newId, sampleSchedule, tomorrowAt } from '../workspaceApi'
import type { Booking, ProposalRecord, Recommendation, Slot, WorkspaceData } from '../workspaceApi'
import type { Appointment, ExchangeProposal } from '../types'
import { CycleGraph } from './CycleGraph'
import { OptimizationPanel } from './OptimizationPanel'
import { parseBookingCsv } from '../bookingCsv'
import { FogMonitor, RouteFields } from './FogMonitor'
import type { TravelProfile } from '../fogWeather'
type Admin = { token: string; bookingToken: string }
type Draft = { name: string; studentId: string; route: TravelProfile; service: string; desk: string; booked: string; earliest: string; latest: string; duration: number; allow: boolean; priority: number; maxShift: number }
const blank=():Draft=>({name:'',studentId:'',route:{travel_zone:null,travel_via:null,travel_destination:null,travel_minutes:60},service:'verification',desk:'Desk 1',booked:tomorrowAt(),earliest:tomorrowAt(),latest:tomorrowAt(),duration:20,allow:true,priority:1,maxShift:0})
const toDraft=(a:Booking):Draft=>({name:label(a),studentId:a.student_id??'',route:{travel_zone:a.travel_zone??null,travel_via:a.travel_via??null,travel_destination:a.travel_destination??null,travel_minutes:a.travel_minutes??60},service:a.slot.service_id,desk:a.slot.resource_id,booked:localDateTime(a.slot.starts_at),earliest:localDateTime(a.earliest_start),latest:localDateTime(a.latest_start),duration:a.slot.duration_minutes,allow:a.allow_exchange,priority:a.priority??1,maxShift:a.max_shift_minutes??0})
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
  const [busy,setBusy]=useState(session?'Loading schedule':'')
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  const [filter,setFilter]=useState('')
  const [verified,setVerified]=useState(false)
  const [page,setPage]=useState(0)
  const [history,setHistory]=useState<ProposalRecord[]>([])
  const [historyOpen,setHistoryOpen]=useState(false)
  const [historyNext,setHistoryNext]=useState<number|null>(null)
  const [clock,setClock]=useState(Date.now)
  useEffect(()=>{const ticker=setInterval(()=>setClock(Date.now()),30000);return()=>clearInterval(ticker)},[])
  const [restoring,setRestoring]=useState(false)
  const [restoreKey,setRestoreKey]=useState('')
  const [repeatCount,setRepeatCount]=useState(1)
  const [sampleCount,setSampleCount]=useState(30)
  const [sampleCycle,setSampleCycle]=useState(10)
  const [sampleOpen,setSampleOpen]=useState(3)
  const key='fogrotate-workspace:'+base
  const clearPlan=()=>{setProposal(null);setInvites({});setVerified(false)}
  const refreshData=async(token:string)=>api<WorkspaceData>(base,'session',token)
  useEffect(()=>{
    if(!session)return
    let active=true
    refreshData(session.token).then(r=>{if(active)setData(r)}).catch(e=>{if(active)setError(e.message)}).finally(()=>{if(active)setBusy('')})
    return()=>{active=false}
  // The session token determines the workspace; this effect is intentionally tied to it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[session,base])
  const run=async(name:string,fn:()=>Promise<void>)=>{setBusy(name);setError('');setMessage('');try{await fn()}catch(e){setError((e as Error).message)}finally{setBusy('')}}
  const newWorkspace=()=>run('Creating workspace',async()=>{
    const r=await api<WorkspaceData & {session_token:string;booking_token:string}>(base,'sessions',undefined,{workspace:true})
    const next={token:r.session_token,bookingToken:r.booking_token}
    sessionStorage.setItem(key,JSON.stringify(next));setSession(next);setData(r);clearPlan();setPersonalLink('');setEditing(null);setAssigning(null);setDraft(blank())
    setCreateOpen(false);setHistory([]);setHistoryOpen(false);setHistoryNext(null);setMessage('Schedule created.')
  })
  const restore=()=>run('Restoring schedule',async()=>{
    const candidate=JSON.parse(restoreKey) as Admin
    if(typeof candidate.token!=='string'||typeof candidate.bookingToken!=='string')throw Error('Invalid recovery key.')
    const r=await refreshData(candidate.token)
    await api(base,'booking',candidate.bookingToken)
    sessionStorage.setItem(key,JSON.stringify(candidate));setSession(candidate);setData(r);setRestoring(false);setRestoreKey('');clearPlan();setHistory([]);setHistoryOpen(false);setHistoryNext(null);setEditing(null);setAssigning(null);setPersonalLink('')
  })
  const exportKey=()=>{if(!session||!window.confirm('This recovery file grants office access. Keep it private. Download?'))return;const url=URL.createObjectURL(new Blob([JSON.stringify(session)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='fogrotate-private-recovery-key.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),500)}
  const exportSchedule=()=>{if(!data)return;const url=URL.createObjectURL(new Blob([JSON.stringify(data.schedule,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='fogrotate-schedule.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),500)}
  const rotateBooking=()=>run('Replacing booking link',async()=>{
    if(!session||!data||!window.confirm('Replace the booking link? Previously shared booking links will stop working.'))return
    const r=await api<WorkspaceData & {booking_token:string}>(base,'booking-link',session.token,{revision:data.revision})
    const next={...session,bookingToken:r.booking_token};sessionStorage.setItem(key,JSON.stringify(next));setSession(next);setData(r);setMessage('Booking link replaced.')
  })
  const refresh=()=>run('Refreshing schedule',async()=>{if(!session)return;const r=await refreshData(session.token);if(data?.revision!==r.revision){setVerified(false);if(!editing&&!assigning)setPersonalLink('')}setData(r);if(proposal)setProposal(await api<ProposalRecord>(base,`proposal?proposal_id=${proposal.proposal.proposal_id}`,session.token));setMessage('Schedule refreshed.')})
  const activeProposalId=proposal?.proposal.proposal_id
  useEffect(()=>{
    if(!session || busy || editing || assigning)return
    let alive=true
    const sync=async()=>{
      try{const r=await api<WorkspaceData>(base,`session?offset=${data?.recommendations_offset??0}`,session.token)
      if(alive){setData(r);if(r.revision!==data?.revision)setVerified(false)}
      if(activeProposalId){const p=await api<ProposalRecord>(base,`proposal?proposal_id=${activeProposalId}`,session.token);if(alive)setProposal(p)}
      }catch{/* Explicit refresh displays connection errors. */}
    }
    window.addEventListener('focus',sync)
    const interval=window.setInterval(sync,15000)
    return()=>{alive=false;window.removeEventListener('focus',sync);clearInterval(interval)}
  },[session,busy,editing,assigning,base,data?.revision,data?.recommendations_offset,activeProposalId])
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
      if(editing&&data.schedule.appointments.find(a=>a.appointment_id===editing.appointment_id)?.version!==editing.version)throw Error('Booking changed. Cancel edit and reopen it.')
      const slot:Slot=assigning??{slot_id:editing?.slot.slot_id??newId(),service_id:draft.service.trim(),resource_id:draft.desk.trim(),starts_at:ist(draft.booked),duration_minutes:draft.duration}
      if(!slot.service_id||!slot.resource_id)throw Error('Service and desk are required.')
      if(createOpen&&!editing){if(!Number.isInteger(repeatCount)||repeatCount<1||repeatCount>60)throw Error('Choose 1–60 slots per batch.');const batch=Array.from({length:repeatCount},(_,i)=>({...slot,slot_id:i===0?slot.slot_id:newId(),starts_at:new Date(Date.parse(slot.starts_at)+i*slot.duration_minutes*60000).toISOString()}));await save(data.schedule.appointments,[...data.schedule.available_slots,...batch]);return}
      const row:Booking={appointment_id:editing?.appointment_id??newId(),participant_id:editing?.participant_id??newId(),student_name:draft.name.trim(),student_id:draft.studentId.trim()||null,...draft.route,slot,earliest_start:ist(draft.earliest),latest_start:ist(draft.latest),allow_exchange:draft.allow,priority:draft.priority,max_shift_minutes:draft.maxShift||null,move_count:editing?.move_count??0,version:editing?.version??0}
      if(!row.student_name)throw Error('Student name is required.')
      await save([...data.schedule.appointments.filter(a=>a.appointment_id!==row.appointment_id),row],data.schedule.available_slots.filter(s=>s.slot_id!==assigning?.slot_id))
    })
  }
  const loadSample=()=>{if(!data)return;if((data.schedule.appointments.length||data.schedule.available_slots.length)&&!window.confirm('Replace this schedule with sample bookings?'))return;void run('Loading sample schedule',()=>{const sample=sampleSchedule(sampleCount,sampleCycle,sampleOpen);return save(sample.appointments,sample.available_slots)})}
  const cancel=(a:Booking)=>{if(!data||!window.confirm(`Cancel ${label(a)}’s booking and return the slot to the open inventory?`))return;void run('Cancelling booking',()=>save(data.schedule.appointments.filter(x=>x.appointment_id!==a.appointment_id),[...data.schedule.available_slots,a.slot]))}
  const generateLink=(a:Booking)=>run('Creating private student link',async()=>{
    if(!data||!session||!window.confirm('Create a new private link? Any previous link for this booking will stop working.'))return
    const r=await api<WorkspaceData & {access_token:string}>(base,'student-link',session.token,{participant_id:a.participant_id,revision:data.revision})
    setData(r);setPersonalLink(linkFor('student',r.access_token,base));setMessage(`Private student access link created for ${label(a)}.`)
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
  const reissue=()=>run('Replacing review links',async()=>{
    if(!session||!proposal||!window.confirm('Replace all review links? Previously shared links will stop working.'))return
    const p=await api<ProposalRecord>(base,'proposals',session.token,{proposal_id:proposal.proposal.proposal_id,reissue:true})
    sessionStorage.setItem(key+':invite:'+p.proposal.proposal_id,JSON.stringify(p.invitations??{}))
    setProposal(p);setInvites(p.invitations??{})
  })
  const cancelPlan=()=>run('Cancelling proposal',async()=>{
    if(!session||!proposal||!window.confirm('Cancel this exchange proposal?'))return
    setProposal(await api<ProposalRecord>(base,'cancel-proposal',session.token,{proposal_id:proposal.proposal.proposal_id}))
  })
  const viewHistory=(offset=0)=>run('Loading exchange history',async()=>{
    if(!session)return
    const result=await api<{proposals:ProposalRecord[]; next_offset:number|null}>(base,`history?offset=${offset}`,session.token)
    setHistory(prev=>offset?[...prev,...result.proposals]:result.proposals);setHistoryNext(result.next_offset);setHistoryOpen(true)
  })
  const recPage=(offset:number)=>run('Loading recommendations',async()=>{
    if(session)setData(await api<WorkspaceData>(base,`session?offset=${offset}`,session.token))
  })
  const commit=()=>run('Committing atomic exchange',async()=>{
    if(!session||!proposal)return
    const r=await api<WorkspaceData & {exchange:ProposalRecord}>(base,'commit',session.token,{proposal_id:proposal.proposal.proposal_id})
    setData(r);setProposal(r.exchange);setVerified(false);sessionStorage.removeItem(key+':invite:'+proposal.proposal.proposal_id);setMessage(`Exchange committed. ${r.disrupted_count} unresolved booking(s) remain.`)
  })
  const verify=()=>run('Verifying database records',async()=>{
    if(!session||!proposal||!data)return
    setVerified(false)
    const [s,p]=await Promise.all([refreshData(session.token),api<ProposalRecord>(base,`proposal?proposal_id=${proposal.proposal.proposal_id}`,session.token)])
    if(p.status!=='committed'||p.proposal.moves.some(m=>s.schedule.appointments.find(a=>a.appointment_id===m.appointment_id)?.slot.slot_id!==m.to_slot_id)||Object.values(p.decisions).some(d=>d!=='approved')||new Set(s.schedule.appointments.map(a=>a.slot.slot_id)).size!==s.schedule.appointments.length)throw Error('Saved records differ; refresh the workspace.')
    setVerified(true);setMessage('Verified saved schedule, moved slot IDs and unanimous consent.')
  })
  const rows=[...(data?.schedule.appointments??[])].sort((a,b)=>Date.parse(a.slot.starts_at)-Date.parse(b.slot.starts_at))
  const open=[...(data?.schedule.available_slots??[])].sort((a,b)=>Date.parse(a.starts_at)-Date.parse(b.starts_at))
  const cutoff=data?.schedule.cutoff_minutes??15
  const isLocked=(s:Slot)=>Date.parse(s.starts_at)<=clock+cutoff*60000
  const futureOpen=open.filter(s=>!isLocked(s))
  const names=new Map(rows.map(a=>[a.participant_id,label(a)]))
  const graphTime=(iso:string)=>displayTime(iso)
  const graphAppointments:Appointment[]=rows.map(a=>({id:a.appointment_id,studentName:label(a),rollNumber:a.participant_id,purpose:a.slot.service_id,slotTime:graphTime(a.slot.starts_at),availableSlots:[],status:isDelayed(a)?'delayed':'scheduled'}))
  const graph:ExchangeProposal|null=proposal?{
    id:proposal.proposal.proposal_id,cycleIds:proposal.proposal.cycle,recoveredCount:proposal.proposal.recovered_count,createdAt:'',
    status:proposal.status==='committed'?'committed':['rejected','cancelled','expired'].includes(proposal.status)?'aborted':'pending',
    consents:Object.fromEntries(proposal.proposal.moves.map(m=>[m.appointment_id,proposal.decisions[m.participant_id]==='rejected'?'declined':proposal.decisions[m.participant_id]==='approved'?'approved':'pending'])),
    edges:proposal.proposal.moves.map(m=>{const target=proposal.proposal.moves.find(x=>x.from_slot_id===m.to_slot_id);return {fromId:m.appointment_id,toId:target?.appointment_id??m.appointment_id,fromName:names.get(m.participant_id)??m.participant_id,toName:target?names.get(target.participant_id)??target.participant_id:'Open slot',fromSlot:graphTime(m.from_start),targetSlot:graphTime(m.to_start)}})
  }:null
  const filtered=rows.filter(a=>`${label(a)} ${a.slot.resource_id} ${a.slot.service_id}`.toLowerCase().includes(filter.toLowerCase()))
  const recoveredIds=new Set([...history,...(proposal?[proposal]:[])].filter(p=>p.status==='committed').flatMap(p=>p.proposal.moves.map(m=>m.appointment_id)))
  const actualPage=Math.min(page,Math.max(0,Math.ceil(filtered.length/12)-1))
  const visible=filtered.slice(actualPage*12,actualPage*12+12)
  const active=!!proposal&&(proposal.status==='pending'||proposal.status==='approved')
  return <div className="app"><header className="topbar"><div className="topbar-inner"><div className="brand"><div className="brand-icon"><CloudFog size={25}/></div><div><strong>FogRotate</strong><span>Office scheduling</span></div></div><div className="header-actions"><span className="runtime"><Database size={16}/> AWS API</span><a className="button secondary" href={window.location.pathname}>Quick demo</a></div></div></header>
    <main>
      <div className="page-title"><h1>Appointments</h1></div>
      <FogMonitor base={base} appointments={data?.schedule.appointments}/>
      {error&&<div role="alert" className="notice error">{error}</div>}{message&&<div className="notice success">{message}</div>}{busy&&<div className="notice progress">{busy}…</div>}
      {!data ? <section className="panel"><h2>Create your schedule</h2><button className="button primary" disabled={!!busy} onClick={newWorkspace}>Create schedule</button>{session&&<button className="button secondary" disabled={!!busy} onClick={refresh}>Retry</button>}<button className="button secondary" onClick={()=>setRestoring(!restoring)}>Restore schedule</button>{restoring&&<><label>Private recovery key<textarea value={restoreKey} onChange={e=>setRestoreKey(e.target.value)}/></label><button className="button primary" disabled={!!busy} onClick={restore}>Restore</button></>}</section> :
      <>
      <div className="notice compact workflow-hint">Start here: publish slots or book students below. Students can use the booking page to reserve an open slot. When someone reports a delay, review a recovery option and send consent links.</div>
      <section className="metrics"><article><span>Booked students</span><div className="metric-value">{rows.length}</div></article><article><span>Open slots</span><div className="metric-value">{futureOpen.length}</div></article><article><span>Disrupted bookings</span><div className="metric-value">{data.disrupted_count}</div><p>{rows.length-data.disrupted_count} feasible</p></article><article><span>Recovery options</span><div className="metric-value teal">{data.proposal_count??data.recommendations.length}</div></article></section>
      <section className="panel workspace-toolbar"><div className="section-heading"><h2>Office actions</h2><Users className="subtle"/></div>
        <div className="toolbar-actions"><a className="button primary" href={linkFor('booking',session!.bookingToken,base)} target="_blank" rel="noopener noreferrer">Open student booking page</a><button className="button secondary" onClick={refresh} disabled={!!busy}><RefreshCw size={15}/> Refresh schedule</button><button className="button secondary" disabled={!!busy} onClick={()=>viewHistory()}>Exchange history</button></div>
        <details className="office-details"><summary>Samples, backup and link settings</summary><div className="toolbar-actions">
          <button className="button secondary" onClick={exportKey}>Download office recovery key</button><button className="button secondary" onClick={exportSchedule}>Export schedule</button><button className="button secondary" disabled={!!busy} onClick={rotateBooking}>Replace booking link</button>
          <label className="inline-field">Sample bookings <input type="number" min="2" max="300" value={sampleCount} onChange={e=>{const count=Number(e.target.value);setSampleCount(count);if(sampleCycle>count)setSampleCycle(Math.max(2,count))}}/></label>
          <label className="inline-field">Exchange length <input type="number" min="2" max={sampleCount} value={sampleCycle} onChange={e=>setSampleCycle(Number(e.target.value))}/></label>
          <label className="inline-field">Open slots <input type="number" min="0" max="100" value={sampleOpen} onChange={e=>setSampleOpen(Number(e.target.value))}/></label>
          <button className="button secondary" disabled={!!busy} onClick={loadSample}>Load sample schedule</button>
          <button className="button secondary" disabled={!!busy} onClick={()=>{if(window.confirm('Create a new empty schedule? Save your office recovery key first; this page will switch to the new schedule.'))void newWorkspace()}}>New schedule</button>
        </div></details>
      </section>
      <section className="panel workspace-toolbar"><div className="section-heading"><h2>Scheduling policy</h2></div><div className="toolbar-actions"><label className="inline-field">Lock changes before start <select value={cutoff} disabled={!!busy} onChange={e=>{const value=Number(e.target.value);void run('Updating policy',async()=>{if(!session)return;setData(await api<WorkspaceData>(base,'policy',session.token,{revision:data.revision,cutoff_minutes:value}));clearPlan()})}}>{[...new Set([5,10,15,20,30,45,60,90,120,cutoff])].sort((a,b)=>a-b).map(v=><option key={v} value={v}>{v} minutes</option>)}</select></label><span>{rows.filter(a=>isLocked(a.slot)).length} locked / elapsed</span><label className="inline-field">Import bookings CSV<input type="file" accept=".csv,text/csv" disabled={!!busy} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(!file)return;void run('Importing bookings',async()=>{const entries=parseBookingCsv(await file.text());if(window.confirm(`Add ${entries.length} bookings? Existing bookings stay unchanged.`))await save([...rows,...entries],open)})}}/></label><a href="/booking-template.csv" download className="button secondary">CSV template</a></div><p>Changes, cancellations and exchanges lock at the deadline. Students must approve and the office must commit before it.</p></section>
      {session&&<OptimizationPanel base={base} token={session.token} revision={data.revision} busy={!!busy} onReview={startProposal}/>}
      <section className="panel workspace-toolbar"><details><summary>Waiting list ({data.waitlist?.length??0})</summary>{!data.waitlist?.length?<p>No active requests.</p>:data.waitlist.map(q=><div className="consent-row" key={q.request_id}><div><strong>{q.student_name} · {q.service}</strong><div className="swap-time">{displayTime(q.earliest)} – {displayTime(q.latest)}</div></div><span>Waiting</span></div>)}</details></section>
      {historyOpen&&<section className="panel"><div className="section-heading"><h2>Exchange history</h2><button className="button secondary" onClick={()=>setHistoryOpen(false)}>Close</button></div>{history.length===0?<p>No exchanges yet.</p>:history.map(h=><div className="consent-row" key={h.proposal.proposal_id}><span>{h.proposal.moves.length} move(s) · {displayTime(h.proposal.moves[0].from_start)}</span><span className="status">{h.status}</span></div>)}{historyNext!==null&&<button className="button secondary" onClick={()=>viewHistory(historyNext)}>More history</button>}{(data.booking_history??[]).length>0&&<><h3>Recent removed bookings</h3>{data.booking_history!.map((h,i)=><div className="consent-row" key={h.appointment_id+i}><span>{h.student_name} · {displayTime(h.starts_at)}</span><span className="status">Removed</span></div>)}</>}</section>}
      <div className="workspace-grid">
      <section className="panel">
        <div className="section-heading"><div><h2>{editing?'Edit booking':assigning?'Assign student':createOpen?'Publish open slot':'Create booking'}</h2><p>All times are India time (IST).</p></div><Plus className="subtle"/></div>
        {!editing&&<div className="toolbar-actions"><button className={createOpen?'button secondary':'button primary'} onClick={()=>setCreateOpen(false)}>Book student</button><button className={createOpen?'button primary':'button secondary'} onClick={()=>{setCreateOpen(true);setAssigning(null);setDraft(blank())}}>Open slot</button></div>}
        <form className="workspace-form" onSubmit={submit}>
          {(!createOpen||editing)&&<label>Student name<input required maxLength={80} value={draft.name} onChange={e=>modify('name',e.target.value)}/></label>}
          {(!createOpen||editing)&&<label>Student ID<input required maxLength={80} value={draft.studentId} onChange={e=>modify('studentId',e.target.value)}/></label>}{(!createOpen||editing)&&<RouteFields value={draft.route} onChange={v=>setDraft(d=>({...d,route:v}))}/>}<div className="form-columns"><label>Service<input disabled={!!assigning} required value={draft.service} onChange={e=>modify('service',e.target.value)}/></label><label>Desk / resource<input disabled={!!assigning} required value={draft.desk} onChange={e=>modify('desk',e.target.value)}/></label></div>
          <div className="form-columns"><label>Booked time<input disabled={!!assigning} required type="datetime-local" value={draft.booked} onChange={e=>{const v=e.target.value;setDraft(d=>({...d,booked:v,...(!editing?{earliest:v,latest:v}:{})}))}}/></label><label>Duration (min)<input disabled={!!assigning} required type="number" min="1" max="240" value={draft.duration} onChange={e=>modify('duration',Number(e.target.value))}/></label></div>
          {(!createOpen||editing)&&<><div className="form-columns"><label>Earliest available<input required type="datetime-local" value={draft.earliest} onChange={e=>modify('earliest',e.target.value)}/></label><label>Latest available<input required type="datetime-local" value={draft.latest} onChange={e=>modify('latest',e.target.value)}/></label></div><label className="checkbox"><input type="checkbox" checked={draft.allow} onChange={e=>modify('allow',e.target.checked)}/> Consider for exchange</label></>}
          {createOpen&&!editing&&<label>Consecutive slots<input type="number" min="1" max="60" required value={repeatCount} onChange={e=>setRepeatCount(Number(e.target.value))}/></label>}
          {(!createOpen||editing)&&<div className="form-columns"><label>Recovery priority<select value={draft.priority} onChange={e=>modify('priority',Number(e.target.value))}><option value={1}>Standard</option><option value={2}>High</option><option value={3}>Urgent</option></select></label><label>Maximum shift (min; 0 unlimited)<input type="number" min="0" max="1440" value={draft.maxShift} onChange={e=>modify('maxShift',Number(e.target.value))}/></label></div>}
          <button className="button primary full" disabled={!!busy}>{editing?'Save changes':createOpen?'Publish open slot':'Add booking'}</button>
          {(editing||assigning)&&<button type="button" className="button secondary full" onClick={()=>{setEditing(null);setAssigning(null);setDraft(blank())}}>Cancel edit</button>}
        </form>
        {personalLink&&<div className="notice compact"><a target="_blank" rel="noopener noreferrer" href={personalLink}>Open generated private student portal ↗</a></div>}
      </section>
      <section className="panel">
        <div className="section-heading"><div><h2>Recover disrupted bookings</h2></div><GitBranch className="subtle"/></div>
        {!proposal ? <>{data.recommendations.length===0?<div className="notice compact">{data.disrupted_count?'No exchange fits the current availability and deadline. Try updating availability or adding a compatible open slot.':'All bookings fit their reported availability.'}</div>:<div className="recommendation-list">{data.recommendations.map(r=><div key={r.proposal_id} className="consent-row"><div><strong>{r.moves.length===1?'Move to open slot':`${r.moves.length}-person exchange`}</strong><div className="swap-time">{r.recovered_count} recovered · {r.moves.map(m=>names.get(m.participant_id)).join(' → ')}</div></div><button className="button primary" disabled={!!busy} onClick={()=>startProposal(r)}>Review changes</button></div>)}</div>}{(data.recommendations_offset??0)>0&&<button className="button secondary" onClick={()=>recPage(Math.max(0,(data.recommendations_offset??0)-30))}>Previous options</button>}{data.recommendations_next!=null&&<button className="button secondary" onClick={()=>recPage(data.recommendations_next!)}>More options</button>}</>:
        <><div className="plan-banner"><strong>{proposal.status==='committed'?'Atomic exchange committed':proposal.status==='rejected'?'Exchange declined; bookings unchanged':proposal.status==='approved'?'All students approved':proposal.status==='cancelled'?'Proposal cancelled':proposal.status==='expired'?'Proposal no longer valid':'Awaiting student consent'}</strong><ShieldCheck size={21}/></div>
        {graph&&proposal.proposal.moves.every(m=>proposal.proposal.moves.some(n=>n.from_slot_id===m.to_slot_id))&&<CycleGraph appointments={graphAppointments} proposal={graph}/>}
        <div className="review-tools"><span>Send the review links to students.</span><button className="button secondary" disabled={!!busy} onClick={updateConsent}>Refresh consent</button></div>
        {proposal.proposal.moves.map(m=><div className="consent-row" key={m.appointment_id}><div><strong>{names.get(m.participant_id)}</strong><div className="swap-time">{displayTime(m.from_start)} → {displayTime(m.to_start)}</div>{active&&invites[m.participant_id]&&<a className="student-link" href={linkFor('review',invites[m.participant_id],base)} target="_blank" rel="noopener noreferrer">Open student review ↗</a>}</div><span className="status">{proposal.decisions[m.participant_id]}</span></div>)}
        {active&&<><button className="button secondary full" disabled={!!busy} onClick={reissue}>Replace review links</button><button className="button secondary full" disabled={!!busy} onClick={cancelPlan}>Cancel proposal</button><button className="button primary full" disabled={!!busy||proposal.status!=='approved'} onClick={commit}>Commit approved changes</button></>}
        {proposal.status==='committed'&&<button className="button primary full" onClick={verify} disabled={!!busy}>{verified?'Verified — read again':'Verify saved records'}</button>}
        <button className="button secondary full" onClick={()=>{clearPlan();void run('Refreshing schedule',async()=>{if(session)setData(await refreshData(session.token))})}} disabled={!!busy}>Back to recommendations</button>
        </>}
      </section>
      </div>
      <section className="panel workspace-toolbar"><div className="section-heading"><div><h2>Booked appointments ({rows.length})</h2></div><input className="search-input" placeholder="Search student, desk or service" value={filter} onChange={e=>{setFilter(e.target.value);setPage(0)}}/></div>
        <div className="table-scroll"><table className="workspace-table"><thead><tr><th>Student</th><th>Service / resource</th><th>Booked</th><th>Availability (IST)</th><th>Status</th><th>Manage</th></tr></thead><tbody>{visible.map(a=><tr key={a.appointment_id}><td><strong>{label(a)}</strong></td><td>{a.slot.service_id}<br/><small>{a.slot.resource_id}</small></td><td>{displayTime(a.slot.starts_at)}</td><td>{displayTime(a.earliest_start)} – {displayTime(a.latest_start)}</td><td><span className={`status ${isDelayed(a)?'delayed':'scheduled'}`}>{Date.parse(a.slot.starts_at)<=clock?'Elapsed':isLocked(a.slot)?'Locked':isDelayed(a)?'Delayed':recoveredIds.has(a.appointment_id)?'Exchanged':'Booked'}</span></td><td><div className="table-actions"><button className="button secondary" disabled={!!busy||isLocked(a.slot)} onClick={()=>{setEditing(a);setAssigning(null);setDraft(toDraft(a));setCreateOpen(false);window.scrollTo({top:0,behavior:'smooth'})}}>Edit</button><button className="button secondary" disabled={!!busy} onClick={()=>generateLink(a)}>Student link</button><button className="button reject" title="Cancel booking" aria-label={`Cancel ${label(a)}`} disabled={!!busy||isLocked(a.slot)} onClick={()=>cancel(a)}><Trash2 size={15}/></button></div></td></tr>)}</tbody></table></div>
        {filtered.length>12&&<div className="toolbar-actions"><button className="button secondary" disabled={actualPage===0} onClick={()=>setPage(actualPage-1)}>Previous</button><span>Page {actualPage+1} of {Math.ceil(filtered.length/12)}</span><button className="button secondary" disabled={(actualPage+1)*12>=filtered.length} onClick={()=>setPage(actualPage+1)}>Next</button></div>}
        {filtered.length===0&&rows.length>0&&<p>No matching appointments.</p>}
        {rows.length===0&&<p>No appointments yet. Add a booking or publish an open slot.</p>}
      </section>
      <section className="panel workspace-toolbar"><div className="section-heading"><div><h2>Open slots ({futureOpen.length})</h2></div></div>
      <div className="open-slot-grid">{open.map(s=><div className="consent-row" key={s.slot_id}><div><strong>{displayTime(s.starts_at)}</strong><div className="swap-time">{s.service_id} · {s.resource_id}{Date.parse(s.starts_at)<=clock?' · Elapsed':''}</div></div><button className="button secondary" disabled={!!busy||isLocked(s)} onClick={()=>{setEditing(null);setAssigning(s);setCreateOpen(false);const t=localDateTime(s.starts_at);setDraft({...blank(),service:s.service_id,desk:s.resource_id,booked:t,earliest:t,latest:t,duration:s.duration_minutes});window.scrollTo({top:0,behavior:'smooth'})}}>Assign student</button><button className="button reject" disabled={!!busy||isLocked(s)} onClick={()=>{if(window.confirm('Remove this open slot?'))void run('Removing open slot',()=>save(rows,open.filter(x=>x.slot_id!==s.slot_id)))}}>Remove</button></div>)}</div>{!open.length&&<p>No open slots. Publish one in the form above.</p>}</section>
      </>}
      
    </main></div>
}
