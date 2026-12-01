import assert from 'node:assert/strict'
import {signIn} from './auth-support.mjs'
import {confirmationLink,deliveredMail,holdMailResponse,setMailStatus} from './mail-edge.mjs'

// Real app routes, admission and D1, with mail captured only at the fake provider.
export async function runInvitationRequests({origin,ownerCookie,call,json,review,publicOther,member,guest,outsider,stamp}){
 const own='/api/people/invitation-requests',queue='/api/team/invitation-requests'
 const memberOptions={cookie:member.cookie}
 const submit=(body,options=memberOptions)=>json(own,{...options,method:'POST',body})
 const list=async(options=memberOptions)=>(await json(own,options)).items
 const email=`requested-${stamp}@example.test`,declineEmail=`decline-${stamp}@example.test`
 const deliveries=address=>deliveredMail(origin).filter(mail=>mail.to===address).length
 const adminEmail=`request-admin-${stamp}@example.test`
 await call('/api/team/invitations',{method:'POST',body:{email:adminEmail,role:'admin',scopes:[review.id]}})
 await call('/auth/invite',{method:'POST',body:{email:adminEmail,displayName:'Request reviewer',role:'admin'},status:202})
 const admin=await signIn(origin,adminEmail,{requestLink:false}),adminOptions={cookie:admin.cookie}
 const decision=(id,body,options=adminOptions)=>json(queue+'/'+id,{...options,method:'PATCH',body})

 await call(own,{cookie:'',status:401})
 await call(own,{cookie:guest.cookie,status:403})
 await call(own,{method:'POST',body:{email,name:'Requested teammate'},cookie:guest.cookie,status:403})
 await call(own,{...memberOptions,method:'POST',body:{email:'bad-address',name:'Requested teammate'},status:400})
 await call(own,{...memberOptions,method:'POST',body:{email,name:'Requested teammate',scopes:[publicOther.id]},status:400})
 await call(queue,{...memberOptions,status:403})
 await submit({email,name:'Requested teammate'})
 await submit({email:email.toUpperCase(),name:'Duplicate submission'})
 await submit({email:declineEmail,name:'Declined teammate'})
 const pending=await list(),requested=pending.find(item=>item.email===email),declined=pending.find(item=>item.email===declineEmail)
 assert.equal(pending.filter(item=>item.email===email).length,1,'repeat requests do not create another pending entry')
 assert.equal(requested.status,'pending')
 assert.ok(!(await list({cookie:outsider.cookie})).some(item=>item.id===requested.id),'a different member cannot read this request')
 assert.equal((await json(queue,adminOptions)).items.find(item=>item.id===requested.id).requester,member.user.name)
 assert.equal((await json(queue)).items.find(item=>item.id===requested.id).status,'pending')
 assert.equal(deliveries(email),0,'submitting a request sends no mail')

 await call(queue+'/'+requested.id,{...memberOptions,method:'PATCH',body:{action:'approve',scopes:[review.id]},status:403})
 await call(queue+'/'+requested.id,{...adminOptions,method:'PATCH',body:{action:'approve',scopes:[publicOther.id]},status:400})
 const approve={action:'approve',scopes:[review.id]}
 // The provider's rejection invalidates the original token. A later approval
 // can send a usable invitation, without leaving the request marked approved.
 setMailStatus(origin,400)
 try{await call(queue+'/'+requested.id,{...adminOptions,method:'PATCH',body:approve,status:503})}
 finally{setMailStatus(origin,202)}
 assert.equal((await list()).find(item=>item.id===requested.id).status,'pending')
 assert.equal(deliveries(email),0)

 const concurrent=await Promise.all([decision(requested.id,approve),decision(requested.id,approve)])
 assert.ok(concurrent.some(result=>result.status==='approved'))
 assert.ok(concurrent.every(result=>['sending','approved'].includes(result.status)))
 assert.equal((await decision(requested.id,{action:'approve',scopes:[publicOther.id]},{cookie:ownerCookie})).status,'approved')
 assert.equal(deliveries(email),1,'concurrent and repeated approvals send exactly one invitation')
 assert.equal((await list()).find(item=>item.id===requested.id).status,'approved')
 assert.ok(!(await json(queue,adminOptions)).items.some(item=>item.id===requested.id))

 assert.equal((await decision(declined.id,{action:'decline'},{cookie:ownerCookie})).status,'declined')
 assert.equal((await decision(declined.id,approve)).status,'declined')
 assert.equal((await list()).find(item=>item.id===declined.id).status,'declined')
 assert.equal(deliveries(declineEmail),0,'a declined request cannot send mail')
 assert.equal((await json('/api/team')).find(item=>item.email===email).status,'invited','mail alone does not activate the invitee')
 const resend='/api/team/invitations/resend'
 await call(resend,{method:'POST',body:{email},status:403})
 assert.equal(deliveries(email),1,'an alternate manager cannot replace the plan issuer’s valid link')
 const accepted=await signIn(origin,email,{requestLink:false})
 assert.equal(accepted.user.role,'member')
 const defaults=(await json('/api/team/default-channels')).channels.filter(channel=>channel.enabled).map(channel=>channel.id)
 const visible=await json('/api/conversations',{cookie:accepted.cookie})
 assert.deepEqual(visible.map(channel=>channel.id).sort(),[...new Set([review.id,...defaults])].sort(),'mailbox confirmation grants only the approved channel and workspace defaults')
 await call(`/api/conversations/${publicOther.id}/messages`,{cookie:accepted.cookie,status:403})

 const cancel=async email=>{
  const invitee=(await json('/api/team')).find(item=>item.email===email)
  await call('/auth/invite/cancel',{method:'POST',body:{operatorId:invitee.id}})
  const preview=await fetch(confirmationLink(origin,email),{redirect:'manual'})
  assert.equal(preview.status,400,'a cancelled invitation cannot confirm the mailbox')
 }
 for(const inFlight of [false,true]){
  const cancelledEmail=`cancel-${inFlight}-${stamp}@example.test`
  await submit({email:cancelledEmail,name:'Cancelled teammate'})
  const request=(await list()).find(item=>item.email===cancelledEmail)
  if(inFlight){
   const held=holdMailResponse(origin,cancelledEmail)
   const issued=decision(request.id,approve)
   try{
    await Promise.race([held.reached,issued.then(()=>assert.fail('approval finished before the provider responded'))])
    assert.equal((await list()).find(item=>item.id===request.id).status,'sending')
    await cancel(cancelledEmail)
   }finally{held.release();assert.equal((await issued).status,'cancelled')}
  }else{
   assert.equal((await decision(request.id,approve)).status,'approved')
   await cancel(cancelledEmail)
  }
  assert.equal((await list()).find(item=>item.id===request.id).status,'cancelled')
  assert.equal((await decision(request.id,approve)).status,'cancelled')
  assert.equal(deliveries(cancelledEmail),1)
 }
}
