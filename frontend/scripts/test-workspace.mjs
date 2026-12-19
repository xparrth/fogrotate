import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const server = await createServer({ server: { middlewareMode: true, ws: false }, appType: 'custom' })
try {
  const { sampleSchedule, api } = await server.ssrLoadModule('/src/workspaceApi.ts')
  const { CycleGraph } = await server.ssrLoadModule('/src/components/CycleGraph.tsx')
  const sample = sampleSchedule(30, 10, 3)
  assert.equal(sample.appointments.length, 30)
  assert.equal(sample.available_slots.length, 3)
  assert.equal(new Set([...sample.appointments.map(a=>a.slot.slot_id), ...sample.available_slots.map(s=>s.slot_id)]).size, 33)
  assert.equal(sampleSchedule(125, 17, 0).appointments.length, 125)
  for (const length of [2, 3, 10, 17]) {
    const ids = Array.from({length}, (_, i) => String(i))
    const appointments = ids.map(id => ({id, studentName: 'Student '+id}))
    const proposal = {
      cycleIds: ids, status: 'pending', consents: Object.fromEntries(ids.map(id=>[id,'pending'])),
      edges: ids.map((id,i)=>({fromId:id,toId:ids[(i+1)%length],fromName:'Student '+id,fromSlot:'09:00',targetSlot:'09:20'})),
    }
    const markup = renderToStaticMarkup(createElement(CycleGraph,{appointments,proposal}))
    assert.match(markup, new RegExp(length+'-person directed'))
    assert(!markup.includes('NaN'))
  }
  console.log('PASS: configurable samples, open slots, 2/3/10/17-person cycle rendering')
  if (process.argv.includes('--api')) {
    const base='http://127.0.0.1:3000'
    const workspace=await api(base,'sessions',undefined,{workspace:true})
    const saved=await api(base,'schedule',workspace.session_token,{revision:0,...sample})
    assert.equal(saved.disrupted_count,1)
    assert.equal(saved.recommendations.length,1)
    assert.equal(saved.recommendations[0].moves.length,10)
    const slots=await api(base,'booking',workspace.booking_token)
    assert.equal(slots.available_slots.length,3)
    const booked=await api(base,'booking',workspace.booking_token,{student_name:'Student test',slot_id:slots.available_slots[0].slot_id,allow_exchange:true})
    assert.equal(booked.appointment.student_name,'Student test')
    assert.equal((await api(base,'booking',workspace.booking_token)).available_slots.length,2)
    const current=await api(base,'session',workspace.session_token)
    const pid=current.recommendations[0].proposal_id
    const plan=await api(base,'proposals',workspace.session_token,{proposal_id:pid})
    assert.equal(Object.keys(plan.invitations).length,10)
    const invites=Object.values(plan.invitations)
    for (const invite of invites.slice(0,-1)) await api(base,'review',invite,{decision:'approved'})
    await assert.rejects(api(base,'commit',workspace.session_token,{proposal_id:pid}))
    await api(base,'review',invites.at(-1),{decision:'approved'})
    const committed=await api(base,'commit',workspace.session_token,{proposal_id:pid})
    assert.equal(committed.disrupted_count,0)
    assert.equal(committed.schedule.appointments.length,31)
    const stored=await api(base,'session',workspace.session_token)
    assert.deepEqual(stored.schedule,committed.schedule)
    assert.equal(new Set(stored.schedule.appointments.map(a=>a.slot.slot_id)).size,31)
    console.log('PASS: actual frontend sample through HTTP API, 10-person atomic recovery, student claims open slot')
  }
} finally {
  await server.close()
}
