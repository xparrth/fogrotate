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
export function appointmentRisk(forecast: Forecast | null, a: Pick<Booking, 'travel_zone' | 'slot'>, now=Date.now()) {
  if (!forecast || !a.travel_zone || Date.parse(a.slot.starts_at)<=now) return undefined
  const zone=forecast.zones.find(z=>z.id===a.travel_zone)
  const end=Date.parse(a.slot.starts_at)
  // One-hour planning window, not a route or estimated arrival time.
  const start=Math.max(end-3600000,now)
  const points=zone?.hours.filter(p=>Date.parse(p.time)<end+1 && Date.parse(p.time)+3600000>start)
  if (!points?.length) return undefined
  const alert=points.find(p=>visibilityRisk(p)==='high')??points.find(p=>visibilityRisk(p)==='moderate')
  if (alert) return {risk:visibilityRisk(alert), point:alert, zone:zone!}
  const known=points.find(p=>visibilityRisk(p)==='low')
  if (points.some(p=>visibilityRisk(p)==='unknown')||!known) return undefined
  // Don't say clear if the forecast doesn't cover the full planning window.
  if (Date.parse(points[0].time)>start || Date.parse(points[points.length-1].time)+3600000<end) return undefined
  return {risk:'low' as Risk,point:known,zone:zone!}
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
