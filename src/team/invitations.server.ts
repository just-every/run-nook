import {channelDeparture} from './channel-departure'
import {channelWritable} from './channel-policy'
import {fail,Fault,text} from '../family/team-chat/domain'
import {Context} from '../platform/storage/context'
import {authRoute} from '../platform/operator-auth.server'
import type {AuthHooks} from '../base/modules/operator-auth/index.mjs'
// @ts-ignore Base's timing-safe comparison.
import {constantEqual} from '../base/modules/operator-auth/crypto.mjs'
// @ts-ignore The platform composes Base's JavaScript invitation store.
import {invitationLinkCode,invitationLinkId,invitationLinksAvailable} from '../platform/shared-invitation-auth.mjs'
// @ts-ignore Base's canonical mailbox normalization, unchanged.
import {normalizeEmail} from '../base/modules/operator-auth/policy.mjs'
// @ts-ignore Apply the same name validation as the mail door.
import {displayName} from '../base/modules/operator-auth/accounts/admin.mjs'
import {fullMember} from './access'
const manager=`EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active' AND role IN ('owner','admin'))`
const managingMember=`${manager} AND ${fullMember('?')}`
function requireManager(c:Context,role='member'){if(c.session.operator.role!=='owner'&&(c.session.operator.role!=='admin'||role!=='member'))fail(403,'Team management is restricted to an authorized owner or admin')}
async function targetAuthority(c:Context,user:string){requireManager(c);const target=await c.one('SELECT role FROM oa_operators WHERE id=?',[user]);if(!target)fail(404,'Teammate unavailable');if(c.session.operator.role!=='owner'&&target.role!=='member')fail(403,'Only an owner can manage privileged teammates')}
function configuration(input:Record<string,any>){
 const role=input.role??'member',mode=input.mode??'member';
 if(!['owner','admin','member'].includes(role)||!['member','guest'].includes(mode)||mode==='guest'&&role!=='member')fail(400,'Guests use the member role')
 if(!Array.isArray(input.scopes)||input.scopes.length<1||input.scopes.length>50||input.scopes.some((s:any)=>typeof s!=='string'||!s||s.length>128)||new Set(input.scopes).size!==input.scopes.length)fail(400,'Choose distinct initial channels')
 return {role,mode,scopes:[...input.scopes].sort() as string[]}
}
async function checkChannels(c:Context,cfg:ReturnType<typeof configuration>){
 const scopes=JSON.stringify(cfg.scopes)
 const selected=await c.rows("SELECT c.id FROM nook_conversations c JOIN nook_members m ON m.conversation=c.id WHERE c.id IN (SELECT value FROM json_each(?)) AND c.kind<>'dm' AND NOT EXISTS(SELECT 1 FROM nook_channel_settings WHERE conversation=c.id AND archived=1) AND m.user=? AND (SELECT count(*) FROM nook_members cap WHERE cap.conversation=c.id)<1000",[scopes,c.uid]);if(selected.length!==cfg.scopes.length)fail(400,'Choose current channels you can access')
 return scopes
}
const availableAddress=`NOT EXISTS(SELECT 1 FROM oa_operators WHERE email=? AND (EXISTS(SELECT 1 FROM nook_invitation_link_pending WHERE operator_id=oa_operators.id) OR status='active' OR status='inactive' AND NOT EXISTS(SELECT 1 FROM oa_invitation_cancellations WHERE operator_id=oa_operators.id)))`
const activeChannels=`NOT EXISTS(SELECT 1 FROM json_each(?) j JOIN nook_channel_settings s ON s.conversation=j.value WHERE s.archived=1)`
function insertPlan(c:Context,id:string,email:string,cfg:ReturnType<typeof configuration>,scopes:string,guestExpiresAt:number|null=null){
 return c.sql(`INSERT INTO nook_invite_plans(id,email,role,mode,scopes,generation,issuer,issuer_version,issuer_session,state,guest_expires_at) SELECT ?,?,?,?,?,COALESCE(max(generation),0)+1,?,?,?,'prepared',? FROM nook_invite_plans WHERE email=?`,id,email,cfg.role,cfg.mode,scopes,c.uid,c.session.operator.version,c.session.id,guestExpiresAt,email)
}
export async function prepareInvitation(c:Context,input:Record<string,any>,guestExpiresAt:number|null=null){
 const email=normalizeEmail(input.email),cfg=configuration(input);requireManager(c,cfg.role)
 if(guestExpiresAt!==null&&(cfg.mode!=='guest'||!Number.isSafeInteger(guestExpiresAt)||guestExpiresAt<=Date.now()))fail(400,'Choose a future expiry for a guest')
 const scopes=await checkChannels(c,cfg)
 if(await c.one('SELECT 1 FROM nook_invitation_link_pending p JOIN oa_operators o ON o.id=p.operator_id WHERE o.email=?',[email]))fail(409,'Cancel the pending link invitation before inviting this address directly')
 const current=await c.one("SELECT * FROM nook_invite_plans WHERE email=? AND state<>'cancelled'",[email]);
 if(current){
  if(current.state==='accepted'||current.role!==cfg.role||current.mode!==cfg.mode||current.scopes!==scopes||current.guest_expires_at!==guestExpiresAt||current.issuer!==c.uid||current.issuer_version!==c.session.operator.version)fail(409,'Cancel the pending invitation before changing its scope or expiry')
  await c.batch([],undefined,`${manager} AND ${fullMember('?')} AND EXISTS(SELECT 1 FROM nook_invite_plans WHERE id=? AND state='prepared' AND issuer=? AND issuer_version=?)`,[c.uid,c.uid,current.id,c.uid,c.session.operator.version]);
  return {prepared:true,email,role:cfg.role,generation:current.generation}
 }
 const id=crypto.randomUUID();
 await c.batch([insertPlan(c,id,email,cfg,scopes,guestExpiresAt)],undefined,`${managingMember} AND ${availableAddress} AND ${activeChannels}`,[c.uid,c.uid,email,scopes]);
 return {prepared:true,email,role:cfg.role,generation:(await c.one('SELECT generation FROM nook_invite_plans WHERE id=?',[id])).generation}
}

