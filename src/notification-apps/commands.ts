import {owner} from '../ai-search/settings'
import {builtinNames} from '../commands/catalog'
import {fail,text} from '../family/team-chat/domain'
import type {Context} from '../platform/storage/context'
import {allowedGrant} from '../team/access'
import {channelWritable} from '../team/channel-policy'
import {readText} from './body'
import {audit} from './context'
import {requestKey,sealSigning,signature,unsealSigning} from './signing'

const tables = `FROM nook_notification_apps app
 JOIN nook_notification_secrets secret ON secret.app=app.id
 JOIN nook_conversations room ON room.id=app.conversation`
const live = `app.state='active' AND room.kind IN ('channel','private') AND ${channelWritable('app.conversation')}
 AND EXISTS(SELECT 1 FROM nook_members m WHERE m.user=app.creator AND m.conversation=app.conversation AND ${allowedGrant('m.user','m.conversation')})
 AND NOT EXISTS(SELECT 1 FROM nook_notification_sharing s WHERE s.conversation=app.conversation AND s.state<>'local')`
const approval = `${tables} WHERE ${live}`
const available = `${tables} JOIN nook_app_commands cmd ON cmd.app=app.id AND cmd.conversation=app.conversation
 WHERE cmd.conversation=? AND ${live}`

function receiver(c:Context,value:unknown){
 let url:URL
 try{url=new URL(text(value,2048))}catch{return fail(400,'Enter the receiver URL')}
 const local=c.env.AUTH_LOCAL==='true'&&url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)
 if((url.protocol!=='https:'&&!local)||url.username||url.password||url.search||url.hash)fail(400,'Use an HTTPS receiver URL without credentials, query or fragment')
 return url.href
}
export async function registerCommand(c:Context,app:string,input:Record<string,unknown>){
 if(!await c.one(`SELECT 1 WHERE ${owner}`,[c.uid]))fail(403,'Only the owner can register app commands')
 const row=await c.one<{conversation:string}>(`SELECT app.conversation ${approval} AND app.id=? AND EXISTS(SELECT 1 FROM nook_members viewer WHERE viewer.conversation=app.conversation AND viewer.user=?)`,[app,c.uid])??fail(404,'Approval unavailable')
 const name=text(input.name,33).replace(/^\//,'').toLowerCase(),endpoint=receiver(c,input.endpoint)
 if(!/^[a-z][a-z0-9_-]{0,31}$/.test(name))fail(400,'Use a command name of up to 32 letters, digits, hyphens or underscores starting with a letter')
 if(builtinNames.has(name))fail(409,'That name belongs to a built-in command')
 if(typeof input.signingSecret!=='string'||input.signingSecret.length<8||input.signingSecret.length>256)return fail(400,'Enter a receiver signing secret of 8 to 256 characters')
 if(await c.one('SELECT 1 FROM nook_app_commands WHERE conversation=? AND name=?',[row.conversation,name],row.conversation))fail(409,'That command is already registered in this channel')
 const signing=await sealSigning(input.signingSecret,c.env.SESSION_SECRET)
 await c.batch([
  c.sql('INSERT INTO nook_app_commands(app,conversation,name,endpoint,signing) VALUES(?,?,?,?,?)',app,row.conversation,name,endpoint,signing),
  audit(c,app,row.conversation,c.uid,'command.register','confirmed',name)
 ],row.conversation,`${owner} AND EXISTS(SELECT 1 ${approval} AND app.id=? AND app.conversation=?)`,[c.uid,app,row.conversation])
 return {name}
}

type Command={app:string;appName:string;name:string;endpoint:string;signing:string}
export async function channelCommands(c:Context,channel:string,method:string,input:Record<string,unknown>){
 if(method==='GET'){
  const rows=await c.rows<Omit<Command,'signing'>>(`SELECT cmd.app,app.name AS appName,cmd.name,cmd.endpoint ${available} ORDER BY cmd.name`,[channel],channel)
  return {commands:rows.map(({endpoint,...command})=>({...command,host:new URL(endpoint).host}))}
 }
 if(method!=='POST')return fail(405,'Unsupported method')
 const name=text(input.name,32),app=text(input.app,80),intent=text(input.intent,100)
 if(typeof input.text!=='string'||input.text.length>4000)return fail(400,'Command arguments must be at most 4,000 characters')
 const selected=`${available} AND cmd.app=? AND cmd.name=?`,values=[channel,app,name]
 const command=await c.one<Command>(`SELECT cmd.*,app.name AS appName ${selected}`,values,channel)??fail(404,'Command unavailable in this channel')
 const timestamp=String(Math.floor(Date.now()/1000)),body=new URLSearchParams({command:'/'+name,text:input.text,channel_id:channel,user_id:c.uid,api_app_id:app,trigger_id:intent}).toString()
 const key=await unsealSigning(command.signing,c.env.SESSION_SECRET),signed=await signature(key,timestamp,body)
 const receipt='command:'+await requestKey(JSON.stringify([c.uid,name,intent]))
 // Reserve this attempt while the session, membership and installation are all current.
 // A lost receiver response must not turn a retry into a second external action.
 if(await c.one('SELECT 1 FROM nook_notification_requests WHERE app=? AND key=?',[app,receipt],channel))fail(409,'This invocation was already attempted. The app will not be called again.')
 const auditId=crypto.randomUUID()
 await c.batch([
  c.sql('INSERT INTO nook_notification_requests VALUES(?,?)',app,receipt),
  audit(c,app,channel,c.uid,'command.invoke','uncertain',name,auditId)
 ],channel,`EXISTS(SELECT 1 ${selected})`,values)
 let reply:string
 try{
  const response=await fetch(command.endpoint,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(3000),headers:{
   'Content-Type':'application/x-www-form-urlencoded','X-Slack-Request-Timestamp':timestamp,'X-Slack-Signature':signed
  },body})
  if(!response.ok)throw Error()
  const raw=await readText(response,16*1024)
  const result=raw&&JSON.parse(raw)
  if(typeof result?.text!=='string'||!result.text.trim()||result.text.length>4000)throw Error()
  reply=result.text
 }catch{return fail(502,'The app did not return a private reply. Delivery is unconfirmed.')}
 await c.batch([c.sql("UPDATE nook_audit SET outcome='confirmed' WHERE id=?",auditId)],channel,`EXISTS(SELECT 1 ${selected})`,values)
 return {appName:command.appName,text:reply}
}
