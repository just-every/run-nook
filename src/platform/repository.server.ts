import {context,type StorageBindings} from './storage/context'
import {read} from './storage/read'
import {write} from './storage/commands'
import {imports} from './storage/imports'
import {upload,download,remove,recoverDeletes} from './storage/files'
import {connect} from './storage/live'
import {productSession,authBindings} from './operator-auth.server'
import {factorRequired} from './member-factor.server.mjs'
import {Fault} from '../family/team-chat/domain'
import type {Session} from '../base/modules/operator-auth/index.mjs'
export type Bindings=StorageBindings
// Normal application paths only use authorized row-level repositories. Legacy
// documents are admitted exclusively by the paused offline conversion command.
export class Repository {
 constructor(private env:Bindings){}
 private authentication:Promise<Awaited<ReturnType<typeof context>>>|undefined
 private identity:Promise<Session|null>|undefined
 private identify(headers:Headers){const env={...this.env,...authBindings(this.env)};return this.identity??=productSession(env,new Request(env.AUTH_ORIGIN+'/app',{headers}))}
 nativeSession(headers:Headers){return this.identify(headers).catch(error=>{if(error instanceof Fault&&error.message===factorRequired)return null;throw error})}
 // A Repository belongs to one request. Every data statement still fences the
 // current session and membership; only parsing the same session is shared.
 authenticated(headers:Headers){return this.authentication??=context(this.env,headers,this.identify(headers))}
 async session(headers:Headers){return read(await this.authenticated(headers),'me')}
 async read(headers:Headers,action:string,id='',input={}){return read(await this.authenticated(headers),action,id,input)}
 // Read acknowledgements change no event frontier; their response carries
 // current counters, so a live broadcast would have no changed hint to send.
 async write(headers:Headers,action:string,id:string,input:Record<string,any>){const c=await this.authenticated(headers),result=await write(c,action,id,input);if(action!=='read')await c.hint();if(action==='edit'&&input.delete)await recoverDeletes(this.env);return result}
 async imports(headers:Headers,action:string,id:string,input:any={}){return imports(await context(this.env,headers),action,id,input)}
 async upload(headers:Headers,id:string,input:Record<string,any>){return upload(await context(this.env,headers),id,input)}
 async download(headers:Headers,id:string){return download(await context(this.env,headers),id)}
 async deleteAttachment(headers:Headers,id:string){return remove(await context(this.env,headers),id)}
 async live(request:Request){return connect(await context(this.env,request.headers),request)}
}
