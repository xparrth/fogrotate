import type { Appointment, ExchangeProposal } from '../types'


interface CycleGraphProps {
  appointments: Appointment[]
  proposal: ExchangeProposal | null
}

export function CycleGraph({ appointments, proposal }: CycleGraphProps) {
  const byId = new Map(appointments.map((a) => [a.id, a]))

  if (!proposal) {
    return (
      <div className="flex flex-col items-center justify-center h-64 rounded-xl border border-dashed border-slate-700 bg-slate-900/50 text-center px-6">
        <div className="w-12 h-12 rounded-full bg-slate-800 flex items-center justify-center mb-3 text-sky-400 font-semibold text-lg">
          G
        </div>
        <p className="text-sm font-medium text-slate-200">No Active Recovery Cycle</p>
        <p className="text-xs text-slate-400 mt-1 max-w-xs">
          Mark a student as fog-delayed or load the 3-way scenario, then run DFS Cycle Recovery to visualize the directed exchange graph.
        </p>
      </div>
    )
  }

  const nodes = proposal.cycleIds
  const count = nodes.length
  const cx = 210
  const cy = 140
  const radius = count === 2 ? 95 : 88

  const positions = nodes.map((id, idx) => {
    const angle = (idx * 2 * Math.PI) / count - Math.PI / 2
    return {
      id,
      x: cx + radius * Math.cos(angle),
      y: cy + radius * Math.sin(angle),
      apt: byId.get(id)!,
      consent: proposal.consents[id],
    }
  })

  const posById = new Map(positions.map((p) => [p.id, p]))

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-2 pb-2 text-xs text-slate-400">
        <span>Directed Cycle ({count}-Way Exchange)</span>
        <span className="font-mono text-sky-400 max-w-full truncate" title={proposal.id}>{proposal.id.length > 16 ? `${proposal.id.slice(0, 12)}…` : proposal.id}</span>
      </div>
      <svg viewBox="0 0 420 280" className="w-full h-64">
        <defs>
          <marker
            id="arrow-active"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#38bdf8" />
          </marker>
          <marker
            id="arrow-committed"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#34d399" />
          </marker>
        </defs>

        {proposal.edges.map((edge) => {
          const from = posById.get(edge.fromId)!
          const to = posById.get(edge.toId)!
          const dx = to.x - from.x
          const dy = to.y - from.y
          const dist = Math.hypot(dx, dy) || 1
          const pad = 34
          const x1 = from.x + (dx / dist) * pad
          const y1 = from.y + (dy / dist) * pad
          const x2 = to.x - (dx / dist) * pad
          const y2 = to.y - (dy / dist) * pad
          const mx = (x1 + x2) / 2
          const my = (y1 + y2) / 2
          const isCommitted = proposal.status === 'committed'

          return (
            <g key={`${edge.fromId}-${edge.toId}`}>
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={isCommitted ? '#34d399' : '#38bdf8'}
                strokeWidth="2.5"
                strokeDasharray={isCommitted ? undefined : '6 6'}
                className={isCommitted ? '' : 'animate-dash'}
                markerEnd={isCommitted ? 'url(#arrow-committed)' : 'url(#arrow-active)'}
              />
              <rect
                x={mx - 34}
                y={my - 11}
                width="68"
                height="20"
                rx="6"
                fill="#0f172a"
                stroke="#1e293b"
              />
              <text
                x={mx}
                y={my + 3}
                textAnchor="middle"
                className="fill-sky-300 text-[10px] font-mono"
              >
                {edge.targetSlot}
              </text>
            </g>
          )
        })}

        {positions.map((node) => {
          const ringColor =
            node.consent === 'approved'
              ? '#34d399'
              : node.consent === 'declined'
                ? '#fb7185'
                : node.apt.status === 'delayed'
                  ? '#f59e0b'
                  : '#38bdf8'

          const initials = node.apt.studentName
            .split(' ')
            .map((part) => part[0])
            .join('')
            .slice(0, 2)

          return (
            <g key={node.id}>
              <circle
                cx={node.x}
                cy={node.y}
                r="28"
                fill="#0f172a"
                stroke={ringColor}
                strokeWidth="3"
              />
              <text
                x={node.x}
                y={node.y - 2}
                textAnchor="middle"
                className="fill-white text-xs font-semibold"
              >
                {initials}
              </text>
              <text
                x={node.x}
                y={node.y + 12}
                textAnchor="middle"
                className="fill-slate-400 text-[9px] font-mono"
              >
                {node.apt.slotTime.replace(' AM', '')}
              </text>
              <text
                x={node.x}
                y={node.y + 42}
                textAnchor="middle"
                className="fill-slate-200 text-[11px] font-medium"
              >
                {node.apt.studentName.split(' ')[0]}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}
