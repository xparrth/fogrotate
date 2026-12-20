import { useEffect, useState } from 'react'
import { CloudFog, CheckCircle2 } from 'lucide-react'
import { api, displayTime, ist, isDelayed, linkFor, localDateTime, tomorrowAt } from '../workspaceApi'
import type { Booking, Slot, WaitlistEntry } from '../workspaceApi'
import { StudentWeather, RouteFields, DrivingEstimate } from './FogMonitor'
import { useFogForecast } from '../fogWeather'
import type { TravelProfile } from '../fogWeather'

export function StudentPortal({ base, bookingToken, studentToken }: { base: string; bookingToken?: string; studentToken?: string }) {
  const [bookingAccess,setBookingAccess]=useState(bookingToken??'')
  const [waiting,setWaiting]=useState<WaitlistEntry|null>(null)
  const [service,setService]=useState('verification')
  const [waitStart,setWaitStart]=useState(tomorrowAt())
  const [waitEnd,setWaitEnd]=useState(tomorrowAt(17))
  const [token, setToken] = useState(studentToken ?? '')
  const [slots, setSlots] = useState<Slot[]>([])
  const [appointment, setAppointment] = useState<Booking | null>(null)
  const [name,setName]=useState('')
  const [studentId,setStudentId]=useState('')
  const [route,setRoute]=useState<TravelProfile>({travel_zone:null,travel_via:null,travel_destination:null,travel_minutes:60})
  const {forecast}=useFogForecast(base)
  const [dirty,setDirty]=useState(false)
  const [cancelled,setCancelled]=useState(false)
  const [cutoff,setCutoff]=useState(15)
  const [clock,setClock]=useState(Date.now)
  useEffect(()=>{const timer=setInterval(()=>setClock(Date.now()),30000);return()=>clearInterval(timer)},[])
  const [slot,setSlot]=useState('')
  const [earliest,setEarliest]=useState('')
  const [latest,setLatest]=useState('')
  const [allow,setAllow]=useState(true)
  const [busy,setBusy]=useState(true)
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  const [reload,setReload]=useState(0)
  const loadAppointment = (a: Booking) => {
    setAppointment(a);setRoute({travel_zone:a.travel_zone??null,travel_via:a.travel_via??null,travel_destination:a.travel_destination??null,travel_minutes:a.travel_minutes??60});setEarliest(localDateTime(a.earliest_start));setLatest(localDateTime(a.latest_start));setAllow(a.allow_exchange);setDirty(false)
  }
  useEffect(() => {
    let active=true
    const work=token ? api<{appointment:Booking;cutoff_minutes?:number}>(base,'student',token).then(r=>{if(active){setCutoff(r.cutoff_minutes??15);loadAppointment(r.appointment)}})
      : api<{available_slots:Slot[];cutoff_minutes?:number;waiting?:WaitlistEntry|null}>(base,'booking',bookingAccess).then(r=>{if(active){setCutoff(r.cutoff_minutes??15);setWaiting(r.waiting??null);if(r.waiting){setName(r.waiting.student_name);setStudentId(r.waiting.student_id)}setSlots(r.available_slots);setSlot(previous=>r.available_slots.some(s=>s.slot_id===previous)?previous:r.available_slots[0]?.slot_id??'')}})
    work.then(()=>{if(active)setError('')}).catch(e=>{if(active)setError(e.message)}).finally(()=>{if(active)setBusy(false)})
    return ()=>{active=false}
  },[base,bookingAccess,token,reload])
  useEffect(()=>{
    if(busy||cancelled||(token&&dirty))return
    const refresh=()=>{setBusy(true);setReload(n=>n+1)}
    window.addEventListener('focus',refresh)
    const timer=window.setInterval(refresh,15000)
    return()=>{window.removeEventListener('focus',refresh);clearInterval(timer)}
  },[token,dirty,busy,cancelled])
  const reserve=async (e:React.FormEvent)=>{
    e.preventDefault();setBusy(true);setError('')
    try {
      const r=await api<{access_token:string;appointment:Booking}>(base,'booking',bookingAccess,{student_name:name,student_id:studentId,...route,slot_id:slot,allow_exchange:allow})
      window.history.replaceState(null,'',linkFor('student',r.access_token,base))
      setToken(r.access_token);loadAppointment(r.appointment);setMessage('Appointment booked. Bookmark this private link.')
    }catch(e){setError((e as Error).message);setReload(n=>n+1)}finally{setBusy(false)}
  }
  const joinQueue=async(e:React.FormEvent)=>{
    e.preventDefault();setBusy(true);setError('')
    try{const r=await api<{waitlist_token:string}>(base,'waitlist',bookingAccess,{student_name:name,student_id:studentId,service,earliest:ist(waitStart),latest:ist(waitEnd)});window.history.replaceState(null,'',linkFor('booking',r.waitlist_token,base));setBookingAccess(r.waitlist_token);setMessage('Request added. Bookmark this private link and check for an available slot.');setReload(n=>n+1)}
    catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  const withdraw=async()=>{if(!window.confirm('Withdraw your waiting list request?'))return;setBusy(true);try{await api(base,'waitlist',bookingAccess,{withdraw:true});setCancelled(true);setWaiting(null);setMessage('Waiting request withdrawn.')}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
  const report=async(e:React.FormEvent)=>{
    e.preventDefault();setBusy(true);setError('')
    try{const r=await api<{appointment:Booking;cutoff_minutes?:number}>(base,'student',token,{earliest_start:ist(earliest),latest_start:ist(latest),allow_exchange:allow,...route,version:appointment!.version});loadAppointment(r.appointment);setMessage('Availability saved. The office can refresh and find a safe exchange.')}
    catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  const cancelBooking=async()=>{
    if(!appointment||!window.confirm('Cancel this appointment?'))return
    setBusy(true);setError('')
    try{await api(base,'student',token,{cancel:true,version:appointment.version});setCancelled(true);setAppointment(null);setMessage('Appointment cancelled.')}
    catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  const locked=!!appointment&&Date.parse(appointment.slot.starts_at)<=clock+cutoff*60000
  return <div className="student-page"><div className="student-review-card">
    <div className="brand"><div className="brand-icon"><CloudFog size={25}/></div><div><strong>FogRotate</strong><span>Student portal</span></div></div>
    {error && <div className="notice error" role="alert">{error}</div>}
    {message && <div className="notice success"><CheckCircle2 size={18}/>{message}</div>}
    {cancelled?<h1>{token?'Booking cancelled':'Request withdrawn'}</h1>:token ? appointment ? <>
      <h1>Your appointment</h1><button className="button secondary" disabled={busy} onClick={()=>{if(!dirty||window.confirm('Discard unsaved availability?')){setError('');setBusy(true);setReload(n=>n+1)}}}>Refresh appointment</button><p>{appointment.student_name} · {appointment.slot.service_id} · {appointment.slot.resource_id}</p>
      <div className="student-time"><div><span>Current booking (IST)</span><strong>{displayTime(appointment.slot.starts_at)}</strong></div><span className={`status ${isDelayed(appointment)?'delayed':'recovered'}`}>{isDelayed(appointment)?'Delayed':'Booked'}</span></div>
      <StudentWeather forecast={forecast} appointment={{...appointment,...route}} preview={dirty}/>
      {!dirty&&<DrivingEstimate base={base} token={token} appointment={appointment}/>}
      <p>Changes close {cutoff} minutes before the appointment: {displayTime(new Date(Date.parse(appointment.slot.starts_at)-cutoff*60000).toISOString())}.</p>{locked&&<div className="notice warning">This booking is locked.</div>}<form className="workspace-form" onSubmit={report}><h2>Report your availability</h2><p>Update the arrival window you can attend. Reporting does not move your booking.</p>
        <RouteFields value={route} disabled={busy||locked} onChange={v=>{setRoute(v);setDirty(true)}}/><label>Earliest arrival (IST)<input type="datetime-local" disabled={busy||locked} required value={earliest} onChange={e=>{setEarliest(e.target.value);setDirty(true)}}/></label>
        <label>Latest arrival (IST)<input type="datetime-local" disabled={busy||locked} required value={latest} onChange={e=>{setLatest(e.target.value);setDirty(true)}}/></label>
        <label className="checkbox"><input type="checkbox" disabled={busy||locked} checked={allow} onChange={e=>{setAllow(e.target.checked);setDirty(true)}}/> Consider me for an exchange</label>
        <button className="button primary full" disabled={busy||locked}>Save availability</button>
      </form><button className="button reject" disabled={busy||locked} onClick={cancelBooking}>Cancel appointment</button><p className="review-privacy">Keep your appointment link private. The office will send a separate link for exchange consent.</p>
    </> : <h2>{busy?'Loading your appointment…':'Appointment unavailable'}</h2> : <>
      <h1>{waiting?"Your waiting request":"Book an appointment"}</h1>{waiting&&<><p>{waiting.service} · {displayTime(waiting.earliest)} – {displayTime(waiting.latest)}. Compatible open slots go to the earliest eligible request.</p><button className="button secondary" disabled={busy} onClick={withdraw}>Withdraw request</button></>}<button className="button secondary" disabled={busy} onClick={()=>{setBusy(true);setError('');setReload(n=>n+1)}}>Refresh availability</button>
      {slots.length===0 ? <div className="notice warning">{busy?'Loading open slots…':error?'Availability could not be loaded.':waiting?'No matching slot yet. Check back using this private link.':'No open slots right now. You can join the waiting list below.'}</div> :
      <form className="workspace-form" onSubmit={reserve}>
        <label>Your name<input required disabled={!!waiting} maxLength={80} value={name} onChange={e=>setName(e.target.value)}/></label>
        <RouteFields value={route} disabled={busy} onChange={setRoute}/><label>Student ID<input required disabled={!!waiting} maxLength={80} value={studentId} onChange={e=>setStudentId(e.target.value)}/></label><label>Available slot (IST)<select required value={slot} onChange={e=>setSlot(e.target.value)}>{slots.map(s=><option value={s.slot_id} key={s.slot_id}>{displayTime(s.starts_at)} · {s.resource_id} · {s.service_id} · {s.duration_minutes} min</option>)}</select></label>
        <label className="checkbox"><input type="checkbox" checked={allow} onChange={e=>setAllow(e.target.checked)}/> Consider me for voluntary exchanges</label>
        <button className="button primary full" disabled={busy||!slot}>Book appointment</button>
      </form>}
      {!waiting&&<details><summary>Join waiting list</summary><form className="workspace-form" onSubmit={joinQueue}><label>Your name<input required disabled={!!waiting} maxLength={80} value={name} onChange={e=>setName(e.target.value)}/></label><label>Student ID<input required disabled={!!waiting} maxLength={80} value={studentId} onChange={e=>setStudentId(e.target.value)}/></label><label>Service<input required maxLength={80} value={service} onChange={e=>setService(e.target.value)}/></label><label>Earliest available (IST)<input required type="datetime-local" value={waitStart} onChange={e=>setWaitStart(e.target.value)}/></label><label>Latest available (IST)<input required type="datetime-local" value={waitEnd} onChange={e=>setWaitEnd(e.target.value)}/></label><button className="button primary" disabled={busy}>Join waiting list</button></form></details>}
    </>}
    
  </div></div>
}