// Bulk sends, request approvals and resends use the same Base mail and proof door.
export function sendInvitationEmail(c:Context,request:Request,email:string,name:string,role='member',audit?:AuthHooks['audit']){
 const url=new URL('/auth/invite',request.url),headers=new Headers({'Content-Type':'application/json',
  Origin:request.headers.get('origin')??url.origin,Host:request.headers.get('host')??url.host,
  cookie:request.headers.get('cookie')??''})
 const clientIp=request.headers.get('CF-Connecting-IP')
 if(clientIp)headers.set('CF-Connecting-IP',clientIp)
 return authRoute(c.env,new Request(url,{method:'POST',headers,body:JSON.stringify({email,displayName:name,role,returnTo:'/app'})}),audit)
}

// Base runs this assertion in the same transaction as token issuance.
function sendPreparedInvitation(c:Context,request:Request,plan:string,email:string,name:string,role:string,requestId?:string){
 return sendInvitationEmail(c,request,email,name,role,event=>[[
  `INSERT INTO nook_guard VALUES(?,EXISTS(
   SELECT 1 FROM nook_invite_plans p
   WHERE p.id=? AND p.state='prepared' AND p.issuer=? AND p.issuer_version=? AND ${fullMember('p.issuer')}
    AND (p.guest_expires_at IS NULL OR p.guest_expires_at>?)
    AND (? IS NULL OR EXISTS(SELECT 1 FROM nook_invitation_requests r WHERE r.id=? AND r.plan=p.id AND r.state='sending'))
  ))`,[plan,plan,event.actorId,c.session.operator.version,Date.now(),requestId??null,requestId??null],
 ],['DELETE FROM nook_guard WHERE id=?',[plan]]])
}

async function recordInvitationSent(c:Context,plan:string){
 // Record this exact delivery even if the caller's session ended while the provider was sending.
 await c.sql("UPDATE nook_invitation_requests SET state='approved' WHERE plan=? AND state='sending'",plan).run()
}

