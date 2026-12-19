import { useEffect, useState } from 'react'
import { ArrowRight, CheckCircle2, CloudFog, ShieldCheck, XCircle, LoaderCircle } from 'lucide-react'
import { getStudentReview } from '../engine'
import type { StudentReviewData } from '../engine'

export function StudentReview({ invite, baseUrl }: { invite: string; baseUrl: string }) {
  const [data, setData] = useState<StudentReviewData | null>(null)
  const [pending, setPending] = useState(true)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    getStudentReview(baseUrl, invite).then(result => { if (active) setData(result) }).catch(e => {
      if (active) setError(e instanceof Error ? e.message : 'Invitation unavailable')
    }).finally(() => { if (active) setPending(false) })
    return () => { active = false }
  }, [baseUrl, invite])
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
        <p>Another student has been delayed by winter fog. Would you be willing to exchange your appointment time?</p>
        <div className="student-time"><div><span>Current appointment</span><strong>{data.fromSlot}</strong></div><ArrowRight size={23}/><div><span>Proposed appointment</span><strong>{data.targetSlot}</strong></div></div>
        <div className="notice compact"><ShieldCheck size={20}/> Your slot changes only if everyone approves and the office commits the exchange.</div>
        {data.decision === 'pending' && data.status === 'pending' ? <div className="student-choices"><button className="button secondary" disabled={pending} onClick={()=>decide('rejected')}>Keep my slot</button><button className="button primary" disabled={pending} onClick={()=>decide('approved')}>Accept new slot</button></div> : <div className={`notice ${data.status === 'rejected' ? 'warning' : 'success'}`}>{data.status === 'rejected' ? <XCircle size={20}/> : <CheckCircle2 size={20}/>} {data.status === 'committed' ? 'Exchange confirmed by the office.' : data.status === 'rejected' ? 'Exchange cancelled. Your original booking is unchanged.' : 'Your decision is recorded. The office will confirm the exchange.'}</div>}
        <p className="review-privacy">Demo invitation · You can review only your own proposed move. No student accounts or real notifications are used.</p>
      </>}
    </div>
  </div>
}
