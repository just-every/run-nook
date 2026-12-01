import {legacyUnreviewedImport,publishedImport} from '../../imports/projection'
import {productAccess,allowedGrant} from '../../team/access'
import {channelWritable} from '../../team/channel-policy'
import {initializeDefaultChannels} from '../../team/default-channels.server'
import {fail} from '../../family/team-chat/domain'
import {operatorAuth,authBindings,type Bindings as AuthBindings} from '../operator-auth.server'
import type {HuddleMediaBindings} from './huddle-media'
import type {Session} from '../../base/modules/operator-auth/index.mjs'
import type {ScannerBindings} from '../../files/scanner.server'

export type StorageBindings=AuthBindings & HuddleMediaBindings & ScannerBindings & {FILES:R2Bucket;CHAT_HUB:DurableObjectNamespace;ASSETS?:Fetcher;RER_DEPLOY_SOURCE?:string;RER_DEPLOY_FINGERPRINT?:string;RER_VERSION?:{id:string}}
export const authority=`(SELECT authority FROM nook_storage WHERE id=1)='normalized'`
export const authFence=`EXISTS(SELECT 1 FROM oa_sessions s JOIN oa_operators o ON o.id=s.operator_id WHERE s.id=? AND s.operator_id=? AND s.operator_version=? AND o.version=s.operator_version AND o.status='active' AND ${productAccess('o.id')} AND s.revoked_at IS NULL AND s.expires_at>CAST(unixepoch('subsec')*1000 AS INTEGER))`
// Unpublished imported history stays hidden, except a source import from the owner applying it.
export const conversationAccess=(conversation:string,user:string)=>`EXISTS(SELECT 1 FROM nook_members mf WHERE mf.conversation=${conversation} AND mf.user=${user} AND ${allowedGrant('mf.user','mf.conversation')} AND NOT EXISTS(SELECT 1 FROM nook_import_channels ch JOIN nook_imports j ON j.id=ch.job WHERE ch.conversation=mf.conversation AND NOT (j.owner=mf.user AND ${legacyUnreviewedImport}) AND (j.state<>'complete' OR NOT (${publishedImport}))))`
export const memberFence=conversationAccess('?','?')
export class Context {
 constructor(readonly env:StorageBindings,readonly session:Session){}
 get memberBroadcasts(){return true}
 get db(){return this.env.DB}
 get uid(){return this.session.operatorId}
 get agentMessageKey():{agent:string;key:string}|null{return null}
 get credentials(){return [this.session.id,this.uid,this.session.operator.version]}
 // The caller's authority, bound to `credentials`: a live session here, an integration token in IntegrationContext.
 get fence(){return authFence}
 sql(sql:string,...values:any[]){return this.db.prepare(sql).bind(...values)}
 async check(conversation?:string){const row=await this.sql(`SELECT 1 AS ok WHERE ${authority} AND ${this.fence}${conversation?' AND '+memberFence:''}`,...this.credentials,...(conversation?[conversation,this.uid]:[])).first();if(!row){const state=await this.db.prepare('SELECT authority FROM nook_storage WHERE id=1').first<{authority:string}>();if(state?.authority!=='normalized')fail(503,'Offline normalized storage conversion required');const active=await this.sql(`SELECT 1 WHERE ${this.fence}`,...this.credentials).first();fail(active?403:401,active?'Conversation access denied':'Sign in required')}}
 async rows<T=any>(sql:string,values:any[]=[],conversation?:string):Promise<T[]>{
  // Authorization is in the same SQL snapshot as the data, including empty reads.
  const fence=`${authority} AND ${this.fence}${conversation?' AND '+memberFence:''}`,credentials=[...this.credentials,...(conversation?[conversation,this.uid]:[])]
  const [result,guard]=await this.db.batch<T>([
   this.sql(`SELECT * FROM (${sql}) WHERE ${fence}`,...values,...credentials),
   this.sql(`SELECT 1 AS ok WHERE ${fence}`,...credentials),
  ])
  // D1 batches share a transaction, so empty reads and their authorization
  // check use the same snapshot without another database round trip.
  if(!guard.results.length)await this.check(conversation)
  return result.results
 }
 async one<T=any>(sql:string,values:any[]=[],conversation?:string):Promise<T|null>{return (await this.rows<T>(sql,values,conversation))[0]??null}
 async batch(statements:D1PreparedStatement[],conversation?:string,condition='1',values:any[]=[]){
  const key=crypto.randomUUID();
  try{await this.db.batch([this.sql('INSERT OR REPLACE INTO nook_audit_context VALUES(1,?)',this.uid),this.sql(`INSERT INTO nook_guard VALUES(?,CASE WHEN ${authority} AND ${this.fence}${conversation?' AND '+memberFence:''} AND (${condition}) THEN 1 ELSE 0 END)`,key,...this.credentials,...(conversation?[conversation,this.uid]:[]),...values),...statements,this.sql('DELETE FROM nook_guard WHERE id=?',key),this.sql('DELETE FROM nook_audit_context WHERE id=1')])}catch(error){await this.check(conversation);if(String(error).includes('CHECK constraint')||String(error).includes('UNIQUE constraint'))fail(409,'Concurrent change or invalid command; reload and retry the same intent');throw error}
 }
 async writable(conversation:string){if(!await this.one(`SELECT 1 WHERE ${channelWritable('?')}`,[conversation],conversation))fail(409,'Conversation is read-only; open its private channel or restore it before posting')}
 async writeBatch(statements:D1PreparedStatement[],conversation:string,condition='1',values:any[]=[]){
  await this.writable(conversation)
  try{await this.batch(statements,conversation,`${channelWritable('?')} AND (${condition})`,[conversation,...values])}catch(error){await this.writable(conversation);throw error}
 }
 attribution(resource:string):D1PreparedStatement[]{return []}
 event(conversation:string,kind:string,object:string){return conversationEvent(this,conversation,kind,object)}
 async hint(){await this.env.CHAT_HUB.get(this.env.CHAT_HUB.idFromName('workspace')).fetch('https://hub/hint',{method:'POST'}).catch(()=>undefined)}
}
export async function context(bindings:StorageBindings,headers:Headers,identity?:Promise<Session|null>){const env={...bindings,...authBindings(bindings)};const session=await(identity??operatorAuth(env).getSession(new Request(env.AUTH_ORIGIN+'/app',{headers})))??fail(401,'Sign in required');const c=new Context(env,session);await c.check();await initializeDefaultChannels(c);return c}
export type MessageWriter=Pick<Context,'uid'|'sql'|'event'>
export function conversationEvent(c:Pick<Context,'uid'|'sql'>,conversation:string,kind:string,object:string){
 return [c.sql('UPDATE nook_conversations SET seq=seq+1 WHERE id=?',conversation),c.sql('INSERT INTO nook_events SELECT id,seq,?,?,? FROM nook_conversations WHERE id=?',kind,object,c.uid,conversation)]
}
export function indexMessage(c:Pick<Context,'sql'>,id:string,conversation:string,body:string,source='native'){return c.sql('INSERT INTO nook_search(message,conversation,source,scope,body_lower) VALUES(?,?,?,?,?)',id,conversation,source,'|'+conversation+'|',body.toLowerCase())}
