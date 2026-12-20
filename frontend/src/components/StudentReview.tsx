import { useEffect, useState } from 'react'
import { ArrowRight, CheckCircle2, CloudFog, ShieldCheck, XCircle, LoaderCircle } from 'lucide-react'
import { getStudentReview } from '../engine'
import type { StudentReviewData } from '../engine'

export function StudentReview({ invite, baseUrl }: { invite: string; baseUrl: string }) {
  const [data, setData] = useState<StudentReviewData | null>(null)
  const [pending, setPending] = useState(true)
  const [error, setError] = useState('')
  const [refresh,setRefresh]=useState(0)
  useEffect(() => {
    let active = true
    getStudentReview(baseUrl, invite).then(result => { if (active) setData(result) }).catch(e => {
      if (active) setError(e instanceof Error ? e.message : 'Invitation unavailable')
    }).finally(() => { if (active) setPending(false) })
    return () => { active = false }
  }, [baseUrl, invite, refresh])
  useEffect(()=>{const reload=()=>setRefresh(n=>n+1);window.addEventListener('focus',reload);const timer=window.setInterval(reload,15000);return()=>{clearInterval(timer);window.removeEventListener('focus',reload)}},[])
  const decide = async (decision: 'approved' | 'rejected') => {
    setPending(true); setError('')
    try { setData(await getStudentReview(baseUrl, invite, decision)) }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save decision') }
    finally { setPending(false) }
  }
  return <div className="student-page">
    <div className="student-review-card">
      <div className="brand"><div className="brand-icon"><CloudFog size={25}/></div><div><strong>FogRotate</strong><span>Student appointment exchange</span></div></div>
      {error && <div className="notice error" role="alert">{error}</div>}
      {!data ? <div className="empty">{pending ? <><LoaderCircle className="spin" size={32}/><h3>Loading your appointment</h3></> : <h3>Invitation unavailable</h3>}</div> : <>
        <h1>Hi, {data.studentName.split(' ')[0]}.</h1>
        <p>Please review the proposed appointment change.</p>
        <div className="student-time"><div><span>Current appointment (IST)</span><strong>{data.fromSlot}</strong></div><ArrowRight size={23}/><div><span>Proposed appointment (IST)</span><strong>{data.targetSlot}</strong></div></div>
        {data.deadline&&<p>Consent and office confirmation must finish by {new Date(data.deadline).toLocaleString("en-IN",{timeZone:"Asia/Kolkata",dateStyle:"medium",timeStyle:"short"})} IST.</p>}
        <div className="notice compact"><ShieldCheck size={20}/> Your slot changes only if everyone approves and the office commits the exchange.</div>
        {(data.status === 'pending' || data.status === 'approved') && data.decision !== 'rejected' ? <div className="student-choices"><button className="button secondary" disabled={pending} onClick={()=>decide('rejected')}>Keep my slot</button><button className="button primary" disabled={pending||data.decision==='approved'} onClick={()=>decide('approved')}>{data.decision==='approved'?'Approved':'Accept new slot'}</button></div> : <div className={`notice ${['rejected','cancelled','expired'].includes(data.status) ? 'warning' : 'success'}`}>{data.status === 'rejected' ? <XCircle size={20}/> : <CheckCircle2 size={20}/>} {data.status === 'committed' ? 'Exchange confirmed by the office.' : ['rejected','cancelled','expired'].includes(data.status) ? 'Exchange closed. Your original booking is unchanged.' : 'Your decision is recorded. The office will confirm the exchange.'}</div>}
        
      </>}
    </div>
  </div>
}
