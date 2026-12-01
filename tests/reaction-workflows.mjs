import assert from 'node:assert/strict'
import {until} from './push/fixture.mjs'

export async function reactionWorkflowJourney({post,get,request,owner,member,outsider,registered,check,restart,wakeHub,validateArchive}){
 await check('NOOK-026 reaction requests survive a Worker restart, run once per source, and stop on pause',async()=>{
  const assignee=await registered('WorkflowAssignee')
  const room=(await post('/api/conversations',{name:'Request intake',kind:'private',participants:[owner.user.id,assignee.user.id]},member.cookie)).data
  const other=(await post('/api/conversations',{name:'Unrelated requests',kind:'private'},outsider.cookie)).data
  const path=`/api/channels/${room.id}/reaction-workflow`
  const draft={emoji:'✅',assignee:assignee.user.id,body:'Review the intake and confirm next steps.'}
  const change=(action,version,status=200,cookie=member.cookie)=>request(path,{method:'PATCH',body:{...draft,action,version},cookie,status}).then(r=>r.data)
  const state=async()=>(await get(path,member.cookie)).data
  const say=async(body,conversation=room.id,cookie=member.cookie)=>(await post(`/api/conversations/${conversation}/messages`,{body,intent:crypto.randomUUID()},cookie)).data
  const react=(message,cookie,emoji=draft.emoji,add=true,status=200)=>post(`/api/messages/${message.id}/reactions`,{emoji,add},cookie,status).then(r=>r.data)
  const outcomes=async(conversation=room.id,cookie=assignee.cookie)=>(await get(`/api/conversations/${conversation}/outcomes`,cookie)).data
  const before=await say('Already reacted before publish')
  await react(before,member.cookie)
  await get(path,outsider.cookie,403)
  await get(`/api/channels/${other.id}/reaction-workflow`,owner.cookie,403)
  await post(path+'/preview',draft,assignee.cookie,403)
  await change('publish',0,403,assignee.cookie)
  await post(path+'/preview',{...draft,assignee:outsider.user.id},member.cookie,400)
  assert.deepEqual((await post(path+'/preview',draft,member.cookie)).data,{
   channel:room.name,assignee:{id:assignee.user.id,name:assignee.user.name},emoji:draft.emoji,body:draft.body,
  })
  assert.deepEqual(await state(),{workflow:null,runs:[]},'preview changes nothing')
  assert.equal((await change('publish',0)).workflow.state,'published')
  await change('publish',0,409)
  await react(before,member.cookie)
  const wrong=await say('Different reaction')
  await react(wrong,assignee.cookie,'🎉')
  const unrelated=await say('Different channel',other.id,outsider.cookie)
  await react(unrelated,outsider.cookie)
  assert.deepEqual((await state()).runs,[],'neither an old retry, another emoji nor another channel enqueues work')
  assert.deepEqual(await outcomes(),[])
  assert.deepEqual(await outcomes(other.id,outsider.cookie),[])

  const source=await say('Two reactions, one request')
  await react(source,outsider.cookie,draft.emoji,true,403)
  await Promise.all([react(source,member.cookie),react(source,assignee.cookie)])
  assert.equal((await get(`/api/messages/${source.id}/reactions`,member.cookie)).data[0].count,2)
  assert.deepEqual((await state()).runs.map(r=>[r.source,r.state]),[[source.id,'pending']])
  assert.deepEqual(await outcomes(),[],'the test drops the post-commit hint before restart')
  await restart()
  assert.equal((await state()).runs[0].state,'pending','the queued run survived disposal of the Worker')
  const [pending]=await until(async()=>{const found=await outcomes();return found.length&&found},'durable alarm creates the request after restart without a hint',75_000)
  assert.equal((await outcomes()).length,1)
  assert.deepEqual([pending.kind,pending.status,pending.author,pending.assignee,pending.body,pending.source],
   ['commitment','proposed',member.user.id,assignee.user.id,draft.body,source.id])
  assert.ok((await get('/api/attention',assignee.cookie)).data.items.some(i=>i.outcome?.id===pending.id&&i.reason==='commitment-proposal'))
  assert.deepEqual((await state()).runs.map(r=>[r.state,r.outcome]),[['requested',pending.id]])
  await react(source,member.cookie,draft.emoji,false)
  await react(source,member.cookie)
  assert.equal((await state()).runs.length,1,'removing and re-adding keeps the same run')

  const queued=await say('Queued before pause')
  await react(queued,member.cookie)
  await change('pause',1,403,assignee.cookie)
  assert.equal((await change('pause',1)).workflow.state,'paused')
  const paused=await say('Added after pause')
  await react(paused,assignee.cookie)
  await restart()
  await wakeHub()
  const stopped=await until(async()=>(await state()).runs.find(r=>r.source===queued.id&&r.state==='stopped'),'stopped run')
  assert.match(stopped.reason,/paused/)
  assert.ok(!(await state()).runs.some(r=>r.source===paused.id),'a reaction after pause queues nothing')
  assert.deepEqual((await outcomes()).map(o=>o.id),[pending.id],'pause leaves the original request awaiting acceptance')
  assert.equal((await outcomes())[0].status,'proposed')
  const accept=(cookie,status)=>request('/api/outcomes/'+pending.id,{method:'PATCH',body:{action:'accept',version:1},cookie,status})
  await accept(member.cookie,403)
  assert.equal((await accept(assignee.cookie,200)).data.status,'accepted')

  assert.equal((await change('publish',2)).workflow.version,3)
  const denied=await say('Posting permission changes before the request')
  await react(denied,assignee.cookie)
  await request(`/api/channels/${room.id}/posting`,{method:'PATCH',body:{version:1,level:'admins',replies:'everyone',people:[]},cookie:owner.cookie})
  await wakeHub()
  const failed=await until(async()=>(await state()).runs.find(r=>r.source===denied.id&&r.state==='failed'),'forbidden request')
  assert.match(failed.reason,/posting permissions/)
  assert.deepEqual((await outcomes()).map(o=>o.id),[pending.id])
  await change('pause',3)
  await request('/api/messages/'+source.id,{method:'PATCH',body:{version:source.version,delete:true},cookie:member.cookie})
  assert.equal((await outcomes())[0].source,null)
  await post('/api/conversations/'+room.id+'/messages',{body:'A member can still reply',parent:denied.id,intent:crypto.randomUUID()},member.cookie)

  // A request from automation still needs attention if the publisher is its assignee.
  await request(path,{method:'PATCH',body:{...draft,action:'publish',version:4,assignee:owner.user.id},cookie:owner.cookie})
  const own=await say('Have a teammate trigger the request',room.id,owner.cookie)
  await react(own,member.cookie)
  await wakeHub()
  const self=await until(async()=>(await outcomes()).find(o=>o.source===own.id),'request for the publisher')
  assert.equal(self.assignee,owner.user.id)
  assert.ok((await get('/api/attention',owner.cookie)).data.items.some(i=>i.outcome?.id===self.id&&i.reason==='commitment-proposal'))
  await validateArchive()
 })
}
