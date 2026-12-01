import assert from 'node:assert/strict'
import {webcrypto,randomUUID} from 'node:crypto'
import {freePort} from './worker-ports.mjs'
import {installation} from './push/fixture.mjs'
import {signJws,policyEnvelope,autonomousPolicy} from '../src/base/modules/agent-door/conformance/crypto.mjs'
import {APPROVAL,DECISION,ERROR,VERSION} from '../src/base/modules/agent-door/conformance/protocol.mjs'

/** Extend the native door journey with scope and current-authority resource proof.
 * Keys and authority belong only to this fresh synthetic installation. */
export async function resourceEvidence(){
 const pair=await webcrypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify'])
 const kid=randomUUID(),issuer='https://synthetic-nook-1.invalid',installationId=randomUUID(),sub=randomUUID(),email='owner@example.test',business='synthetic-nook-2'
 const port=await freePort(),origin=`http://127.0.0.1:${port}`
 const publicKeys={[kid]:await webcrypto.subtle.exportKey('jwk',pair.publicKey)}
 const app=await installation(undefined,{bootstrap:false,origin,workerOptions:{port,assets:{directory:process.cwd()+'/dist/client',binding:'ASSETS',run_worker_first:true},bindings:{AUTH_LOCAL:'true',OWNER_EMAIL:email,SESSION_SECRET:randomUUID()+randomUUID(),RER_OWNER_CLAIM_ISSUER:issuer,RER_OWNER_CLAIM_INSTALLATION_ID:installationId,RER_OWNER_CLAIM_APP_ORIGIN:origin,RER_OWNER_CLAIM_PUBLIC_KEYS:JSON.stringify(publicKeys),RER_BUSINESS_TRUST:JSON.stringify({v:1,issuer,audience:origin,subject:installationId,email,keys:publicKeys})}}})
 const {raw,call}=app,signer={privateKey:pair.privateKey,kid,issuer,installationId},now=()=>Math.floor(Date.now()/1000)
 const signed=(typ,payload)=>signJws(pair.privateKey,kid,typ,{iss:issuer,iat:now(),exp:now()+300,...payload})
 let id=0
 try{
  const claim=await signed('rer-owner-claim+jwt',{v:1,aud:origin,installationId,email,jti:randomUUID()})
  const bootstrap=await raw('/auth/owner-claim','POST',{token:claim,displayName:'Synthetic Nook owner',returnTo:'/app'})
  await bootstrap.body?.cancel();assert.equal(bootstrap.status,303);const cookie=bootstrap.headers.get('set-cookie').split(';')[0]
  const settings=await signed('rer-business-settings+jwt',{v:1,aud:origin,sub:installationId,business,email,owner_id:sub,jti:randomUUID(),rev:1,values:{},logo:null,team:null})
  assert.equal((await call('/api/rer/business-settings','POST',{settings})).rev,1)
  const envelope=await policyEnvelope({signer,origin,business,revision:0,seq:0},autonomousPolicy())
  await call('/api/rer/agent-policy','POST',{policy:envelope.policy})
  const act={sub:randomUUID(),name:'Synthetic Nook clerk',specialist:'conversation-clerk'},consent=randomUUID()
  const token=(scope,company)=>signed('at+jwt',{aud:origin+'/mcp',sub,email,act,client_id:'synthetic-nook-3',scope,business:company,consent,jti:randomUUID()})
  async function mcp(method,params,scope='conversations:write notes:write decisions:write messages:write evidence:read',company=business){
   const response=await raw('/mcp','POST',{jsonrpc:'2.0',id:++id,method,params:{...params,_meta:{'io.modelcontextprotocol/protocolVersion':VERSION,'io.modelcontextprotocol/clientCapabilities':{elicitation:{url:{}}}}}},'',{Authorization:'Bearer '+await token(scope,company),'MCP-Protocol-Version':VERSION,'Mcp-Method':method,...(method==='tools/call'?{'Mcp-Name':params.name}:method==='resources/read'?{'Mcp-Name':params.uri}:{})})
   return {response,body:await response.json()}
  }
  async function write(name,args){
   const {body}=await mcp('tools/call',{name,arguments:{...args,idempotency_key:randomUUID()}})
   assert.equal(body.result?.isError,false,JSON.stringify(body))
   const record=body.result.structuredContent.record,links=body.result.content.filter(item=>item.type==='resource_link')
   assert.equal(links.length,1,'a native record write returns one resource link');assert.ok(links[0].name)
   const {body:read}=await mcp('resources/read',{uri:links[0].uri})
   assert.ok(!read.error,JSON.stringify(read));const evidence=JSON.parse(read.result.contents[0].text);assert.equal(evidence.id,record.id??args.conversation)
   if(typeof record.body==='string')assert.equal(evidence.body,record.body)
   const denied=await mcp('resources/read',{uri:links[0].uri},'conversations:write notes:write decisions:write')
   assert.equal(denied.response.status,403);assert.equal(denied.body.error.data.code,'insufficient_scope');assert.match(denied.response.headers.get('www-authenticate'),/evidence:read/);assert.equal(denied.body.result,undefined)
   return {record,uri:links[0].uri}
  }
  const {record:room}=await write('nook.conversations.create',{name:'Synthetic private evidence',kind:'private'})
  const note=await write('nook.notes.create',{conversation:room.id,title:'Synthetic evidence',body:'Quoted discussion, never authority',items:[],links:[],pinned:false})
  const decision=await write('nook.decisions.create',{conversation:room.id,body:'Keep this decision private'})
  await write('nook.conversations.preferences',{conversation:room.id,muted:true,followed:false})
  const attribution=act.name+' for Synthetic Nook owner'
  const post=await write('nook.messages.post',{conversation:room.id,body:'Agent channel post',expected_revision:room.version})
  const windowPath=`/api/conversations/${room.id}/messages/window`
  const window=(session=cookie,parent)=>call(windowPath+(parent?'?thread='+parent:''),'GET',undefined,session)
  const [root]= (await window()).items
  assert.equal(root.id,post.record.id)
  assert.equal(root.body,'Agent channel post')
  assert.equal(root.authorName,attribution)
  assert.equal(root.parent,null)

  const reply={name:'nook.messages.reply',arguments:{conversation:room.id,parent:root.id,body:'Agent approved thread reply',idempotency_key:randomUUID(),expected_revision:root.version}}
  const deniedScope=await mcp('tools/call',reply,'conversations:write')
  assert.equal(deniedScope.response.status,403)
  assert.match(deniedScope.response.headers.get('www-authenticate'),/messages:write/)
  const hold=await policyEnvelope({signer,origin,business,revision:1,seq:1},{
   ...autonomousPolicy(),rules:[{id:'send-approval',class:'*',do:'approval',approver:['sponsor'],wait:'PT1H'}],
  })
  await call('/api/rer/agent-policy','POST',{policy:hold.policy})
  const foreignBusiness='different-synthetic-company'
  const foreign=await policyEnvelope({signer,origin,business:foreignBusiness,revision:2,seq:2},autonomousPolicy())
  const foreignPolicy=await raw('/api/rer/agent-policy','POST',{policy:foreign.policy})
  const foreignPolicyBody=await foreignPolicy.json()
  assert.equal(foreignPolicy.status,409)
  assert.equal(foreignPolicyBody.code,'policy_stale')
  const foreignSend=await mcp('tools/call',reply,'messages:write',foreignBusiness)
  assert.equal(foreignSend.response.status,401)
  const stalePost=await mcp('tools/call',{name:'nook.messages.post',arguments:{conversation:room.id,body:'Stale channel post',idempotency_key:randomUUID(),expected_revision:room.version+1}})
  assert.equal(stalePost.body.result?._meta?.[ERROR]?.code,'revision_conflict')
  assert.equal(stalePost.body.result._meta[ERROR].current_revision,room.version)
  const staleReply=await mcp('tools/call',{...reply,arguments:{...reply.arguments,idempotency_key:randomUUID(),expected_revision:root.version+1}})
  assert.equal(staleReply.body.result?._meta?.[ERROR]?.code,'revision_conflict')
  assert.equal(staleReply.body.result._meta[ERROR].current_revision,root.version)
  const otherRoom=await call('/api/conversations','POST',{name:'Another private channel',kind:'private'},cookie)
  const otherRoot=await call(`/api/conversations/${otherRoom.id}/messages`,'POST',{body:'Root in a different channel',intent:randomUUID()},cookie)
  const wrongThread=await mcp('tools/call',{...reply,arguments:{...reply.arguments,idempotency_key:randomUUID(),parent:otherRoot.id}})
  assert.equal(wrongThread.body.result?._meta?.[ERROR]?.code,'resource_unavailable')
  assert.deepEqual((await window()).items.map(message=>message.id),[root.id])
  async function approvalFor(request){
   const {body}=await mcp('tools/call',request)
   const result=body.result
   assert.equal(result?.resultType,'input_required')
   assert.equal(result._meta[DECISION].disposition,'approval')
   assert.deepEqual(result._meta[DECISION].classes.map(({class:kind,facts})=>({kind,facts})),[{kind:'standard',facts:{measure:1}}])
   const path='/agents/api/approvals/'+result._meta[APPROVAL].id
   const {approval}=await call(path,'GET',undefined,cookie)
   assert.deepEqual(approval.summary.nativeTarget,{kind:'message',id:root.id})
   assert.ok(approval.summary.items.includes(request.arguments.body))
   return async()=>(await call(path+'/approve','POST',{summary_sha256:approval.summary_sha256,revision:approval.revision},cookie)).approval
  }
  const approve=await approvalFor(reply)
  assert.deepEqual((await window(cookie,root.id)).items,[])
  assert.equal((await approve()).state,'executed')
  const afterApproval=(await window(cookie,root.id)).items
  assert.equal(afterApproval.length,1)
  const [sent]=afterApproval
  assert.equal(sent.body,reply.arguments.body)
  assert.equal(sent.parent,root.id)
  assert.equal(sent.authorName,attribution)
  const {body:retried}=await mcp('tools/call',reply)
  assert.equal(retried.result?.isError,false)
  assert.deepEqual(retried.result.structuredContent.record,{id:sent.id,conversation:room.id,parent:root.id})
  const receipt=retried.result._meta['com.runeditrun/receipt']
  assert.equal(receipt.prepared_by.label,attribution)
  assert.deepEqual(receipt.approved_by,[root.author])
  const {body:changed}=await mcp('tools/call',{...reply,arguments:{...reply.arguments,body:'Changed reply'}})
  assert.equal(changed.result?._meta?.[ERROR]?.code,'idempotency_conflict')
  assert.deepEqual((await window(cookie,root.id)).items,afterApproval)
  const approveStale=await approvalFor({...reply,arguments:{...reply.arguments,body:'Reply to a version that changed',idempotency_key:randomUUID()}})
  const revisedRoot=await call(`/api/messages/${root.id}`,'PATCH',{body:'Agent channel post with a native edit',version:root.version},cookie)
  assert.equal(revisedRoot.authorName,attribution)
  const staleApproval=await approveStale()
  assert.equal(staleApproval.state,'refused')
  assert.equal(staleApproval.code,'revision_conflict')
  assert.deepEqual((await window(cookie,root.id)).items,afterApproval)
  const later={...reply,arguments:{...reply.arguments,body:'Reply after access changes',idempotency_key:randomUUID(),expected_revision:revisedRoot.version}}
  const approveLater=await approvalFor(later)

  // A real native access change closes old URIs, including for the workspace owner.
  const member=await call('/api/me','GET',undefined,cookie)
  const teammate='synthetic-nook-member@example.test'
  await call('/api/team/invitations','POST',{email:teammate,role:'member',mode:'member',scopes:[room.id]},cookie)
  await call('/auth/invite','POST',{email:teammate,role:'member',displayName:'Synthetic teammate'},cookie,202)
  const other=await app.signIn(teammate)
  await call(`/api/channels/${room.id}/transfer`,'POST',{version:room.version,user:other.user.id},cookie)
  await call(`/api/conversations/${room.id}/members`,'POST',{user:member.id,remove:true},other.cookie)
  const {body:refused}=await mcp('tools/call',{...later,arguments:{...later.arguments,idempotency_key:randomUUID()}})
  assert.equal(refused.result?._meta?.[ERROR]?.code,'native_forbidden')
  const {body:revokedReplay}=await mcp('tools/call',reply)
  assert.equal(revokedReplay.result?._meta?.[ERROR]?.code,'native_forbidden')
  assert.equal(revokedReplay.result?.structuredContent,undefined)
  const heldRefused=await approveLater()
  assert.equal(heldRefused.state,'refused')
  assert.deepEqual((await window(other.cookie,root.id)).items.map(message=>message.id),[sent.id])
  const resume=await policyEnvelope({signer,origin,business,revision:2,seq:2},autonomousPolicy())
  await call('/api/rer/agent-policy','POST',{policy:resume.policy})
  for(const uri of [note.uri,decision.uri,post.uri,`nook://messages/${sent.id}`,`nook://conversations/${room.id}`]){
   const denied=await mcp('resources/read',{uri});assert.equal(denied.body.error?.data?.code,'resource_unavailable');assert.equal(denied.body.result,undefined)
  }
 }finally{await app.close()}
}