export async function resendInvitation(c:Context,request:Request,input:Record<string,any>){
 requireManager(c)
 if(Object.keys(input).some(k=>k!=='email'))fail(400,'Choose an invitation to resend')
 const email=normalizeEmail(input.email),plan=await c.one("SELECT p.id,p.issuer,p.issuer_version,p.role,p.guest_expires_at,o.display_name AS name,EXISTS(SELECT 1 FROM nook_invitation_requests r WHERE r.plan=p.id) AS requested FROM nook_invite_plans p JOIN oa_operators o ON lower(o.email)=p.email WHERE p.email=? AND p.state='prepared' AND o.status='invited'",[email])
 if(!plan)fail(404,'No pending invitation for this address')
 if(plan.guest_expires_at!==null&&plan.guest_expires_at<=Date.now())fail(409,'Guest access has expired. Revoke the invitation before sending one with a new expiry.')
 // Request approval belongs to the reviewer. An ordinary pending plan conflicts with a different issuer.
 if(plan.issuer!==c.uid||plan.issuer_version!==c.session.operator.version)fail(plan.requested?403:409,'The original inviter can resend this invitation while their authority is current. Otherwise, cancel the invitation and prepare a new one.')
 const response=await sendPreparedInvitation(c,request,plan.id,email,plan.name,plan.role)
 if(response?.status!==202)fail(response?.status===403?403:409,'The invitation could not be resent')
 await recordInvitationSent(c,plan.id)
 return {resent:true,email}
}

// Base persists its single-use token before calling the provider. An
// interrupted approval must never send again if that token may have gone out.
const deliveryWindow=120_000
const noIssuedToken=`NOT EXISTS(SELECT 1 FROM nook_invite_plans p JOIN oa_operators o ON o.email=p.email
 JOIN oa_tokens t ON t.operator_id=o.id AND t.issuer_id=p.issuer AND t.issuer_version=p.issuer_version
 WHERE p.id=? AND t.kind='invite' AND t.created_at>=p.prepared_at AND t.revoked_at IS NULL)`
const requestStatus=`CASE WHEN r.state='sending' AND r.started_at<=? THEN 'delivery-unconfirmed' ELSE r.state END`
const recentDelivery=()=>Date.now()-deliveryWindow
export async function invitationRequests(c:Context,queue:boolean,before:string|null){
 if(queue)requireManager(c)
 const permission=queue?managingMember:fullMember('?')
 if(!await c.one(`SELECT 1 WHERE ${permission}`,queue?[c.uid,c.uid]:[c.uid]))fail(403,'Invitation requests are restricted to workspace members')
 const cutoff=recentDelivery()
 const rows=await c.rows(`SELECT r.id,r.email,r.name,${requestStatus} AS status
  ${queue?",COALESCE(o.display_name,'Former member') AS requester":''}
  FROM nook_invitation_requests r
  ${queue?'LEFT JOIN oa_operators o ON o.id=r.requested_by':''}
  WHERE ${permission} AND ${queue?"r.state IN ('pending','sending')":'r.requested_by=?'}
   AND (? IS NULL OR r.rowid<(SELECT rowid FROM nook_invitation_requests WHERE id=?))
  ORDER BY r.rowid DESC LIMIT 51`,[cutoff,c.uid,c.uid,before,before])
 const items=rows.slice(0,50)
 return {items,cursor:rows.length>50?items.at(-1).id:null}
}

export async function requestInvitation(c:Context,input:Record<string,any>){
 if(Object.keys(input).some(key=>key!=='email'&&key!=='name'))fail(400,'Provide a name and email address')
 if(!await c.one(`SELECT 1 WHERE ${fullMember('?')}`,[c.uid]))fail(403,'Only workspace members can request invitations')
 const email=normalizeEmail(input.email),name=displayName(input.name)
 await c.batch([c.sql(`INSERT INTO nook_invitation_requests(id,requested_by,email,name)
  VALUES(?,?,?,?) ON CONFLICT(requested_by,email) WHERE state IN ('pending','sending') DO NOTHING`,
  crypto.randomUUID(),c.uid,email,name)],undefined,fullMember('?'),[c.uid])
 return {ok:true}
}

// Only the request's own attempt can release its reservation. Keep any
// possibly delivered invitation in Base's ordinary resend/cancel controls.
async function releaseApproval(c:Context,id:string,plan:string){
 await c.batch([
  c.sql("UPDATE nook_invitation_requests SET state='pending',plan=NULL,started_at=NULL WHERE id=? AND plan=?",id,plan),
  c.sql("UPDATE nook_invite_plans SET state='cancelled' WHERE id=? AND state='prepared'",plan),
 ],undefined,`${managingMember} AND ${noIssuedToken}
  AND EXISTS(SELECT 1 FROM nook_invitation_requests r JOIN nook_invite_plans p ON p.id=r.plan
   WHERE r.id=? AND p.id=? AND r.state='sending' AND p.state='prepared')`,[c.uid,c.uid,plan,id,plan])
}

