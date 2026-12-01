import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {teamFixture} from './team-sql-support.mjs';
// C14 delivery state machine and deduplication over the real storage commands
// and migrations, with a fake sender at the mail edge and an explicit clock.
const require=createRequire(import.meta.url),{build}=createRequire(require.resolve('wrangler'))('esbuild');
const dir=await mkdtemp(join(tmpdir(),'nook-notify-'));after(()=>rm(dir,{recursive:true,force:true}));
const outfile=join(dir,'notify.mjs');
await build({stdin:{contents:"export {Context} from './src/platform/storage/context';export {send} from './src/platform/storage/messages';export {drainNotifications} from './src/notify/run';export {updateNotifySettings,notifySettings} from './src/notify/preferences';export {RETRY_MS,GATHER_MS} from './src/notify/queue'",resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',outfile,logLevel:'silent'});
const {Context,send,drainNotifications,updateNotifySettings,notifySettings,RETRY_MS,GATHER_MS}=await import(outfile);

async function fixture(){
 const f=await teamFixture();
 const env={DB:f.adapter,FILES:{},CHAT_HUB:{idFromName:()=>'',get:()=>({fetch:async()=>new Response()})},AUTH_ORIGIN:'http://127.0.0.1:15820'};
 const person=async name=>{const accepted=await f.accept(await f.invite(name+'@example.test'));return f.auth.getSession(f.request('/auth/session',null,accepted.headers.get('set-cookie').split(';')[0]))};
 const sam=new Context(env,f.owner),rowan=new Context(env,await person('rowan'));
 const sent=[];let outcome=()=>({ok:true});
 const fake=async mail=>{sent.push(mail);return outcome(mail)};
 const drain=at=>drainNotifications(env,fake,at);
 const rows=()=>f.db.prepare('SELECT state,attempts,error,due,reason FROM nook_notify_queue ORDER BY created,id').all().map(r=>({...r}));
 const mention=(intent,extra={})=>send(sam,'launch',{body:'CANARY-BODY '+intent,intent,mentions:[rowan.uid],...extra});
 return {f,env,sam,rowan,sent,drain,rows,mention,fail:value=>{outcome=value}};
}

test('a refused send retries on the schedule, shows as not delivered, then is given up; an unconfirmed send is never repeated',async()=>{
 const t=await fixture();try{
  await updateNotifySettings(t.rowan,{mentions:true});
  t.fail(()=>({ok:false,error:'refused',retryable:true}));
  const start=Date.parse((await t.mention('refused')).created);let at=start+GATHER_MS;
  for(let attempt=1;attempt<=RETRY_MS.length;attempt++){
   const next=await t.drain(at);assert.deepEqual(t.rows().map(({state,attempts,error})=>({state,attempts,error})),[{state:'retrying',attempts:attempt,error:'refused'}]);
   assert.equal(next,at+RETRY_MS[attempt-1]);at=next;
  }
  const visible=await notifySettings(t.sam);assert.equal(visible.notDelivered[0].recipient,'rowan');assert.equal(visible.notDelivered[0].error,'refused');assert.equal(visible.workspace.notDelivered.count,1,'the owner sees it too');
  assert.equal((await notifySettings(t.rowan)).problem.error,'refused','and the recipient');
  assert.equal(await t.drain(at),null);assert.deepEqual(t.rows().map(r=>r.state),['failed'],'given up after the last attempt');
  assert.equal(t.sent.length,RETRY_MS.length+1);
  // A send that stopped after it may have gone out is not confirmed and never retried.
  t.fail(()=>({ok:true}));await t.mention('lost');t.f.db.prepare("UPDATE nook_notify_queue SET state='sending',due=? WHERE state='pending'").run(at);
  const before=t.sent.length;await t.drain(at+1);
  assert.deepEqual(t.rows().map(r=>({state:r.state,error:r.error})),[{state:'failed',error:'refused'},{state:'failed',error:'uncertain'}]);assert.equal(t.sent.length,before);
 }finally{t.f.close()}
});
