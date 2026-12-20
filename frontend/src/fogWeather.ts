import { useEffect, useState } from 'react'
import type { Booking } from './workspaceApi'
export const ZONES = {
  north: 'Rohini', 'north-east': 'Shahdara', west: 'Dwarka', central: 'Central Delhi',
  south: 'South Delhi', noida: 'Noida', gurugram: 'Gurugram', ghaziabad: 'Ghaziabad',
} as const
export type ZoneId = keyof typeof ZONES
export type WeatherPoint = { time: string; visibility_m: number | null; weather_code: number | null }
export type Zone = { id: ZoneId; name: string; lat: number; lon: number; model_lat?: number; model_lon?: number; hours: WeatherPoint[] }
export type Forecast = { source: string; fetched_at: string; zones: Zone[] }
export type Risk = 'low' | 'moderate' | 'high' | 'unknown'
export const riskLabel: Record<Risk, string> = { low: 'Higher visibility', moderate: 'Reduced visibility', high: 'Very low visibility', unknown: 'Unknown' }
export function visibilityRisk(p?: WeatherPoint): Risk {
  if (!p || p.visibility_m === null || !Number.isFinite(p.visibility_m) || p.visibility_m < 0) return 'unknown'
  if (p.visibility_m < 500) return 'high'
  if (p.visibility_m < 1500 || p.weather_code === 45 || p.weather_code === 48) return 'moderate'
  return 'low'
}
export type TravelProfile = Pick<Booking,'travel_zone'|'travel_via'|'travel_destination'|'travel_minutes'>
export function routeAreas(a: TravelProfile): ZoneId[] {
  if (!a.travel_zone) return []
  return [...new Set([a.travel_zone,a.travel_via,a.travel_destination].filter((z):z is ZoneId=>!!z))]
}
export function appointmentRisk(forecast: Forecast | null, a: TravelProfile & Pick<Booking,'slot'>, now=Date.now()) {
  const end=Date.parse(a.slot.starts_at)
  if (!forecast || !a.travel_zone || end<=now || !Number.isFinite(end) ||
      !Number.isFinite(Date.parse(forecast.fetched_at)) || now-Date.parse(forecast.fetched_at)>900000) return undefined
  const start=Math.max(end-(a.travel_minutes??60)*60000,now)
  const areas=routeAreas(a)
  const observations: {zone:Zone;point:WeatherPoint;risk:Risk}[]=[]
  let complete=true
  for (const id of areas){
    const zone=forecast.zones.find(z=>z.id===id)
    if(!zone){complete=false;continue}
    const points=zone.hours.filter(p=>Date.parse(p.time)<=end && Date.parse(p.time)+3600000>start)
      .sort((a,b)=>Date.parse(a.time)-Date.parse(b.time))
    let covered=start
    for(const point of points){
      const risk=visibilityRisk(point)
      observations.push({zone,point,risk})
      if(Date.parse(point.time)>covered || risk==='unknown')complete=false
      covered=Math.max(covered,Date.parse(point.time)+3600000)
    }
    if(covered<end)complete=false
  }
  const order={high:0,moderate:1,low:2,unknown:3}
  const ranked=observations.filter(o=>o.risk!=='unknown').sort((a,b)=>order[a.risk]-order[b.risk] ||
      (a.point.visibility_m??Infinity)-(b.point.visibility_m??Infinity))
  const worst=ranked[0]
  if(!worst || (!complete&&worst.risk==='low'))return undefined
  return {...worst,complete,areas}
}
export type Snapshot = {time:string;captured_at:string;zones:{id:ZoneId;visibility_m:number|null;weather_code:number|null}[]}
export function useWeatherHistory(base:string,refreshKey?:string) {
  const [snapshots,setSnapshots]=useState<Snapshot[]>([])
  const [error,setError]=useState('')
  useEffect(()=>{
    let active=true
    const c=new AbortController()
    fetch(`${base.replace(/\/$/,'')}/api/v1/weather/history`,{signal:AbortSignal.any([c.signal,AbortSignal.timeout(10000)])})
      .then(r=>{if(!r.ok)throw Error();return r.json()})
      .then(r=>{if(active){if(!Array.isArray(r.snapshots))throw Error();setSnapshots(r.snapshots);setError('')}})
      .catch(()=>{if(active){setSnapshots([]);setError('Forecast history unavailable.')}})
    return()=>{active=false;c.abort()}
  },[base,refreshKey])
  return {snapshots,error}
}
export function useFogForecast(base: string) {
  const [forecast,setForecast]=useState<Forecast|null>(null)
  const [error,setError]=useState('')
  const [loading,setLoading]=useState(true)
  const [refresh,setRefresh]=useState(0)
  useEffect(()=>{
    let active=true
    let controller: AbortController | undefined
    const load=async()=>{
      controller?.abort()
      controller=new AbortController()
      const request=controller
      try{
        const response=await fetch(`${base.replace(/\/$/,'')}/api/v1/weather`,{signal:AbortSignal.any([request.signal,AbortSignal.timeout(15000)])})
        if(!response.ok)throw Error('Forecast provider unavailable.')
        const result=await response.json() as Forecast
        if(!Array.isArray(result.zones)||!result.zones.length||!Number.isFinite(Date.parse(result.fetched_at))) throw Error('Invalid weather response.')
        if(active && !request.signal.aborted){setForecast(result);setError('')}
      }catch{if(active&&!request.signal.aborted){setError('Live forecast unavailable. No new weather risk can be assessed.');setForecast(null)}}
      finally{if(active&&!request.signal.aborted)setLoading(false)}
    }
    void load()
    const timer=window.setInterval(load,300000)
    return()=>{active=false;controller?.abort();clearInterval(timer)}
  },[base,refresh])
  return {forecast,error,loading,reload:()=>{setLoading(true);setRefresh(x=>x+1)}}
}
