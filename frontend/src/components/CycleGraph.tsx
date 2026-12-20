import type { Appointment, ExchangeProposal } from '../types'

export function CycleGraph({ appointments, proposal }: { appointments: Appointment[]; proposal: ExchangeProposal }) {
  const size = proposal.cycleIds.length
  const isPair = size === 2
  const done = proposal.status === 'committed'
  const aborted = proposal.status === 'aborted'
  const color = done ? '#147b65' : aborted ? '#a26823' : '#4276b8'
  // Larger cycles need a responsive ring rather than three hard-coded points.
  if (size === 1 || size > 40) return <ol className="large-cycle" aria-label={`${size}-person directed exchange`}>
    {proposal.edges.map(e=><li key={e.fromId}><strong>{e.fromName}</strong> · {e.fromSlot} → {e.targetSlot}</li>)}
  </ol>
  const radius = Math.max(170, size*22)
  const side = 2*radius+130
  const center = side/2
  const coords = isPair ? [[95, 96], [325, 96]] : size === 3 ? [[210, 48], [322, 176], [98, 176]] :
    proposal.cycleIds.map((_,i)=>[center+radius*Math.sin(i*2*Math.PI/size),center-radius*Math.cos(i*2*Math.PI/size)])
  const points = new Map(proposal.cycleIds.map((id, i) => [id, coords[i]]))
  return <div className={`cycle-graph ${size>3?'expanded':''} ${size>16?'scrollable-cycle':''}`}>
    <svg style={size>16?{minWidth:side}:undefined} viewBox={isPair ? '0 0 420 192' : size === 3 ? '0 0 420 242' : `0 0 ${side} ${side}`} role="img" aria-label={`${proposal.cycleIds.length}-person directed appointment exchange`}>
      <defs><marker id="cycle-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill={color}/></marker></defs>
      {proposal.edges.map((e) => {
        const [x1,y1] = points.get(e.fromId)!
        const [x2,y2] = points.get(e.toId)!
        const dx=x2-x1, dy=y2-y1, d=Math.hypot(dx,dy)
        const sx=x1+dx/d*39, sy=y1+dy/d*39, tx=x2-dx/d*40, ty=y2-dy/d*40
        const mx=(sx+tx)/2, my=(sy+ty)/2
        const bend = isPair ? -Math.sign(dx)*47 : 0
        return <g key={e.fromId}><title>{`${e.fromName}: ${e.fromSlot} → ${e.targetSlot}`}</title><path d={isPair ? `M${sx} ${sy} Q${mx} ${my+bend*2} ${tx} ${ty}` : `M${sx} ${sy} L${tx} ${ty}`} stroke={color} strokeWidth="2.6" strokeDasharray={done ? undefined : '5 4'} fill="none" markerEnd="url(#cycle-arrow)"/>{size<=3&&<><rect x={mx-37} y={my+bend-12} width="74" height="24" rx="7" fill="#fff" stroke="#dce5ee"/><text x={mx} y={my+bend+4} textAnchor="middle" fontSize="11" fontWeight="700" fill={color}>{e.targetSlot.split(',').at(-1)?.trim()}</text></>}</g>
      })}
      {proposal.cycleIds.map(id => {
        const [x,y] = points.get(id)!
        const a=appointments.find(item=>item.id===id)
        const e=proposal.edges.find(item=>item.fromId===id)!
        const consent=proposal.consents[id]
        const ring=consent==='approved'?'#147b65':consent==='declined'?'#b56b28':color
        return <g key={id}><title>{`${a?.studentName??id}: ${e.fromSlot} → ${e.targetSlot}`}</title><circle cx={x} cy={y} r="35" fill="#fff" stroke={ring} strokeWidth="2.5"/><text x={x} y={y-4} textAnchor="middle" fontSize="13" fill="#263b52" fontWeight="800">{a?.studentName.startsWith('Sample student ') ? 'Student ' + a.studentName.split(' ').at(-1) : (a?.studentName??id).split(' ')[0].slice(0,11)}</text><text x={x} y={y+13} textAnchor="middle" fontSize="10" fill="#64788a">{e.fromSlot.split(',').at(-1)?.trim()}</text><text x={x} y={y+49} textAnchor="middle" fontSize="11" fill={ring} fontWeight="700">{done ? e.targetSlot.split(',').at(-1)?.trim() : consent}</text></g>
      })}
    </svg>
  </div>
}
