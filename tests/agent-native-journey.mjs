import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'

/** Conformance-only native read witnesses; every mutation remains in the real service. */
export async function afterStep({phase,step,result,request,origin,cookie,database}){
 if(['decision','revise-decision'].includes(step.id)){
  const record=result.record,db=await database('DB')
  const activity=await db.prepare('SELECT agent_name,sponsor_name,approvers FROM nook_agent_activity WHERE resource=? AND version=? ORDER BY at DESC LIMIT 1').bind(record.id,record.version).first()
  const response=await request(new URL(`/api/outcomes/${record.id}/versions`,origin).href,{headers:{Cookie:cookie}})
  const history=await response.json()
  if(!activity||!history.items.some(version=>version.version===record.version&&version.actorName===`${activity.agent_name} for ${activity.sponsor_name}`))throw Error('Decision history attribution differs')
  if(phase==='held'&&!JSON.parse(activity.approvers).some(person=>person.name===activity.sponsor_name))throw Error('Decision named approval differs')
  return
 }
 if(!['note','revise','revert'].includes(step.id))return
 const record=result.record
 const response=await request(new URL(`/api/conversations/${record.conversation}/notes/${record.id}`,origin).href,{headers:{Cookie:cookie}})
 if(!response.ok)throw Error('Native note witness unavailable')
 const native=await response.json(),db=await database('DB')
 const activity=await db.prepare('SELECT agent_name,sponsor_name,approvers FROM nook_agent_activity WHERE resource=? AND version=? ORDER BY at DESC LIMIT 1').bind(record.id,record.version).first()
 if(native.pinned&&native.pinnedByLabel!==`${activity?.agent_name} for ${activity?.sponsor_name}`)throw Error('Native pin attribution differs')
 if(!activity||native.body!==record.body||native.version!==record.version||native.preparedBy!==`${activity.agent_name} for ${activity.sponsor_name}`)throw Error('Native preparer attribution differs')
 const history=await request(new URL(`/api/conversations/${record.conversation}/notes/${record.id}/history`,origin).href,{headers:{Cookie:cookie}})
 const versions=await history.json()
 if(!versions.items.some(version=>version.version===record.version&&version.actorName===native.preparedBy))throw Error('Native history attribution differs')
 if(phase==='held'&&JSON.parse(activity.approvers).length)throw Error('Review must not invent a prior human approval')
}

// Each NOOK-053 visit starts with only the channel name and checklist title.
async function openChecklist(mcp,channel,title){
 const scope='conversations:read notes:read'
 const {body:discovery}=await mcp('server/discover',{},scope)
 assert.ok(discovery.result.capabilities.tools)
 const {body:catalog}=await mcp('tools/list',{},scope)
 const tools=new Map(catalog.result.tools.map(tool=>[tool.name,tool]))
 const schema=tools.get('nook.notes.list').inputSchema
 assert.deepEqual(schema.required,['conversation'])
 assert.deepEqual(Object.keys(schema.properties).sort(),['after','conversation'])
 assert.equal(schema.additionalProperties,false)
 assert.equal(schema.properties.after.type,'string')
 async function read(name,args){
  assert.ok(tools.has(name),name)
  const {body}=await mcp('tools/call',{name,arguments:args},scope)
  assert.equal(body.result?.isError,false,name)
  return body.result.structuredContent.record
 }
 const rooms=await read('nook.conversations.list',{})
 const {id:conversation}=rooms.items.find(room=>room.name===channel)
 const pages=[]
 let after
 do{
  const page=await read('nook.notes.list',after===undefined?{conversation}:{conversation,after})
  assert.ok(!pages.some(previous=>previous.cursor===page.cursor),'note cursor must advance')
  pages.push(page)
  after=page.cursor
 }while(after!==null)
 const matches=pages.flatMap(page=>page.items).filter(note=>note.title===title)
 assert.equal(matches.length,1)
 const note=await read('nook.notes.read',{conversation,id:matches[0].id})
 assert.equal(note.version,matches[0].version)
 return {pages,note}
}

async function checklistJourney({mcp,native}){
 const channel='Lighthouse operations',title='North pier closing checklist'
 const room=await native('/api/conversations','POST',{name:channel,kind:'private'})
 const path=`/api/conversations/${room.id}/notes`,blank={body:'',items:[],links:[],pinned:false}
 const created=[]
 for(let i=1;i<=53;i++)created.push((await native(path,'POST',{...blank,title:'Shift log '+i})).id)
 created.sort()
 async function channelPages(){
  const first=await native(path)
  assert.equal(first.items.length,50)
  assert.equal(first.cursor,first.items.at(-1).id)
  const second=await native(path+'?after='+encodeURIComponent(first.cursor))
  assert.equal(second.items.length,3)
  assert.equal(second.cursor,null)
  assert.deepEqual([...first.items,...second.items].map(note=>note.id),created)
  return [first,second]
 }
 // IDs are random. Turn the middle note on page two into the checklist.
 const target=(await channelPages())[1].items[1]
 const items=[
  {id:'radio',text:'Return the radio',checked:false},
  {id:'gate',text:'Lock the pier gate',checked:false},
 ]
 const saved=await native(path+'/'+target.id,'PATCH',{...blank,title,items,version:target.version})
 const visits=[]
 async function checkVisit(expected,next){
  const nativePages=await channelPages()
  assert.equal(nativePages[1].items[1].title,title)
  const {pages,note}=await openChecklist(mcp,channel,title)
  const pageIds=({cursor,items})=>({cursor,ids:items.map(item=>item.id)})
  const listed=pages.map(pageIds)
  assert.deepEqual(listed,nativePages.map(pageIds))
  assert.deepEqual(note,expected)
  assert.equal(note.items.find(item=>!item.checked).text,next)
  visits.push({pages:listed,id:note.id,version:note.version,items:note.items,next})
 }
 await checkVisit(saved,items[0].text)
 const revised=await native(path+'/'+saved.id,'PATCH',{...blank,title,version:saved.version,items:[{...items[0],checked:true},items[1]]})
 assert.equal(revised.version,saved.version+1)
 await checkVisit(revised,items[1].text)
 if(process.env.NOOK_EVIDENCE_DIR){
  await mkdir(process.env.NOOK_EVIDENCE_DIR,{recursive:true})
  await writeFile(join(process.env.NOOK_EVIDENCE_DIR,'agent-note-cursor.json'),JSON.stringify({channel,conversation:room.id,title,visits},null,2)+'\n')
 }
}

export default async function({database}){
 await (await import('./agent-resource-evidence.mjs')).resourceEvidence(checklistJourney)
 const db=await database('DB')
 const binding=await db.prepare('SELECT b.claim_id,s.owner_id FROM oa_bootstrap b JOIN bs_settings s ON s.singleton=b.singleton WHERE b.singleton=1').first()
 if(!binding?.owner_id)throw Error('Signed owner binding missing')
 const moved=await db.prepare('SELECT 1 FROM nook_agent_activity WHERE sponsor<>? LIMIT 1').bind(binding.claim_id).first()
 if(moved)throw Error('Native sponsor binding moved')
 const approved=await db.prepare("SELECT sponsor,approvers FROM nook_agent_activity WHERE json_array_length(approvers)>0 ORDER BY at DESC LIMIT 1").first()
 if(!approved)throw Error('Native approval witness missing')
 for(const person of JSON.parse(approved.approvers)){
  const native=await db.prepare('SELECT display_name FROM oa_operators WHERE id=?').bind(person.id).first()
  if(native?.display_name!==person.name)throw Error('Native named approver differs')
 }
 return {ok:true}
}
