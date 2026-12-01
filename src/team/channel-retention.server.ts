import {fail,text} from '../family/team-chat/domain'
import {retentionDay,retentionPreviewLimit,retentionWindow,type RetentionCursor,type RetentionPolicy,type RetentionPreview} from '../family/team-chat/retention'
import type {Context} from '../platform/storage/context'
import {fullMember} from './access'

const owner=`EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active') AND ${fullMember('?')}`
const dueCount='(SELECT count(*) FROM nook_retention_messages m WHERE m.conversation=v.id AND m.created<=?)'
const expiryChanged='Channel history or expiry changed. Preview again.'
type Snapshot={seq:number;version:number;expiresNow:number}

async function snapshot(c:Context,id:string,cutoff:string|null=null){
 text(id,128)
 const row=await c.one<RetentionPolicy&Snapshot>(`
  SELECT r.days,COALESCE(r.version,0) AS version,v.seq,${dueCount} AS expiresNow FROM nook_conversations v
  LEFT JOIN nook_channel_retention r ON r.conversation=v.id
  WHERE v.id=? AND v.kind IN ('private','channel') AND ${owner}`,[cutoff,id,c.uid,c.uid],id)
 if(!row)return fail(403,'Only an owner with access to this channel can manage message retention')
 return row
}

export async function channelRetention(c:Context,id:string):Promise<RetentionPolicy>{
 const {days,version}=await snapshot(c,id)
 return {days,version}
}

async function previewToken(c:Context,id:string,days:number|null,{version,seq,expiresNow}:Snapshot){
 const encode=new TextEncoder()
 const key=await crypto.subtle.importKey('raw',encode.encode(c.env.SESSION_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign'])
 const signature=await crypto.subtle.sign('HMAC',key,encode.encode(JSON.stringify(['channel-retention',c.session.id,id,days,version,seq,expiresNow])))
 return Array.from(new Uint8Array(signature),byte=>byte.toString(16).padStart(2,'0')).join('')
}

const cutoffFor=(days:number|null)=>days===null?null:new Date(Date.now()-days*retentionDay).toISOString()

export async function previewChannelRetention(c:Context,id:string,input:Record<string,unknown>):Promise<RetentionPreview>{
 text(id,128)
 const days=retentionWindow(input.days)
 if(days===null){
  const row=await snapshot(c,id)
  return {token:await previewToken(c,id,days,row),expiresNow:0,messages:[],next:null}
 }
 const after=input.after as Partial<RetentionCursor>|null|undefined
 if(after&&(typeof after.created!=='string'||typeof after.id!=='string'||!Number.isFinite(Date.parse(after.created))||after.id.length>128))
  fail(400,'Invalid message preview position')
 const cutoff=cutoffFor(days)
 const row=await c.one<Snapshot&{sample:string}>(`
  SELECT v.seq,COALESCE(r.version,0) AS version,
   ${dueCount} AS expiresNow,
   (SELECT json_group_array(json_object('id',id,'excerpt',excerpt,'created',created)) FROM
    (SELECT id,substr(body,1,160) AS excerpt,created FROM nook_retention_messages
     WHERE conversation=v.id AND (created,id)>(?,?) ORDER BY created,id LIMIT ?)) AS sample
  FROM nook_conversations v LEFT JOIN nook_channel_retention r ON r.conversation=v.id
  WHERE v.id=? AND v.kind IN ('private','channel') AND ${owner}`,[cutoff,after?.created??'',after?.id??'',retentionPreviewLimit+1,id,c.uid,c.uid],id)
 if(!row)return fail(403,'Only an owner with access to this channel can manage message retention')
 const token=await previewToken(c,id,days,row)
 if(after&&input.preview!==token)fail(409,expiryChanged)
 const page=JSON.parse(row.sample) as (RetentionCursor&{excerpt:string})[]
 const last=page[retentionPreviewLimit-1]
 const next=page.length>retentionPreviewLimit?{id:last.id,created:last.created}:null
 const messages=page.slice(0,retentionPreviewLimit)
  .map(({id,excerpt,created})=>({id,excerpt,expiresAt:Date.parse(created)+days*retentionDay}))
 return {token,expiresNow:row.expiresNow,messages,next}
}

export async function updateChannelRetention(c:Context,id:string,input:Record<string,unknown>):Promise<RetentionPolicy>{
 const days=retentionWindow(input.days)
 const cutoff=cutoffFor(days)
 const row=await snapshot(c,id,cutoff)
 const {version,seq,expiresNow}=row
 if(typeof input.preview!=='string')fail(400,'Preview message retention before saving')
 if(input.preview!==await previewToken(c,id,days,row))fail(409,expiryChanged)
 await c.batch([
  c.sql(`INSERT INTO nook_channel_retention(conversation,days,version) VALUES(?,?,?)
   ON CONFLICT(conversation) DO UPDATE SET days=excluded.days,version=excluded.version`,id,days,version+1),
  c.sql(`INSERT INTO nook_audit(id,actor,service,at,kind,scope,version,reason,outcome,count)
   VALUES(?,?,'channel-retention',?,'policy.retention',?,?,?,'confirmed',1)`,
   crypto.randomUUID(),c.uid,Date.now(),id,version+1,days===null?'Keep messages indefinitely':`Expire messages after ${days} days`),
 ],id,`EXISTS(SELECT 1 FROM nook_conversations v LEFT JOIN nook_channel_retention r ON r.conversation=v.id
  WHERE v.id=? AND v.kind IN ('private','channel') AND v.seq=? AND COALESCE(r.version,0)=? AND ${dueCount}=?) AND ${owner}`,
 [id,seq,version,cutoff,expiresNow,c.uid,c.uid])
 await c.hint()
 return {days,version:version+1}
}