export async function reviewInvitationRequest(c:Context,request:Request,id:string,input:Record<string,any>){
 requireManager(c)
 const action=input.action
 if((action!=='approve'&&action!=='decline')||Object.keys(input).some(key=>key!=='action'&&(key!=='scopes'||action!=='approve')))fail(400,'Choose whether to approve or decline this request')
 if(!await c.one(`SELECT 1 WHERE ${managingMember}`,[c.uid,c.uid]))fail(403,'Only workspace managers can review invitations')
 const current=()=>c.one(`SELECT r.email,r.name,r.plan,${requestStatus} AS status
  FROM nook_invitation_requests r WHERE r.id=? AND ${managingMember}`,[recentDelivery(),id,c.uid,c.uid])
 let row=await current()
 if(!row)fail(404,'Invitation request unavailable')
 if(row.status==='delivery-unconfirmed'){
  await releaseApproval(c,id,row.plan).catch(error=>{if(!(error instanceof Fault&&error.status===409))throw error})
  row=await current()
  if(!row)fail(404,'Invitation request unavailable')
 }
 if(row.status!=='pending')return {status:row.status}
 const pending=`EXISTS(SELECT 1 FROM nook_invitation_requests WHERE id=? AND state='pending')`
 if(action==='decline'){
  await c.batch([c.sql("UPDATE nook_invitation_requests SET state='declined' WHERE id=? AND state='pending'",id)],undefined,managingMember,[c.uid,c.uid])
  const updated=await current()
  if(!updated)fail(404,'Invitation request unavailable')
  return {status:updated.status}
 }
 if(['none','development'].includes(c.env.MAIL_PROVIDER))fail(503,'Invitation email is unavailable on this installation')
 const cfg=configuration({scopes:input.scopes}),scopes=await checkChannels(c,cfg),plan=crypto.randomUUID()
 try{
  await c.batch([
   insertPlan(c,plan,row.email,cfg,scopes),
   c.sql("UPDATE nook_invitation_requests SET state='sending',plan=?,started_at=? WHERE id=?",plan,Date.now(),id),
  ],undefined,`${managingMember} AND ${pending} AND ${availableAddress} AND ${activeChannels}`,[c.uid,c.uid,id,row.email,scopes])
 }catch(error){
  if(!(error instanceof Fault&&error.status===409))throw error
  const updated=await current()
  if(updated&&updated.status!=='pending')return {status:updated.status}
  fail(409,'This address already has an account or invitation, or the selected channels changed. Check Team before trying again.')
 }
 const response=await sendPreparedInvitation(c,request,plan,row.email,row.name,'member',id)
 if(response?.status!==202){
  await releaseApproval(c,id,plan).catch(error=>{if(!(error instanceof Fault&&[401,409].includes(error.status)))throw error})
  fail(response?.status??503,'Invitation email could not be sent. Check Team and try again.')
 }
 await recordInvitationSent(c,plan)
 const updated=await current()
 if(!updated)fail(404,'Invitation request unavailable')
 return {status:updated.status}
}
export async function teamDirectory(c:Context,page?:{after:string;q:string;limit:number}){
 requireManager(c);await c.batch([],undefined,manager,[c.uid]);
 const people=`SELECT o.id,o.display_name AS name,o.email,o.role,o.status,
  COALESCE(a.mode,p.mode,'unprovisioned') AS mode,COALESCE(a.active,0) AS productActive,
  COALESCE(a.guest_expires_at,p.guest_expires_at) AS guestExpiresAt,
  EXISTS(SELECT 1 FROM nook_invitation_link_pending pending WHERE pending.operator_id=o.id) AS linkPending
  FROM oa_operators o LEFT JOIN nook_access a ON a.user=o.id
  LEFT JOIN nook_invite_plans p ON p.email=o.email AND p.state='prepared' AND o.status='invited'`
 if(!page)return c.rows(people+' ORDER BY o.created_at,o.id LIMIT 1000')
 return c.rows(people+' WHERE o.id>? AND (instr(lower(o.display_name),lower(?))>0 OR instr(lower(o.email),lower(?))>0) ORDER BY o.id LIMIT ?',[page.after,page.q,page.q,page.limit])
}
export async function regrant(c:Context,input:Record<string,any>){
 const user=text(input.user,128),cfg=configuration(input),scopes=JSON.stringify(cfg.scopes);await targetAuthority(c,user)
 const former=await c.rows('SELECT id FROM nook_conversations c LEFT JOIN nook_channel_settings s ON s.conversation=c.id WHERE EXISTS(SELECT 1 FROM nook_members WHERE conversation=c.id AND user=?) OR CASE WHEN s.conversation IS NULL THEN c.owner ELSE s.manager END=?',[user,user])
 if(await c.one('SELECT 1 AS x FROM nook_access WHERE user=? AND active=1',[user]))fail(409,'This teammate already has access. Fresh access is only for someone whose product access is inactive; use Remove channel access to narrow it.')
 // Base status reactivation and a fresh login are separate deliberate actions.
 // This operation grants only explicitly selected channels; it cannot revive DMs.
 await c.batch([
  ...former.flatMap(row=>channelDeparture(c,row.id,user)),
  c.sql('DELETE FROM nook_members WHERE user=?',user),c.sql('DELETE FROM nook_guest_grants WHERE user=?',user),
  c.sql('INSERT INTO nook_access(user,mode,active,generation) VALUES(?,?,1,1) ON CONFLICT(user) DO UPDATE SET mode=excluded.mode,active=1,generation=nook_access.generation+1,guest_expires_at=NULL',user,cfg.mode),
  c.sql('UPDATE nook_actors SET active=1 WHERE id=?',user),
  ...(cfg.mode==='guest'?[c.sql('INSERT INTO nook_guest_grants SELECT ?,value FROM json_each(?)',user,scopes)]:[]),
  c.sql('INSERT INTO nook_members SELECT value,? FROM json_each(?)',user,scopes)
 ],undefined,`${manager} AND ${fullMember('?')} AND ?<>? AND EXISTS(SELECT 1 FROM oa_operators target JOIN oa_operators actor ON actor.id=? WHERE target.id=? AND target.status='active' AND NOT EXISTS(SELECT 1 FROM nook_access cur WHERE cur.user=target.id AND cur.active=1) AND (actor.role='owner' OR target.role='member') AND (?='member' OR target.role='member')) AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS(SELECT 1 FROM nook_conversations ch JOIN nook_members m ON m.conversation=ch.id WHERE ch.id=j.value AND ch.kind<>'dm' AND ${channelWritable('ch.id')} AND m.user=? AND (SELECT count(*) FROM nook_members cap WHERE cap.conversation=ch.id)<1000))`,[c.uid,c.uid,user,c.uid,c.uid,user,cfg.mode,scopes,c.uid]);
 await c.hint();return {ok:true}
}
export async function removeAccess(c:Context,input:Record<string,any>){
 const user=text(input.user,128),conversation=text(input.conversation,128);await targetAuthority(c,user)
 await c.batch([...c.event(conversation,'membership',user),...channelDeparture(c,conversation,user),c.sql('DELETE FROM nook_members WHERE user=? AND conversation=?',user,conversation)],conversation,`${manager} AND ?<>? AND EXISTS(SELECT 1 FROM oa_operators t JOIN oa_operators a ON a.id=? WHERE t.id=? AND (a.role='owner' OR t.role='member')) AND EXISTS(SELECT 1 FROM nook_conversations WHERE id=? AND kind<>'dm')`,[c.uid,user,c.uid,c.uid,user,conversation]);await c.hint();return {ok:true}
}
export async function cancelPreparation(c:Context,input:Record<string,any>){
 const email=normalizeEmail(input.email);requireManager(c)
 await c.batch([c.sql("UPDATE nook_invite_plans SET state='cancelled' WHERE email=? AND state='prepared'",email)],undefined,`${manager} AND ${fullMember('?')} AND NOT EXISTS(SELECT 1 FROM oa_operators WHERE email=?) AND EXISTS(SELECT 1 FROM nook_invite_plans p JOIN oa_operators actor ON actor.id=? WHERE p.email=? AND p.state='prepared' AND (actor.role='owner' OR p.role='member'))`,[c.uid,c.uid,email,c.uid,email]);return {ok:true}
}

