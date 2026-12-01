import {fail} from '../family/team-chat/domain'
import {authority,type Context,type StorageBindings} from '../platform/storage/context'
import {fullMember} from '../team/access'
import {channelWritable} from '../team/channel-policy'
import {AppContext,audit,type Approval} from './context'
import {appAuthors,identityValues} from './receipts'

type AppDm={conversation:string;app:string;user:string;blocked:0|1}
const member=(id:string)=>`EXISTS(SELECT 1 FROM oa_operators member WHERE member.id=${id} AND member.status='active' AND ${fullMember('member.id')})`
const local=`${channelWritable('?')} AND NOT EXISTS(SELECT 1 FROM nook_notification_sharing WHERE conversation=? AND state<>'local')`
const installer=`EXISTS(SELECT 1 FROM nook_notification_apps installation JOIN nook_members membership ON membership.conversation=installation.conversation AND membership.user=installation.creator WHERE installation.id=cap.app AND ${member('membership.user')})`
const grant=`SELECT cap.dm_publisher FROM nook_notification_capabilities cap WHERE cap.app=? AND cap.dm_publisher IS NOT NULL AND ${installer}`
const grantValues=(app:Approval)=>[app.id,app.conversation,app.conversation]
const dmScope=`dm.app IN (${appAuthors}) AND ${member('dm.user')} AND EXISTS(SELECT 1 FROM nook_members WHERE conversation=dm.conversation AND user=dm.user)`
const dmGrant=`${grant} AND ${local} AND cap.dm_publisher=dm.publisher`
const blocked=()=>fail(403,'App direct messages are blocked')

export async function openAppDm(c:AppContext,user:string){
 const {approval}=c,identity=identityValues(approval)
 const publisher=await c.one<{dm_publisher:string}>(`${grant} AND ${local}`,grantValues(approval))
 if(!publisher){
  if(!await c.one('SELECT 1 FROM nook_notification_capabilities WHERE app=? AND dm_publisher IS NOT NULL',[approval.id]))fail(403,'Direct message permission required')
  fail(404,'Destination unavailable')
 }
 if(!await c.one(`SELECT 1 WHERE ${member('?')}`,[user]))fail(404,'Destination unavailable')
 const find=()=>c.one<AppDm>(`SELECT dm.* FROM nook_notification_dms dm WHERE dm.user=? AND ${dmScope} AND EXISTS(${dmGrant})`,[user,...identity,...grantValues(approval)])
 let dm=await find()
 if(dm?.blocked)blocked()
 if(!dm){
  const id=crypto.randomUUID()
  // Every dependent insert is conditional on this transaction creating the DM.
  // Concurrent opens, even across approval rotation, resolve the same pair.
  await c.batch([
   c.sql(`INSERT INTO nook_notification_dms(conversation,app,user,publisher)
    SELECT ?,?,?,dm_publisher FROM nook_notification_capabilities WHERE app=?
    AND NOT EXISTS(SELECT 1 FROM nook_notification_dms dm WHERE dm.user=? AND dm.app IN (${appAuthors}))`,id,approval.id,user,approval.id,user,...identity),
   c.sql("INSERT INTO nook_conversations(id,name,kind,owner) SELECT conversation,?,'dm',user FROM nook_notification_dms WHERE conversation=?",approval.name,id),
   c.sql('INSERT INTO nook_members SELECT conversation,user FROM nook_notification_dms WHERE conversation=?',id),
   c.sql('INSERT INTO nook_dm_roster SELECT conversation,user FROM nook_notification_dms WHERE conversation=? UNION ALL SELECT conversation,app FROM nook_notification_dms WHERE conversation=?',id,id),
  ],approval.conversation,`${member('?')} AND EXISTS(${grant})`,[user,approval.id])
  dm=await find()??fail(404,'Destination unavailable')
  if(dm.blocked)blocked()
  await c.hint()
 }
 return dm.conversation
}

// The DM row and recipient membership are tied to the same live token and
// checked again in every read snapshot and in the native message transaction.
export class AppDmContext extends AppContext{
 constructor(env:StorageBindings,app:Approval,readonly dm:AppDm,readonly history=false){super(env,app,dm.app)}
 override get destination(){return this.dm.conversation}
 protected override get auditApp(){return this.approval.id}
 protected override get auditSource(){return ''}
 override get credentials(){return [...super.credentials,this.destination,...identityValues(this.approval),...grantValues(this.approval)]}
 private get scopeFence(){return `${dmScope} AND EXISTS(${dmGrant}${this.history?' AND cap.read_messages=1':''})`}
 private get permission(){return `${super.fence} AND EXISTS(SELECT 1 FROM nook_notification_dms dm WHERE dm.conversation=? AND ${this.scopeFence}`}
 override get fence(){return `${this.permission} AND dm.blocked=0)`}
 override async check(conversation?:string){
  if(conversation&&conversation!==this.destination)fail(404,'Destination unavailable')
  const dm=await this.sql(`SELECT dm.blocked FROM nook_notification_dms dm WHERE ${authority} AND ${super.fence} AND dm.conversation=? AND ${this.scopeFence}`,...this.credentials).first<AppDm>()
  if(!dm)return fail(404,'Destination unavailable')
  if(dm.blocked)blocked()
 }
}

export async function appDmContext(env:StorageBindings,app:Approval,conversation:string,history=false){
 const c=new AppContext(env,app)
 const dm=await c.one<AppDm>(`SELECT dm.* FROM nook_notification_dms dm WHERE dm.conversation=? AND ${dmScope} AND EXISTS(${dmGrant})`,[conversation,...identityValues(app),...grantValues(app)])
 if(!dm)return fail(404,'Destination unavailable')
 return new AppDmContext(env,app,dm,history)
}

export async function setAppDmBlocked(c:Context,conversation:string,input:Record<string,unknown>){
 if(typeof input.blocked!=='boolean'||Object.keys(input).length!==1)return fail(400,'Choose whether to block the app')
 if(!await c.one('SELECT 1 FROM nook_notification_dms WHERE conversation=? AND user=?',[conversation,c.uid]))fail(404,'Conversation unavailable')
 await c.batch([
  c.sql('UPDATE nook_notification_dms SET blocked=? WHERE conversation=? AND user=?',+input.blocked,conversation,c.uid),
  ...(input.blocked?[c.sql("UPDATE nook_notify_queue SET state=CASE WHEN state='sending' THEN state ELSE 'cancelled' END,error='app-blocked',updated=? WHERE conversation=? AND user=? AND state IN ('pending','retrying','sending')",Date.now(),conversation,c.uid)]:[]),
 ],conversation,'EXISTS(SELECT 1 FROM nook_notification_dms WHERE conversation=? AND user=?)',[conversation,c.uid])
 await c.hint()
 return {blocked:input.blocked}
}
