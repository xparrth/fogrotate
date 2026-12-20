import { useEffect, useRef, useState } from 'react'
import { CloudFog, RefreshCw, AlertTriangle } from 'lucide-react'
import { appointmentRisk, riskLabel, routeAreas, useFogForecast, useWeatherHistory, visibilityRisk, ZONES } from '../fogWeather'
import type { Forecast, TravelProfile, ZoneId } from '../fogWeather'
import type { Booking } from '../workspaceApi'
import { api, displayTime, label } from '../workspaceApi'
export function ZoneSelect({value,onChange,disabled=false,title="Travel origin (optional)"}:{value:ZoneId|'';onChange:(v:ZoneId|'')=>void;disabled?:boolean;title?:string}){
  return <label>{title}<select value={value} disabled={disabled} onChange={e=>onChange(e.target.value as ZoneId|'')}><option value="">Not specified</option>{Object.entries(ZONES).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
}

export function RouteFields({value,onChange,disabled=false}:{value:TravelProfile;onChange:(v:TravelProfile)=>void;disabled?:boolean}){
  return <div className="route-fields"><ZoneSelect value={value.travel_zone??''} disabled={disabled} onChange={v=>onChange({...value,travel_zone:v||null,travel_via:null,travel_destination:null})}/>
    {value.travel_zone&&<><div className="form-columns"><ZoneSelect title="Via area (optional)" value={value.travel_via??''} disabled={disabled} onChange={v=>onChange({...value,travel_via:v===value.travel_zone||v===value.travel_destination?null:v||null})}/><ZoneSelect title="Office area (optional)" value={value.travel_destination??''} disabled={disabled} onChange={v=>onChange({...value,travel_destination:v||null,travel_via:v===value.travel_via?null:value.travel_via})}/></div>
    <label>Travel planning window (minutes)<input type="number" min="15" max="180" required value={value.travel_minutes??60} disabled={disabled} onChange={e=>onChange({...value,travel_minutes:Number(e.target.value)})}/></label></>}
  </div>
}
type Estimate={duration_seconds:number;baseline_seconds:number;traffic_difference_seconds:number;distance_m:number;departure_time:string;source:string}
export function DrivingEstimate({base,token,appointment}:{base:string;token:string;appointment:Booking}){
  const [estimate,setEstimate]=useState<Estimate|null>(null)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const identity=[appointment.appointment_id,appointment.slot.starts_at,...routeAreas(appointment),appointment.travel_minutes].join(':')
  const [resultKey,setResultKey]=useState('')
  if(!appointment.travel_zone||!appointment.travel_destination||appointment.travel_zone===appointment.travel_destination)return null
  const load=async()=>{setBusy(true);setEstimate(null);setError('');setResultKey(identity)
    try{setEstimate(await api<Estimate>(base,'student-travel',token,{}))}
    catch(e){setError((e as Error).message)}
    finally{setBusy(false)}}
  return <div className="fog-estimate"><button type="button" className="button secondary" disabled={busy} onClick={()=>void load()}>{busy?'Checking…':'Check driving estimate'}</button>
    {resultKey===identity&&error&&<p className="subtle" role="status">{error}</p>}
    {resultKey===identity&&estimate&&<div className="notice compact"><div><strong>{Math.ceil(estimate.duration_seconds/60)} min estimated drive</strong><div>{(estimate.distance_m/1000).toFixed(1)} km · departure {displayTime(estimate.departure_time)}</div><small>Baseline {Math.ceil(estimate.baseline_seconds/60)} min. Traffic difference {Math.round(estimate.traffic_difference_seconds/60)} min. This is not a fog-specific delay.</small></div></div>}
  </div>
}

export function StudentWeather({forecast,appointment,preview=false}:{forecast:Forecast|null;appointment:Booking;preview?:boolean}){
  const [clock,setClock]=useState(Date.now)
  useEffect(()=>{const timer=setInterval(()=>setClock(Date.now()),30000);return()=>clearInterval(timer)},[])
  const result=appointmentRisk(forecast,appointment,clock)
  const [notifications,setNotifications]=useState(()=>typeof Notification!=='undefined'&&Notification.permission==='granted')
  const [notificationMessage,setNotificationMessage]=useState('')
  const lastNotification=useRef('')
  const warning=result?.risk==='high'||result?.risk==='moderate'
  const notificationKey=warning&&!preview?`${appointment.appointment_id}:${appointment.slot.starts_at}:${result.zone.id}:${result.risk}`:''
  useEffect(()=>{
    if(!notifications||!notificationKey||lastNotification.current===notificationKey||typeof Notification==='undefined'||Notification.permission!=='granted')return
    lastNotification.current=notificationKey
    try{new Notification('FogRotate travel advisory',{body:'Reduced visibility is forecast near your selected travel area. Open your appointment to review your availability.',tag:'fogrotate-travel-advisory'})}
    catch{/* The in-page advisory is always shown, even on unsupported browsers. */}
  },[notifications,notificationKey])
  const enable=async()=>{
    try{const status=await Notification.requestPermission();setNotifications(status==='granted');setNotificationMessage(status==='granted'?'Browser notifications enabled for this open tab.':'Browser notifications were not enabled.')}
    catch{setNotificationMessage('Browser notifications are unavailable.')}
  }
  if(!appointment.travel_zone) return null
  return <div className="fog-student"><p className="subtle">{routeAreas(appointment).map(z=>ZONES[z]).join(' → ')} · {appointment.travel_minutes??60} min planning window</p>
    {!result?<p className="subtle">Weather outlook unavailable for this appointment's travel window.</p>:<div role={warning?'alert':'status'} className={`notice ${result.risk==='low'?'compact':'warning'}`}>
    <CloudFog size={20}/><div><strong>{riskLabel[result.risk]} forecast in {result.zone.name}</strong><div>{Math.round(result.point.visibility_m!)} m visibility · {displayTime(result.point.time)} (IST)</div>
    {warning&&<p>If this may affect your arrival, update your availability below. Your booking will not move without your approval.</p>}
    <small>Model forecast, selected route areas. {result.complete?'':'Partial forecast coverage. '}Not a predicted travel delay.</small></div>
    </div>}
    {!preview&&typeof Notification!=='undefined'&&!notifications&&<button type="button" className="button secondary" onClick={()=>void enable()}>Enable browser alerts</button>}
    {!preview&&notifications&&<small>Browser alerts enabled while this tab is open.</small>}
    {notificationMessage&&<small role="status">{notificationMessage}</small>}
  </div>
}
export function FogMonitor({base,appointments=[]}:{base:string;appointments?:Booking[]}){
  const {forecast,error,loading,reload}=useFogForecast(base)
  const {snapshots,error:historyError}=useWeatherHistory(base,forecast?.fetched_at)
  const [historyOpen,setHistoryOpen]=useState(false)
  const [clock,setClock]=useState(Date.now)
  useEffect(()=>{const timer=setInterval(()=>setClock(Date.now()),30000);return()=>clearInterval(timer)},[])
  const [offset,setOffset]=useState(0)
  const [selected,setSelected]=useState<ZoneId>('central')
  const [routeId,setRouteId]=useState('')
  const times=forecast?.zones[0]?.hours.filter(p=>Date.parse(p.time)+3600000>clock).map(p=>p.time)??[]
  const nowTime=times[Math.min(offset,Math.max(0,times.length-1))]
  const zones=forecast?.zones??[]
  const routeBooking=appointments.find(a=>a.appointment_id===routeId)
  const route=routeBooking?routeAreas(routeBooking):[]
  const affected=appointments.flatMap(a=>{const risk=appointmentRisk(forecast,a,clock);return risk&&(risk.risk==='high'||risk.risk==='moderate')?[{a,risk}]:[]}).sort((a,b)=>Date.parse(a.a.slot.starts_at)-Date.parse(b.a.slot.starts_at))
  const untracked=appointments.filter(a=>Date.parse(a.slot.starts_at)>clock&&!a.travel_zone).length
  const assessed=appointments.filter(a=>appointmentRisk(forecast,a,clock)?.complete).length
  const upcoming=appointments.filter(a=>Date.parse(a.slot.starts_at)>clock).length
  const current=zones.find(z=>z.id===selected)
  const point=current?.hours.find(p=>p.time===nowTime)
  return <section className="panel fog-monitor">
    <div className="section-heading"><div><h2><CloudFog size={21}/> Delhi NCR visibility outlook</h2><p>Forecast samples by travel area</p></div><button className="button secondary" onClick={reload} disabled={loading}><RefreshCw size={15}/> {loading?'Loading…':'Refresh'}</button></div>
    {error&&<div className="notice warning" role="status">{error}</div>}
    {forecast&&<><div className="fog-toolbar"><label>Forecast hour (IST)<select value={Math.min(offset,Math.max(0,times.length-1))} onChange={e=>setOffset(Number(e.target.value))}>{times.map((t,i)=><option value={i} key={t}>{displayTime(t)}</option>)}</select></label><small>Open-Meteo · fetched {displayTime(forecast.fetched_at)}</small></div>
      {appointments.some(a=>a.travel_zone)&&<label className="fog-route-select">Inspect a booking route<select value={routeBooking?routeId:''} onChange={e=>setRouteId(e.target.value)}><option value="">All areas</option>{appointments.filter(a=>a.travel_zone).map(a=><option key={a.appointment_id} value={a.appointment_id}>{label(a)} · {displayTime(a.slot.starts_at)}</option>)}</select></label>}
      {route.length>0&&<p className="subtle">Selected route areas: {route.map(id=>ZONES[id]).join(' → ')}</p>}
      <div className="fog-split"><div className="fog-map" aria-label="Geographic sample points across Delhi NCR"><span className="fog-north">N ↑</span>
        {zones.map(z=>{const p=z.hours.find(h=>h.time===nowTime);return <button key={z.id} type="button" title={`${z.name}: ${riskLabel[visibilityRisk(p)]}`} aria-label={z.name+': '+riskLabel[visibilityRisk(p)]} aria-pressed={selected===z.id} className={`fog-pin ${visibilityRisk(p)} ${selected===z.id?'selected':''} ${route.includes(z.id)?'route-point':''}`} style={{left:`${10+(z.lon-77)/.5*80}%`,top:`${10+(28.78-z.lat)/.36*80}%`}} onClick={()=>setSelected(z.id)}><span>{route.includes(z.id)?(route.indexOf(z.id)+1)+". ":""}{z.name}</span></button>})}
        <span className="fog-map-caption">{route.length?"Selected area sequence · not a road route":"Coordinate samples · not a street map"}</span></div>
      <div className="fog-zone-list">{zones.map(z=>{const p=z.hours.find(h=>h.time===nowTime);return <button type="button" className={`fog-zone ${selected===z.id?'selected':''}`} key={z.id} onClick={()=>setSelected(z.id)}><span><i className={`fog-dot ${visibilityRisk(p)}`}/>{z.name}</span><strong>{p?.visibility_m!=null?Math.round(p.visibility_m).toLocaleString('en-IN')+' m':'—'}</strong></button>})}</div></div>
      <div className="fog-key"><span><i className="fog-dot high"/> &lt;500 m</span><span><i className="fog-dot moderate"/> &lt;1,500 m or fog code</span><span><i className="fog-dot low"/> Higher visibility</span><span><i className="fog-dot unknown"/> Unknown</span></div>
      {current&&<div className="notice compact"><strong>{current.name}</strong> — {riskLabel[visibilityRisk(point)]}{point?.visibility_m!=null?` (${Math.round(point.visibility_m)} m)`:''}{point?.weather_code===45||point?.weather_code===48?' · Fog forecast':''}</div>}
      <p className="subtle">Regional model visibility can also be reduced by haze or other weather. Samples may share a model grid cell; this is not street-level fog tracking or route guidance.</p>
    </>}
    <div className="fog-history"><button type="button" className="button secondary" onClick={()=>setHistoryOpen(v=>!v)}>{historyOpen?'Hide':'View'} forecast history</button>
      {historyOpen&&<><h3>{ZONES[selected]} · last 48 hours</h3><p className="subtle">Archived hourly model estimates collected by FogRotate, not measured sensor history.</p>
        {historyError?<p role="status">{historyError}</p>:snapshots.length===0?<p>No history yet. The timeline grows as forecasts are collected.</p>:<div className="fog-history-list">{snapshots.flatMap(snapshot=>{const p=snapshot.zones.find(z=>z.id===selected);return p?[<div key={snapshot.time} className="fog-history-row"><span>{displayTime(snapshot.time)}</span><div className="fog-history-track">{p.visibility_m!==null&&<div className={`fog-history-bar ${visibilityRisk({...p,time:snapshot.time})}`} style={{width:`${Math.min(100, Math.max(1,p.visibility_m/10000*100))}%`}}/>}</div><strong>{p.visibility_m===null?'—':Math.round(p.visibility_m)+' m'}</strong></div>]:[]})}</div>}
      </>}
    </div>
    {appointments.length>0&&<div className="fog-risk"><h3><AlertTriangle size={18}/> Travel-area alerts {forecast?`(${affected.length})`:''}</h3><p className="subtle">Upcoming bookings checked across their selected route areas and travel planning window. {untracked} upcoming without a travel area. {forecast?upcoming-assessed:upcoming} not fully assessed (missing area or forecast coverage).</p>
      {!forecast?<p>Awaiting the forecast.</p>:affected.length===0?<p>No low-visibility warnings found in covered travel windows.</p>:affected.map(({a,risk})=><div className="consent-row" key={a.appointment_id}><div><strong>{label(a)}</strong><div className="swap-time">{routeAreas(a).map(z=>ZONES[z]).join(" → ")} · {displayTime(a.slot.starts_at)} · {risk.zone.name}: {Math.round(risk.point.visibility_m!)} m{risk.complete?"":" · partial coverage"}</div></div><button type="button" className="button secondary" onClick={()=>setRouteId(a.appointment_id)}>Inspect route</button><span className="status delayed">{riskLabel[risk.risk]}</span></div>)}</div>}
  </section>
}