const linkOwner=`EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active' AND role='owner') AND ${fullMember('?')}`
const invalidLink='This invitation link is unavailable. Ask a workspace owner for a new one.'
async function requireLinkOwner(c:Context){
 if(c.session.operator.role!=='owner'||!await c.one(`SELECT 1 WHERE ${linkOwner}`,[c.uid,c.uid]))fail(403,'Only workspace owners can manage invitation links')
 if(!invitationLinksAvailable(c.env))fail(409,'Invitation links require workspace email delivery')
}

type LinkRow={id:string;expiresAt:number;useLimit:number;uses:number;status:'active'|'expired'|'exhausted'|'revoked'|'unavailable'}
export async function invitationLinks(c:Context){
 await requireLinkOwner(c)
 const rows=await c.rows<LinkRow>(`SELECT l.id,l.expires_at AS expiresAt,l.use_limit AS useLimit,l.uses,
  CASE WHEN l.revoked_at IS NOT NULL THEN 'revoked' WHEN l.expires_at<=CAST(unixepoch('subsec')*1000 AS INTEGER) THEN 'expired'
   WHEN l.uses>=l.use_limit THEN 'exhausted' WHEN live.id IS NOT NULL THEN 'active' ELSE 'unavailable' END AS status
  FROM nook_invitation_links l LEFT JOIN nook_live_invitation_links live ON live.id=l.id
  WHERE ${linkOwner} ORDER BY l.created_at DESC,l.id`,[c.uid,c.uid])
 return Promise.all(rows.map(async row=>({...row,path:row.status==='active'?`/join?id=${row.id}&code=${await invitationLinkCode(c.env,row.id)}`:null})))
}
export async function createInvitationLink(c:Context,input:Record<string,any>){
 await requireLinkOwner(c)
 const {days,useLimit}=input
 if(!Number.isSafeInteger(days)||days<1||days>30||!Number.isSafeInteger(useLimit)||useLimit<1||useLimit>400)fail(400,'Choose 1 to 30 days and 1 to 400 uses')
 const id=crypto.randomUUID(),now=Date.now()
 await c.batch([
  c.sql('INSERT INTO nook_invitation_links(id,creator,creator_version,created_at,expires_at,use_limit) VALUES(?,?,?,?,?,?)',id,c.uid,c.session.operator.version,now,now+days*86400000,useLimit),
  c.sql("INSERT INTO nook_audit VALUES(?,?,'nook_invitation_links',?,'invitation-link.created','workspace',1,?,'confirmed',1)",`invitation-link:${id}:created`,c.uid,now,`Invitation link ${id}`),
 ],undefined,linkOwner,[c.uid,c.uid])
 return {id}
}
export async function revokeInvitationLink(c:Context,id:string){
 await requireLinkOwner(c)
 if(!invitationLinkId.test(id)||!await c.one('SELECT 1 FROM nook_invitation_links WHERE id=?',[id]))fail(404,invalidLink)
 const now=Date.now()
 await c.batch([
  c.sql('UPDATE nook_invitation_links SET revoked_at=? WHERE id=? AND revoked_at IS NULL',now,id),
  c.sql("INSERT OR IGNORE INTO nook_audit VALUES(?,?,'nook_invitation_links',?,'invitation-link.revoked','workspace',1,?,'confirmed',1)",`invitation-link:${id}:revoked`,c.uid,now,`Invitation link ${id}`),
 ],undefined,linkOwner,[c.uid,c.uid])
 return {ok:true}
}
export async function liveInvitationLink(env:{DB:D1Database;SESSION_SECRET:string;MAIL_PROVIDER:string;RER_DEMO?:string},id:unknown,code:unknown){
 if(!invitationLinksAvailable(env)||typeof id!=='string'||!invitationLinkId.test(id)||typeof code!=='string'||!constantEqual(await invitationLinkCode(env,id),code))return null
 return env.DB.prepare('SELECT id,creator,creator_version FROM nook_live_invitation_links WHERE id=?').bind(id).first<{id:string;creator:string;creator_version:number}>()
}
