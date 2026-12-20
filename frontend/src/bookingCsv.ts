import {newId} from './workspaceApi'
import type {Booking} from './workspaceApi'
const header='student_name,student_id,service,resource,starts_at,duration_minutes,earliest_start,latest_start,allow_exchange,priority,max_shift_minutes'.split(',')
export function parseBookingCsv(text:string):Booking[]{
 if(new TextEncoder().encode(text).length>512*1024)throw Error('CSV exceeds 512 KB.')
 const rows:string[][]=[];let row:string[]=[],field='',quoted=false
 const source=text.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n')
 for(let i=0;i<source.length;i++){const c=source[i];if(c==='"'){if(quoted&&source[i+1]==='"'){field+='"';i++}else if(quoted||field==='')quoted=!quoted;else throw Error('Invalid CSV quotation.')}else if(c===','&&!quoted){row.push(field);field=''}else if(c==='\n'&&!quoted){row.push(field);if(row.some(Boolean))rows.push(row);row=[];field=''}else field+=c}
 if(quoted)throw Error('Unclosed CSV quotation.')
 row.push(field);if(row.some(Boolean))rows.push(row)
 if(rows.shift()?.map(v=>v.trim()).join(',')!==header.join(','))throw Error('Use the provided CSV template.')
 if(!rows.length)throw Error('No bookings found.')
 return rows.map((r,i)=>{const [name,id,service,resource,starts,duration,earliest,latest,allow,priority,maxShift]=r.map(v=>v.trim());const time=(v:string)=>/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})$/.test(v)&&Number.isFinite(Date.parse(v));if(r.length!==header.length||![name,id,service,resource].every(v=>v.length>=1&&v.length<=80)||![starts,earliest,latest].every(time)||Date.parse(earliest)>Date.parse(latest)||!['true','false'].includes(allow)||!Number.isInteger(Number(duration))||Number(duration)<1||Number(duration)>240||!['1','2','3'].includes(priority)||!(maxShift===''||Number.isInteger(Number(maxShift))&&Number(maxShift)>=1&&Number(maxShift)<=1440))throw Error(`Invalid CSV row ${i+2}.`);return {appointment_id:newId(),participant_id:newId(),student_name:name,student_id:id,slot:{slot_id:newId(),service_id:service,resource_id:resource,starts_at:starts,duration_minutes:Number(duration)},earliest_start:earliest,latest_start:latest,allow_exchange:allow==='true',priority:Number(priority),max_shift_minutes:maxShift?Number(maxShift):null,version:0}})
}
