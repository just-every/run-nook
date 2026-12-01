import {test} from 'node:test'
import assert from 'node:assert/strict'
import {installation,until} from './push/fixture.mjs'
import {createPortability,readArchive} from '@runeditrun/rer/modules/portability'
import {productPolicy} from '../src/platform/portability-policy.mjs'
import {migrationHistory} from './migration-history.mjs'
import {pollsBrowser} from './polls-browser.mjs'

// NOOK-070 polls through the real Worker, local D1 and the archive service. No outbound edge exists: any send fails the test.
test('NOOK-070 named and anonymous polls count one vote set per member, enforce conversation access, export and restore results, and erase votes',{timeout:240000},async()=>{
 const app=await installation(async()=>new Response(null,{status:201}),{workerOptions:{assets:{directory:process.cwd()+'/dist/client',binding:'ASSETS',run_worker_first:true}}}),{call,db,ownerCookie,origin}=app;let restore
 try{
  const room=await call('/api/conversations','POST',{name:'Launch review polls',kind:'private'},ownerCookie),other=await call('/api/conversations','POST',{name:'Other team',kind:'private'},ownerCookie)
  const ana=await app.invite('Ana-Poll',room.id),lee=await app.invite('Lee-Poll',room.id),kim=await app.invite('Kim-Poll',room.id),outsider=await app.invite('Morgan-Poll',other.id)
  const make=(who,over={})=>call(`/api/conversations/${room.id}/polls`,'POST',{question:'Which day should the launch review happen?',options:['Tuesday','Wednesday','Thursday'],multiple:false,anonymous:true,closes:null,intent:crypto.randomUUID(),...over},who.cookie??who),poll=(id,who=ownerCookie)=>call('/api/polls/'+id,'GET',undefined,who.cookie??who)
  const vote=(id,choices,who,status=200)=>call(`/api/polls/${id}/vote`,'POST',{choices},who.cookie,status),counts=p=>p.options.map(o=>o.count)
  const names=p=>p.options.map(o=>o.voters.map(v=>v.name))
  const exportRequest={scope:'conversation',conversationId:room.id,custodyAccepted:true}
  const outcomes=async()=>(await db.prepare('SELECT count(*) AS n FROM nook_outcomes').first()).n
  const messages=async()=>(await call(`/api/conversations/${room.id}/messages`,'GET',undefined,ownerCookie)).length

  // Creation validates the clause's bounds and posts exactly one message.
  const bad=async(over,status=400)=>call(`/api/conversations/${room.id}/polls`,'POST',{question:'Bounded?',options:['Yes','No'],multiple:false,anonymous:true,closes:null,intent:crypto.randomUUID(),...over},ana.cookie,status)
  const base=await messages()
  await bad({options:['Only one']});await bad({options:Array.from({length:21},(_,i)=>'Option '+i)});await bad({options:['Same','same']});await bad({closes:Date.now()-1000});await bad({multiple:'yes'});await bad({extra:true});await bad({anonymous:'named'})
  await call(`/api/conversations/${room.id}/polls`,'POST',{question:'Outside',options:['Yes','No'],multiple:false,anonymous:false,closes:null,intent:crypto.randomUUID()},outsider.cookie,403)
  assert.equal(await messages(),base,'refused polls create nothing')
  const intent=crypto.randomUUID(),named=await make(ana,{intent,anonymous:false}),again=await make(ana,{intent,anonymous:false})
  assert.equal(named.poll,true);assert.equal(again.id,named.id,'a retried create is one poll');assert.equal(await messages(),base+1,'one poll is one message')
  await call(`/api/conversations/${room.id}/polls`,'POST',{question:'Which day should the launch review happen?',options:['Tuesday','Wednesday','Thursday'],multiple:false,anonymous:true,closes:null,intent},ana.cookie,409)
  await call(`/api/conversations/${room.id}/polls`,'POST',{question:'Which day should the launch review happen?',options:['Tuesday','Wednesday','Thursday','Friday'],multiple:false,anonymous:false,closes:null,intent},ana.cookie,409)
  const listed=(await call(`/api/conversations/${room.id}/messages`,'GET',undefined,lee.cookie)).find(m=>m.id===named.id);assert.equal(listed.poll,true)

  // One vote set per member, changeable until close; named polls show voters to members.
  await vote(named.id,[1],ana);await vote(named.id,[1,2],lee,400);await vote(named.id,[4],lee,400);await vote(named.id,[2],lee)
  let shown=await poll(named.id,lee);assert.equal(shown.anonymous,false);assert.deepEqual(counts(shown),[1,1,0]);assert.deepEqual(shown.mine,[2]);assert.deepEqual(names(shown),[['Ana-Poll'],['Lee-Poll'],[]])
  const openExport=await call('/api/readable-exports','POST',exportRequest,lee.cookie)
  await vote(named.id,[3],ana);shown=await poll(named.id,lee);assert.deepEqual(counts(shown),[0,1,1],'changing a vote replaces it');assert.deepEqual(names(shown),[[],['Lee-Poll'],['Ana-Poll']]);assert.equal(shown.voters,2)
  await call(`/api/readable-exports/${openExport.id}/step`,'POST',{},lee.cookie,409)
  assert.equal(await outcomes(),0,'a vote is never a decision or an accepted commitment')

  // A person who is not a member, or no longer one, cannot vote and sees nothing.
  await vote(named.id,[1],outsider,403);await call('/api/polls/'+named.id,'GET',undefined,outsider.cookie,403)
  await call('/api/readable-exports','POST',exportRequest,outsider.cookie,403)
  await vote(named.id,[1],kim)
  const revokedExport=await call('/api/readable-exports','POST',exportRequest,kim.cookie)
  await call('/api/team/remove','POST',{user:kim.user.id,conversation:room.id},ownerCookie)
  await vote(named.id,[2],kim,403);await call('/api/polls/'+named.id,'GET',undefined,kim.cookie,403)
  await call(`/api/readable-exports/${revokedExport.id}/step`,'POST',{},kim.cookie,403)

  // Anonymous, multiple choice, with a close time: members see counts and their own vote, never who voted for what.
  const anonymous=await make(ana,{question:'Which rooms should we book?',options:['Atrium','Studio','Library'],multiple:true,anonymous:true,closes:Date.now()+3600_000})
  await vote(anonymous.id,[1,2],ana);await vote(anonymous.id,[2],lee)
  for(const who of [ana,lee,{cookie:ownerCookie}]){const view=await poll(anonymous.id,who.cookie);assert.equal(view.anonymous,true);assert.deepEqual(counts(view),[1,2,0]);assert.ok(view.options.every(o=>!('voters' in o)));assert.doesNotMatch(JSON.stringify(view),/Ana-Poll|Lee-Poll/);assert.ok(!JSON.stringify(view).includes(ana.user.id)&&!JSON.stringify(view).includes(lee.user.id))}
  assert.deepEqual((await poll(anonymous.id,ana.cookie)).mine,[1,2]);assert.deepEqual((await poll(anonymous.id,lee.cookie)).mine,[2]);await vote(anonymous.id,[3],lee);assert.deepEqual((await poll(anonymous.id,lee.cookie)).mine,[3]);await vote(anonymous.id,[2],lee);assert.deepEqual(counts(await poll(anonymous.id)),[1,2,0],'an anonymous voter may change their own vote until close')
  const custody=await db.prepare('SELECT * FROM nook_poll_votes WHERE message=? AND voter=?').bind(anonymous.id,lee.user.id).first();assert.equal(typeof custody.sealed,'string');assert.equal('position' in custody,false,'person-to-choice custody stores no plaintext choice');
  assert.equal((await db.prepare("SELECT count(*) AS n FROM nook_events WHERE kind='poll' AND actor IS NOT NULL").first()).n,0,'no event names a voter')

  // Close: only the creator or a manager, then final. The close time moves through the database, never by waiting.
  await call(`/api/polls/${named.id}/close`,'POST',{},lee.cookie,403)
  const closed=await call(`/api/polls/${named.id}/close`,'POST',{},ownerCookie);assert.equal(closed.open,false);assert.deepEqual(counts(closed),[1,1,1],'a vote cast before removal stays counted')
  const final=await poll(named.id,lee);assert.equal(final.open,false);assert.deepEqual(counts(final),[1,1,1]);assert.deepEqual(names(final),[['Kim-Poll'],['Lee-Poll'],['Ana-Poll']])
  await vote(named.id,[1],ana,409);await call(`/api/polls/${named.id}/close`,'POST',{},ownerCookie,409)
  await db.prepare('UPDATE nook_polls SET closes=? WHERE message=?').bind(Date.now()-1000,anonymous.id).run()
  assert.equal((await poll(anonymous.id)).open,false);await vote(anonymous.id,[3],ana,409);assert.deepEqual(counts(await poll(anonymous.id)),[1,2,0])

  // A restricted poster cannot create a poll; nothing is written.
  const version=async()=>(await call(`/api/channels/${room.id}/details`,'GET',undefined,ownerCookie)).version,before=await messages()
  await call(`/api/channels/${room.id}/posting`,'PATCH',{version:await version(),level:'admins',replies:'same',people:[]},ownerCookie)
  await call(`/api/conversations/${room.id}/polls`,'POST',{question:'Allowed?',options:['Yes','No'],multiple:false,anonymous:true,closes:null,intent:crypto.randomUUID()},lee.cookie,403)
  assert.equal(await messages(),before);assert.equal((await db.prepare('SELECT count(*) AS n FROM nook_polls').first()).n,2)

  // Readable export: counts for every poll, voters for the named poll only.
  const exportRecords=async(who)=>{
   let job=await call('/api/readable-exports','POST',exportRequest,who)
   for(let n=0;!job.complete&&n<100;n++)job=await call(`/api/readable-exports/${job.id}/step`,'POST',{},who)
   assert.ok(job.complete)
   assert.ok(job.omissions.some(omission=>omission.code==='anonymous-ballots'))
   const records=[]
   for(const page of (await call(`/api/readable-exports/${job.id}/index`,'GET',undefined,who)).items){
    const path=`/api/readable-exports/${job.id}/pages/${page.ordinal}`,result=await call(path,'GET',undefined,who)
    if(result.records.some(r=>r.type==='poll_votes'))await call(path,'GET',undefined,outsider.cookie,404)
    records.push(...result.records)
   }
   return records
  }
  let exported=await exportRecords(lee.cookie)
  const namedResult=exported.find(r=>r.type==='polls'&&r.data.message===named.id).data
  assert.equal(namedResult.anonymous,0);assert.deepEqual(namedResult.options.map(o=>o.count),[1,1,1])
  const namedBallots=exported.filter(r=>r.type==='poll_votes').map(({data})=>data).sort((a,b)=>a.name.localeCompare(b.name))
  assert.deepEqual(namedBallots,[
   {conversation:room.id,message:named.id,voter:ana.user.id,name:'Ana-Poll',choices:[3]},
   {conversation:room.id,message:named.id,voter:kim.user.id,name:'Kim-Poll',choices:[1]},
   {conversation:room.id,message:named.id,voter:lee.user.id,name:'Lee-Poll',choices:[2]},
  ])
  const exportedAnonymous=exported.find(r=>r.type==='polls'&&r.data.message===anonymous.id).data
  assert.deepEqual(exportedAnonymous.options.map(o=>o.count),[1,2,0]);assert.equal(exportedAnonymous.anonymous,1);assert.ok(exportedAnonymous.options.every(o=>!('voters' in o)))

  // A named poll follows its message when the group moves to a private channel.
  const group=await call('/api/conversations','POST',{name:'Poll planning',kind:'dm',participants:[kim.user.id,outsider.user.id]},ana.cookie)
  const groupCloses=Date.now()+3600_000
  const groupPoll=await call(`/api/conversations/${group.id}/polls`,'POST',{question:'Group planning?',options:['One','Two'],multiple:true,anonymous:false,closes:groupCloses,intent:crypto.randomUUID()},ana.cookie)
  await vote(groupPoll.id,[1,2],ana);await vote(groupPoll.id,[2],kim);await vote(groupPoll.id,[],ana)
  await call('/api/polls/'+groupPoll.id,'GET',undefined,ownerCookie,403)
  const moved=await call(`/api/conversations/${group.id}/convert`,'POST',{name:'Poll planning channel',version:group.version},ana.cookie)
  assert.ok((await call(`/api/conversations/${moved.id}/messages`,'GET',undefined,kim.cookie)).some(message=>message.id===groupPoll.id&&message.poll))
  const movedPoll=await poll(groupPoll.id,kim)
  assert.equal(movedPoll.open,true);assert.deepEqual(counts(movedPoll),[0,1]);assert.deepEqual(names(movedPoll),[[],['Kim-Poll']])
  await call('/api/polls/'+groupPoll.id,'GET',undefined,ownerCookie,403)
  await call('/api/readable-exports','POST',{...exportRequest,conversationId:moved.id},ownerCookie,403)

  // Operational restore preserves active and closed named polls and restores anonymous counts as a closed snapshot.
  const sorted=async(source,table)=>(await source.prepare(`SELECT * FROM ${table} ORDER BY 1,2,3`).all()).results,service=await createPortability({db,buckets:{FILES:await app.mf.getR2Bucket('FILES')},policy:await productPolicy(db)}),exportId=await service.exports.create(),records=[]
  try{while((await service.exports.advance(exportId,{maxParts:16})).phase==='building'){};for await(const record of readArchive(await service.exports.download(exportId)))records.push(record)}finally{await service.exports.abort(exportId)}
  restore=await installation(async()=>{assert.fail('restoring polls must emit no external effect')},{bootstrap:false})
  const importer=await createPortability({db:restore.db,buckets:{FILES:await restore.mf.getR2Bucket('FILES')},policy:await productPolicy(restore.db),migrations:migrationHistory(await productPolicy(restore.db))}),importId=await importer.imports.create(records[0])
  for(const record of records)if(record.kind==='part')await importer.imports.uploadPart(importId,record.index,record)
  const end=records.at(-1);await importer.imports.finalize(importId,{contentHash:end.contentHash,archiveHash:end.archiveHash})
  for(const table of ['nook_poll_options','nook_poll_named_votes'])assert.deepEqual(await sorted(restore.db,table),await sorted(db,table),table+' restores exactly')
  assert.equal((await sorted(restore.db,'nook_poll_named_votes')).length,4)
  assert.deepEqual(await sorted(restore.db,'nook_polls'),(await sorted(db,'nook_polls')).map(row=>row.anonymous?{...row,closed_at:row.closed_at??row.created}:row))
  assert.deepEqual(await sorted(restore.db,'nook_poll_votes'),[],'sealed person-to-choice custody never enters an archive')
  assert.ok(!records.some(part=>part.items?.some(item=>item.table==='nook_poll_votes')),'operational exports omit anonymous ballots')
  assert.ok((await restore.db.prepare('SELECT closed_at FROM nook_polls WHERE message=?').bind(named.id).first()).closed_at,'a restored closed poll stays closed')
  assert.deepEqual(await restore.db.prepare('SELECT closes,closed_at,closed_by FROM nook_polls WHERE message=?').bind(groupPoll.id).first(),{closes:groupCloses,closed_at:null,closed_by:null},'an open named poll keeps its deadline and open state')
  await restore.close();restore=undefined

  // Erasure removes both kinds of ballots and their counts. Erasing the question removes the whole poll.
  await call(`/api/channels/${room.id}/posting`,'PATCH',{version:await version(),level:'everyone',replies:'everyone',people:[]},ownerCookie)
  const erase=async(kind,target)=>{let receipt=await call('/api/erasures','POST',{kind,target,confirmation:'ERASE'},ownerCookie);for(let n=0;receipt.state!=='complete'&&n<60;n++)receipt=await call(`/api/erasures/${receipt.id}/resume`,'POST',{},ownerCookie);assert.equal(receipt.state,'complete');await until(async()=>!(await db.prepare("SELECT 1 FROM nook_erasure_receipts WHERE state<>'complete' UNION ALL SELECT 1 FROM nook_erasure_work").first()),'erasure settled',60_000)}
  await erase('member',lee.user.id)
  assert.deepEqual(counts(await poll(named.id)),[1,0,1],'named votes leave with the member');assert.deepEqual(counts(await poll(anonymous.id)),[1,1,0],'erasure removes the erased member’s sealed vote from aggregate counts')
  assert.deepEqual(names(await poll(named.id)),[['Kim-Poll'],[],['Ana-Poll']])
  assert.equal((await db.prepare('SELECT count(*) AS n FROM nook_poll_votes WHERE voter=?').bind(lee.user.id).first()).n,0)
  assert.equal((await db.prepare('SELECT count(*) AS n FROM nook_poll_votes v JOIN nook_polls p ON p.message=v.message WHERE p.message=?').bind(anonymous.id).first()).n,1,'only the unaffected member’s sealed vote survives')
  exported=await exportRecords(ownerCookie);assert.ok(!exported.some(r=>r.type==='poll_votes'&&r.data.voter===lee.user.id))
  await erase('message',named.id)
  await call('/api/polls/'+named.id,'GET',undefined,ownerCookie,404)
  assert.equal((await db.prepare('SELECT (SELECT count(*) FROM nook_polls WHERE message=?1)+(SELECT count(*) FROM nook_poll_options WHERE message=?1)+(SELECT count(*) FROM nook_poll_named_votes WHERE message=?1) AS n').bind(named.id).first()).n,0,'erasing the message erases its poll')
  assert.deepEqual(counts(await poll(anonymous.id)),[1,1,0])

  // The screens at both widths: create, vote from a second person, live counts, close, final count.
  await fetch(origin+'/setup',{method:'POST',redirect:'manual',headers:{cookie:ownerCookie,origin,'content-type':'application/x-www-form-urlencoded'},body:'confirm=yes'})
  if(!process.argv.includes('--without-browser'))await pollsBrowser({origin,owner:{cookie:ownerCookie},member:ana,room})
 }finally{await restore?.close();await app.close()}
})
