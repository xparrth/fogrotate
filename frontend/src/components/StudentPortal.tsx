import { useEffect, useState } from 'react'
import { CloudFog, CheckCircle2 } from 'lucide-react'
import { api, displayTime, ist, isDelayed, linkFor, localDateTime } from '../workspaceApi'
import type { Booking, Slot } from '../workspaceApi'
import { StudentWeather, RouteFields, DrivingEstimate } from './FogMonitor'
import { useFogForecast } from '../fogWeather'
import type { TravelProfile } from '../fogWeather'

export function StudentPortal({ base, bookingToken, studentToken }: { base: string; bookingToken?: string; studentToken?: string }) {
  const [token, setToken] = useState(studentToken ?? '')
  const [slots, setSlots] = useState<Slot[]>([])
  const [appointment, setAppointment] = useState<Booking | null>(null)
  const [name,setName]=useState('')
  const [studentId,setStudentId]=useState('')
  const [route,setRoute]=useState<TravelProfile>({travel_zone:null,travel_via:null,travel_destination:null,travel_minutes:60})
  const {forecast}=useFogForecast(base)
  const [dirty,setDirty]=useState(false)
  const [cancelled,setCancelled]=useState(false)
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
    const work=token ? api<{appointment:Booking}>(base,'student',token).then(r=>{if(active)loadAppointment(r.appointment)})
      : api<{available_slots:Slot[]}>(base,'booking',bookingToken).then(r=>{if(active){setSlots(r.available_slots);setSlot(previous=>r.available_slots.some(s=>s.slot_id===previous)?previous:r.available_slots[0]?.slot_id??'')}})
    work.catch(e=>{if(active)setError(e.message)}).finally(()=>{if(active)setBusy(false)})
    return ()=>{active=false}
  },[base,bookingToken,token,reload])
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
      const r=await api<{access_token:string;appointment:Booking}>(base,'booking',bookingToken,{student_name:name,student_id:studentId,...route,slot_id:slot,allow_exchange:allow})
      window.history.replaceState(null,'',linkFor('student',r.access_token,base))
      setToken(r.access_token);loadAppointment(r.appointment);setMessage('Appointment booked. Bookmark this private link.')
    }catch(e){setError((e as Error).message);setReload(n=>n+1)}finally{setBusy(false)}
  }
  const report=async(e:React.FormEvent)=>{
    e.preventDefault();setBusy(true);setError('')
    try{const r=await api<{appointment:Booking}>(base,'student',token,{earliest_start:ist(earliest),latest_start:ist(latest),allow_exchange:allow,...route,version:appointment!.version});loadAppointment(r.appointment);setMessage('Availability saved. The office can refresh and find a safe exchange.')}
    catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  const cancelBooking=async()=>{
    if(!appointment||!window.confirm('Cancel this appointment?'))return
    setBusy(true);setError('')
    try{await api(base,'student',token,{cancel:true,version:appointment.version});setCancelled(true);setAppointment(null);setMessage('Appointment cancelled.')}
    catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  return <div className="student-page"><div className="student-review-card">
    <div className="brand"><div className="brand-icon"><CloudFog size={25}/></div><div><strong>FogRotate</strong><span>Student portal</span></div></div>
    {error && <div className="notice error" role="alert">{error}</div>}
    {message && <div className="notice success"><CheckCircle2 size={18}/>{message}</div>}
    {cancelled?<h1>Booking cancelled</h1>:token ? appointment ? <>
      <h1>Your appointment</h1><button className="button secondary" disabled={busy} onClick={()=>{if(!dirty||window.confirm('Discard unsaved availability?')){setError('');setBusy(true);setReload(n=>n+1)}}}>Refresh appointment</button><p>{appointment.student_name} · {appointment.slot.service_id} · {appointment.slot.resource_id}</p>
      <div className="student-time"><div><span>Current booking (IST)</span><strong>{displayTime(appointment.slot.starts_at)}</strong></div><span className={`status ${isDelayed(appointment)?'delayed':'recovered'}`}>{isDelayed(appointment)?'Delayed':'Booked'}</span></div>
      <StudentWeather forecast={forecast} appointment={{...appointment,...route}} preview={dirty}/>
      {!dirty&&<DrivingEstimate base={base} token={token} appointment={appointment}/>}
      <form className="workspace-form" onSubmit={report}><h2>Report your availability</h2><p>Update the arrival window you can attend. Reporting does not move your booking.</p>
        <RouteFields value={route} disabled={busy} onChange={v=>{setRoute(v);setDirty(true)}}/><label>Earliest arrival (IST)<input type="datetime-local" disabled={busy} required value={earliest} onChange={e=>{setEarliest(e.target.value);setDirty(true)}}/></label>
        <label>Latest arrival (IST)<input type="datetime-local" disabled={busy} required value={latest} onChange={e=>{setLatest(e.target.value);setDirty(true)}}/></label>
        <label className="checkbox"><input type="checkbox" disabled={busy} checked={allow} onChange={e=>{setAllow(e.target.checked);setDirty(true)}}/> Consider me for an exchange</label>
        <button className="button primary full" disabled={busy}>Save availability</button>
      </form><button className="button reject" disabled={busy||Date.parse(appointment.slot.starts_at)<=clock} onClick={cancelBooking}>Cancel appointment</button><p className="review-privacy">Keep your appointment link private. The office will send a separate link for exchange consent.</p>
    </> : <h2>{busy?'Loading your appointment…':'Appointment unavailable'}</h2> : <>
      <h1>Book an appointment</h1><button className="button secondary" disabled={busy} onClick={()=>{setBusy(true);setError('');setReload(n=>n+1)}}>Refresh availability</button>
      {slots.length===0 ? <div className="notice warning">{busy?'Loading open slots…':error?'Availability could not be loaded.':'No appointments available right now.'}</div> :
      <form className="workspace-form" onSubmit={reserve}>
        <label>Your name<input required maxLength={80} value={name} onChange={e=>setName(e.target.value)}/></label>
        <RouteFields value={route} disabled={busy} onChange={setRoute}/><label>Student ID<input required maxLength={80} value={studentId} onChange={e=>setStudentId(e.target.value)}/></label><label>Available slot (IST)<select required value={slot} onChange={e=>setSlot(e.target.value)}>{slots.map(s=><option value={s.slot_id} key={s.slot_id}>{displayTime(s.starts_at)} · {s.resource_id} · {s.service_id} · {s.duration_minutes} min</option>)}</select></label>
        <label className="checkbox"><input type="checkbox" checked={allow} onChange={e=>setAllow(e.target.checked)}/> Consider me for voluntary exchanges</label>
        <button className="button primary full" disabled={busy||!slot}>Book appointment</button>
      </form>}
    </>}
    
  </div></div>
}
