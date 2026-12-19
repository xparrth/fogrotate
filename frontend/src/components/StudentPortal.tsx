import { useEffect, useState } from 'react'
import { CloudFog, CheckCircle2 } from 'lucide-react'
import { api, displayTime, ist, isDelayed, linkFor, localDateTime } from '../workspaceApi'
import type { Booking, Slot } from '../workspaceApi'

export function StudentPortal({ base, bookingToken, studentToken }: { base: string; bookingToken?: string; studentToken?: string }) {
  const [token, setToken] = useState(studentToken ?? '')
  const [slots, setSlots] = useState<Slot[]>([])
  const [appointment, setAppointment] = useState<Booking | null>(null)
  const [name,setName]=useState('')
  const [slot,setSlot]=useState('')
  const [earliest,setEarliest]=useState('')
  const [latest,setLatest]=useState('')
  const [allow,setAllow]=useState(true)
  const [busy,setBusy]=useState(true)
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  const [reload,setReload]=useState(0)
  const loadAppointment = (a: Booking) => {
    setAppointment(a);setEarliest(localDateTime(a.earliest_start));setLatest(localDateTime(a.latest_start));setAllow(a.allow_exchange)
  }
  useEffect(() => {
    let active=true
    const work=token ? api<{appointment:Booking}>(base,'student',token).then(r=>{if(active)loadAppointment(r.appointment)})
      : api<{available_slots:Slot[]}>(base,'booking',bookingToken).then(r=>{if(active){setSlots(r.available_slots);setSlot(previous=>r.available_slots.some(s=>s.slot_id===previous)?previous:r.available_slots[0]?.slot_id??'')}})
    work.catch(e=>{if(active)setError(e.message)}).finally(()=>{if(active)setBusy(false)})
    return ()=>{active=false}
  },[base,bookingToken,token,reload])
  useEffect(()=>{
    if(token)return
    const refresh=()=>setReload(n=>n+1)
    window.addEventListener('focus',refresh)
    return()=>window.removeEventListener('focus',refresh)
  },[token])
  const reserve=async (e:React.FormEvent)=>{
    e.preventDefault();setBusy(true);setError('')
    try {
      const r=await api<{access_token:string;appointment:Booking}>(base,'booking',bookingToken,{student_name:name,slot_id:slot,allow_exchange:allow})
      window.history.replaceState(null,'',linkFor('student',r.access_token,base))
      setToken(r.access_token);loadAppointment(r.appointment);setMessage('Appointment booked. Bookmark this private link.')
    }catch(e){setError((e as Error).message);setReload(n=>n+1)}finally{setBusy(false)}
  }
  const report=async(e:React.FormEvent)=>{
    e.preventDefault();setBusy(true);setError('')
    try{const r=await api<{appointment:Booking}>(base,'student',token,{earliest_start:ist(earliest),latest_start:ist(latest),allow_exchange:allow});loadAppointment(r.appointment);setMessage('Availability saved. The office can refresh and find a safe exchange.')}
    catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  return <div className="student-page"><div className="student-review-card">
    <div className="brand"><div className="brand-icon"><CloudFog size={25}/></div><div><strong>FogRotate</strong><span>Student portal</span></div></div>
    {error && <div className="notice error" role="alert">{error}</div>}
    {message && <div className="notice success"><CheckCircle2 size={18}/>{message}</div>}
    {token ? appointment ? <>
      <h1>Your appointment</h1><p>{appointment.student_name} · {appointment.slot.service_id} · {appointment.slot.resource_id}</p>
      <div className="student-time"><div><span>Current booking (IST)</span><strong>{displayTime(appointment.slot.starts_at)}</strong></div><span className={`status ${isDelayed(appointment)?'delayed':'recovered'}`}>{isDelayed(appointment)?'Delayed':'Booked'}</span></div>
      <form className="workspace-form" onSubmit={report}><h2>Report your availability</h2><p>Update the arrival window you can attend. Reporting does not move your booking.</p>
        <label>Earliest arrival (IST)<input type="datetime-local" required value={earliest} onChange={e=>setEarliest(e.target.value)}/></label>
        <label>Latest arrival (IST)<input type="datetime-local" required value={latest} onChange={e=>setLatest(e.target.value)}/></label>
        <label className="checkbox"><input type="checkbox" checked={allow} onChange={e=>setAllow(e.target.checked)}/> Consider me for an exchange</label>
        <button className="button primary full" disabled={busy}>Save availability</button>
      </form><p className="review-privacy">Keep your appointment link private. The office will send a separate link for exchange consent.</p>
    </> : <h2>{busy?'Loading your appointment…':'Appointment unavailable'}</h2> : <>
      <h1>Book an appointment</h1><button className="button secondary" disabled={busy} onClick={()=>{setBusy(true);setError('');setReload(n=>n+1)}}>Refresh availability</button>
      {slots.length===0 ? <div className="notice warning">{busy?'Loading open slots…':error?'Availability could not be loaded.':'No appointments available right now.'}</div> :
      <form className="workspace-form" onSubmit={reserve}>
        <label>Your name<input required maxLength={80} value={name} onChange={e=>setName(e.target.value)}/></label>
        <label>Available slot (IST)<select required value={slot} onChange={e=>setSlot(e.target.value)}>{slots.map(s=><option value={s.slot_id} key={s.slot_id}>{displayTime(s.starts_at)} · {s.resource_id} · {s.service_id}</option>)}</select></label>
        <label className="checkbox"><input type="checkbox" checked={allow} onChange={e=>setAllow(e.target.checked)}/> Consider me for voluntary exchanges</label>
        <button className="button primary full" disabled={busy||!slot}>Book appointment</button>
      </form>}
    </>}
    
  </div></div>
}
