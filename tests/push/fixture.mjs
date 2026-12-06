import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readdir,readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createServer} from 'node:net';
import {mailBindings,mailEdge,registerMailEdge} from '../mail-edge.mjs';
import {d1Client,d1Server} from '../../scripts/local/d1-wire.mjs';
const require=createRequire(import.meta.url),{Miniflare,Log,LogLevel,convertV4MiniflareOptions}=createRequire(require.resolve('wrangler'))('miniflare');
// The test's own D1 reads and portability calls reach the same database through one request each.
const wire=d1Server({d1Databases:['DB'],compatibilityDate:'2026-09-08'});
const withWire=({port,host,log,...worker})=>convertV4MiniflareOptions({port,host,log,workers:[worker,wire]});
// Run the emitted application and actual Durable Object alarms. The network fake is
// the outbound HTTPS edge: no provider account or vendor request is used.
export async function installation(edge,{bootstrap=true,migrate=true,origin:configuredOrigin,workerOptions={},now}={}){
 const port=await new Promise((resolve,reject)=>{const server=createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>resolve(port))})});
 const origin=configuredOrigin??'http://127.0.0.1:'+port,secret=crypto.randomUUID()+crypto.randomUUID(),token=crypto.randomUUID()+crypto.randomUUID();
 const modules=[{type:'ESModule',path:resolve('dist/server/index.js')},...(await readdir('dist/server/assets')).filter(name=>name.endsWith('.js')).map(name=>({type:'ESModule',path:resolve('dist/server/assets',name)}))];
 // A test-only entry module injects deterministic time inside the real Worker; production has no clock input.
 if(now!==undefined){assert.ok(Number.isSafeInteger(now));modules.unshift({type:'ESModule',path:resolve('dist/server/pinned-clock.js'),contents:`import worker from './index.js'; export {ChatHub} from './index.js'; let clock=${now}; Date.now=()=>clock; export default {...worker,fetch(...args){clock++;return worker.fetch(...args)}};`})}
 const mail=mailEdge(edge);let unregister;
 const options={port,host:'127.0.0.1',name:'nook-push-test',routes:['*/*'],modules,modulesRoot:resolve('dist/server'),compatibilityDate:'2026-09-08',compatibilityFlags:['nodejs_compat'],d1Databases:['DB'],r2Buckets:['FILES'],durableObjects:{CHAT_HUB:{className:'ChatHub',useSQLite:true}},bindings:{AUTH_ORIGIN:origin,AUTH_LOCAL:'true',OWNER_EMAIL:'owner@example.test',SESSION_SECRET:secret,SETUP_TOKEN:token,...mailBindings},outboundService:request=>mail.fetch(request),log:new Log(LogLevel.ERROR)};
 Object.assign(options,{...workerOptions,bindings:{...options.bindings,...workerOptions.bindings}});
 const mf=new Miniflare(withWire(options));
 unregister=registerMailEdge(origin,mail);
 try{
 let database=d1Client(await mf.getWorker(wire.name));
 // Runtime reload invalidates Miniflare's Worker proxies. Keep calls delegated
 // to the current real D1 binding across the configuration-rotation proof.
 const db={prepare:query=>database.prepare(query),batch:statements=>database.batch(statements),exec:query=>database.exec(query)};
 // Miniflare's SQL exec splits multiline triggers incorrectly; use Wrangler's
 // public migration reader to preserve complete SQLite statements.
 const {unstable_splitSqlQuery}=require('wrangler');
 if(migrate)for(const name of (await readdir('migrations')).filter(n=>n.endsWith('.sql')).sort()){try{await db.batch(unstable_splitSqlQuery(await readFile(resolve('migrations',name),'utf8')).map(query=>db.prepare(query)))}catch(error){throw new Error('Migration '+name+': '+error.message,{cause:error})}}
 const raw=(path,method='GET',body,cookie='',extra={})=>mf.dispatchFetch(origin+path,{method,redirect:'manual',headers:{origin,host:new URL(origin).host,...(cookie?{cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'}),...extra},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const call=async(path,method='GET',body,cookie='',status=200,extra={})=>{const response=await raw(path,method,body,cookie,extra);assert.equal(response.status,status,method+' '+path);return response.status===204?null:response.json()};
 const confirmLatest=async()=>{const message=mail.messages.at(-1);assert.ok(message,'fake provider accepted the sign-in');const link=new URL(message.text.trim().split('\n').at(-1));const accepted=await raw('/auth/confirm','POST',{token:link.searchParams.get('token')});assert.equal(accepted.status,303);const cookie=accepted.headers.get('set-cookie').split(';')[0];return {cookie,user:await call('/api/me','GET',undefined,cookie)}};
 const signIn=async email=>{await call('/auth/magic-link','POST',{email,returnTo:'/app'},'',202);return confirmLatest()};
 const withRotatedSecret=async work=>{await mf.setOptions(withWire({...options,bindings:{...options.bindings,SESSION_SECRET:crypto.randomUUID()+crypto.randomUUID()}}));database=d1Client(await mf.getWorker(wire.name));try{return await work()}finally{await mf.setOptions(withWire(options));database=d1Client(await mf.getWorker(wire.name))}};
 if(!bootstrap)return {mf,db,raw,call,origin,signIn,close:async()=>{unregister();await mf.dispose()}};
 const initial=await raw('/auth/bootstrap','POST',{token,displayName:'Owner'});assert.equal(initial.status,303);const ownerCookie=initial.headers.get('set-cookie').split(';')[0];
 const owner=await call('/api/me','GET',undefined,ownerCookie);
 const invite=async(name,conversation,mode='member')=>{const email=name+'@example.test';await call('/api/team/invitations','POST',{email,role:'member',mode,scopes:[conversation]},ownerCookie);await call('/auth/invite','POST',{email,displayName:name,role:'member'},ownerCookie,202);return confirmLatest()};
 return {mf,db,raw,call,owner,ownerCookie,invite,signIn,withRotatedSecret,origin,close:async()=>{unregister();await mf.dispose()}};
 }catch(error){unregister?.();await mf.dispose();throw error}
}
export async function until(check,label,timeout=25_000){const end=Date.now()+timeout;while(Date.now()<end){const value=await check();if(value)return value;await new Promise(resolve=>setTimeout(resolve,100))}throw Error('Timed out: '+label)}
