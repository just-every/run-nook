import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {subscribe} from '../scripts/storage/websocket.mjs';
import {signIn,invite,browserEmailSignIn} from './auth-support.mjs';
import {keyHeaders} from './dev-key.mjs'
import {subscriber} from './push/packet.mjs';
export async function runOperatorSecurity({origin,owner,member,setupToken,request,post,get,sql,facts,check,fnId,withoutBrowser}){
 await check('operator-auth has no registration, unknown admission, preview-only GET/HEAD and single-use native confirmation',async()=>{
  await request('/api/register',{method:'POST',body:{name:'forbidden',password:'not-a-path'},status:401});await request('/api/login',{method:'POST',body:{name:'forbidden',password:'not-a-path'},status:401});
  const count=async()=>Number((await sql('SELECT COUNT(*) AS n FROM oa_operators'))[0].n),before=await count();
  await request('/auth/magic-link',{method:'POST',body:{email:'unknown@example.test'},status:202});assert.equal(await count(),before);
  await request('/auth/bootstrap',{method:'POST',body:{token:setupToken,displayName:'No second owner'},status:409});
  const result=await invite(origin,owner.cookie,'PendingSessionControl');assert.ok(result.user.id);
  const prior=await facts();await request('/auth/operator/status',{method:'POST',cookie:owner.cookie,body:{operatorId:result.user.id,status:'inactive'}});assert.deepEqual(await facts(),prior,'OA invalidation has no workspace revision');await get('/api/me',result.cookie,401);
  await request('/auth/operator/status',{method:'POST',cookie:owner.cookie,body:{operatorId:result.user.id,status:'active'}});await get('/api/me',result.cookie,401);
  const fresh=await signIn(origin,'pendingsessioncontrol@example.test',{productStatus:401});await get('/api/me',fresh.cookie,401);
  const initial=(await get('/api/conversations',owner.cookie)).data.find(c=>c.kind==='channel');await post('/api/team/access',{user:result.user.id,mode:'member',scopes:[initial.id]});fresh.user=(await get('/api/me',fresh.cookie)).data;
  const sessions=(await request('/auth/sessions?operatorId='+fresh.user.id,{cookie:owner.cookie})).data;const active=sessions.find(s=>s.active);assert.ok(active);await request('/auth/session/revoke',{method:'POST',cookie:owner.cookie,body:{sessionId:active.id},status:204});await get('/api/me',fresh.cookie,401);
 });
 await check('fresh access is refused for a working member and keeps DMs and private channels; an inactive member is regranted only the chosen channels',async()=>{
  const worker=await invite(origin,owner.cookie,'RegrantTarget'),id=worker.user.id;
  const channels=(await get('/api/conversations',owner.cookie)).data,welcome=channels.find(c=>c.kind==='channel');
  const secret=(await post('/api/conversations',{name:'Regrant private',kind:'private',participants:[id]})).data,other=await invite(origin,owner.cookie,'RegrantPeer');
  const dm=(await post('/api/conversations',{name:'Regrant DM',kind:'dm',participants:[other.user.id]},worker.cookie)).data;
  await post(`/api/conversations/${dm.id}/messages`,{body:'kept private bytes',intent:'regrant-dm'},worker.cookie);
  const memberships=async()=>(await sql(`SELECT conversation FROM nook_members WHERE user='${id}' ORDER BY conversation`)).map(r=>r.conversation),before=await memberships();
  assert.deepEqual(before,[welcome.id,secret.id,dm.id].sort());
  const refused=await post('/api/team/access',{user:id,mode:'member',scopes:[welcome.id]},owner.cookie,409);
  assert.match(refused.data.error??refused.raw,/already has access/);
  assert.deepEqual(await memberships(),before,'a refused fresh access changes nothing');
  assert.equal((await sql(`SELECT active FROM nook_access WHERE user='${id}'`))[0].active,1);
  await get(`/api/conversations/${dm.id}/messages`,worker.cookie);await get(`/api/conversations/${secret.id}/messages`,worker.cookie);
  await post('/auth/operator/status',{operatorId:id,status:'inactive'});await post('/auth/operator/status',{operatorId:id,status:'active'});
  assert.equal((await sql(`SELECT active FROM nook_access WHERE user='${id}'`))[0].active,0,'reactivation alone leaves product access off');
  await post('/api/team/access',{user:id,mode:'member',scopes:[welcome.id]});
  assert.deepEqual(await memberships(),[welcome.id],'inactive member is regranted exactly the chosen channels');
 });
 await check('workspace owner cannot read a member-only DM and retired captured-mail routes remain absent',async()=>{
  const second=await invite(origin,owner.cookie,'DmParticipant');const dm=(await post('/api/conversations',{name:'Members only',kind:'dm',participants:[second.user.id]},member.cookie)).data;
  await post(`/api/conversations/${dm.id}/messages`,{body:'Private member bytes',intent:'member-secret'},member.cookie);
  for(const path of [`/api/conversations/${dm.id}/messages`,`/api/conversations/${dm.id}/members`,`/api/conversations/${dm.id}/replay`,`/api/conversations/${dm.id}/outcomes`,`/api/conversations/${dm.id}/preferences`])await get(path,owner.cookie,403);
  await get(`/api/conversations/${dm.id}/messages`,second.cookie);
  await request('/__dev/outbox',{status:404});await request('/__dev/outbox',{status:404,extra:keyHeaders});await request('/__dev/outbox',{status:404,extra:{...keyHeaders,origin:'https://hostile.invalid'}});await request('/__dev/outbox',{status:404,extra:{...keyHeaders,'sec-fetch-site':'cross-site'}});
 });
 await check('NOOK-069 owner policy gates existing and new sessions until authenticator enrollment or challenge',async()=>{
  const policyPath='/api/team/member-authenticator',factorPath='/auth/authenticator';
  const email='authenticatorfixture@example.test';
  const memberWithFactor=await invite(origin,owner.cookie,'AuthenticatorFixture',email);
  const channel=(await post('/api/conversations',{name:'Authenticator test',kind:'private',participants:[memberWithFactor.user.id]})).data;
  const liveChannel=(await post('/api/conversations',{name:'Authenticator live test',kind:'private',participants:[memberWithFactor.user.id]})).data;
  const messages=`/api/conversations/${channel.id}/messages`,replay=`/api/conversations/${channel.id}/replay`;
  const marker='Authenticator private fixture',search='/api/search?q='+encodeURIComponent(marker);
  await post(messages,{body:marker,intent:'factor-fixture'});
  const existing=memberWithFactor.cookie;
  const device=(await post('/api/devices',{transport:'webpush',deviceClass:'mobile',
   subscription:subscriber('authenticator-fixture').subscription},existing)).data;
  await request('/api/devices',{method:'PATCH',body:{id:device.id,mobileWhenActive:'always'},cookie:existing});
  assert.match((await get(messages,existing)).raw,/Authenticator private fixture/);
  assert.equal((await get(search,existing)).data.items.length,1);
  const exportJob=(await post('/api/readable-exports',{scope:'conversation',conversationId:channel.id,custodyAccepted:true},existing)).data;
  const exportPath='/api/readable-exports/'+exportJob.id;
  let prepared=exportJob;
  for(let i=0;i<100&&!prepared.counts.messages;i++)prepared=(await post(exportPath+'/step',{},existing)).data;
  assert.equal(prepared.counts.messages,1);
  const exportPage=exportPath+'/pages/'+(prepared.pages-1);
  assert.ok((await get(exportPage,existing)).data.records.some(record=>record.data.body===marker));
  const policy=(await get(policyPath)).data;
  assert.equal(policy.enabled,false);
  const setPolicy=(enabled,version,cookie=owner.cookie,status=200,extra={})=>request(policyPath,{method:'PATCH',body:{enabled,version},cookie,status,extra});
  await setPolicy(true,policy.version,existing,403);
  await setPolicy(true,policy.version,owner.cookie,403,{origin:'https://hostile.invalid'});

  const hints=[],socket=await subscribe(origin,existing,hint=>hints.push(hint));
  try {
   for(let i=0;i<100&&!hints.some(hint=>hint.type==='ready');i++)await delay(20);
   assert.ok(hints.some(hint=>hint.type==='ready'));
   if(withoutBrowser)await setPolicy(true,policy.version);
   else await enableInYou(origin,owner.cookie);
   const enabled=(await get(policyPath)).data;
   assert.equal(enabled.enabled,true);
   const changed=await post(`/api/conversations/${liveChannel.id}/messages`,{body:'After the policy changed',intent:'factor-policy-change'});
   for(let i=0;i<100&&!hints.some(hint=>hint.type==='refresh');i++)await delay(20);
   assert.ok(hints.some(hint=>hint.type==='refresh'),'existing live connection loses access');
   assert.equal(hints.some(hint=>hint.conversation===liveChannel.id&&hint.frontier>=changed.data.sequence),false);

   const assertPending=async cookie=>{
    for(const path of [messages,search,replay,'/api/readable-exports',exportPath,exportPage,'/api/me','/api/devices','/auth/sessions']){
     const denied=await get(path,cookie,401);
     assert.equal(denied.data.error,'second_factor_required');
     assert.doesNotMatch(denied.raw,/Authenticator private fixture/);
    }
    assert.equal((await post(messages,{body:'Must not post',intent:'factor-refused-write'},cookie,401)).data.error,'second_factor_required');
    assert.equal((await post('/api/readable-exports',{scope:'permitted',custodyAccepted:true},cookie,401)).data.error,'second_factor_required');
    await assert.rejects(subscribe(origin,cookie,()=>{}),/WebSocket upgrade refused: 401/);
    const document=await get('/app',cookie,307);
    assert.equal(document.response.headers.get('location'),factorPath);
    assert.equal(document.raw,'');
    const transport=await request('/_serverFn/'+fnId,{cookie,extra:{'x-tsr-serverFn':'true',accept:'application/json'}});
    assert.match(transport.raw,/"href":"\/auth\/authenticator"/);
    assert.doesNotMatch(transport.raw,/Authenticator private fixture/);
   };
   const form=async(cookie,body,status,extra={})=>{
    const response=await fetch(origin+factorPath,{method:body?'POST':'GET',redirect:'manual',headers:{
     Cookie:cookie,Origin:origin,...(body?{'Content-Type':'application/x-www-form-urlencoded'}:{}),...extra,
    },body:body&&new URLSearchParams(body)});
    assert.equal(response.status,status,'authenticator form status');
    assert.match(response.headers.get('cache-control'),/no-store/);
    return response;
   };
   const setup=async cookie=>{
    const html=await (await form(cookie,null,200)).text();
    assert.ok(html.includes('Set up your authenticator app'));
    const key=html.match(/id="authenticator-setup-key">([A-Z2-7]{32})</)?.[1];
    assert.ok(key,'setup page has a manual key');
    return key;
   };
   const upgraded=async(cookie,code)=>{
    const response=await form(cookie,{code,returnTo:'/app?view=chat'},303);
    assert.equal(response.headers.get('location'),'/app?view=chat');
    const fresh=response.headers.get('set-cookie')?.split(';')[0];
    assert.ok(fresh&&fresh!==cookie,'challenge rotates the session cookie');
    await get('/api/me',cookie,401);
    assert.match((await get(messages,fresh)).raw,/Authenticator private fixture/);
    assert.ok((await get(search,fresh)).data.items.length>0);
    await get(replay,fresh);
    await get('/api/readable-exports',fresh);
    assert.ok((await get(exportPage,fresh)).data.records.some(record=>record.data.body===marker));
    const live=await subscribe(origin,fresh,()=>{});
    await live.close();
    return fresh;
   };

   await assertPending(existing);
   const preEnrollment=await signIn(origin,email,{productStatus:401});
   assert.equal(preEnrollment.location,factorPath);
   await assertPending(preEnrollment.cookie);
   const key=await setup(existing);
   assert.ok(key!==await setup(preEnrollment.cookie),'each pending session has its own setup key');
   await form(existing,{code:'bad'},400);
   await form(existing,{code:totp(key) },403,{Origin:'https://hostile.invalid'});
   const step=Math.floor(Date.now()/30_000);
   const enrolled=await upgraded(existing,totp(key,step-1));
   const devices=(await get('/api/devices',enrolled)).data.devices;
   assert.ok(devices.some(row=>row.id===device.id&&row.current===1&&row.mobileAlways===1),
    'verification keeps the browser’s push subscription and routing preference');

   const fresh=await signIn(origin,email,{productStatus:401});
   assert.equal(fresh.location,factorPath);
   await assertPending(fresh.cookie);
   const challenge=await (await form(fresh.cookie,null,200)).text();
   assert.ok(challenge.includes('Enter your authenticator code'));
   assert.ok(!challenge.includes('authenticator-setup-key'),'an enrolled account never exposes its key again');
   await form(fresh.cookie,{code:totp(key,step-1)},400);
   const verified=await upgraded(fresh.cookie,totp(key));
   await get('/api/me',enrolled);

   const invited=await invite(origin,owner.cookie,'AuthenticatorNewInvite','authenticatornewinvite@example.test',{productStatus:401});
   assert.equal(invited.location,factorPath);
   await get('/api/me',invited.cookie,401);
   const newKey=await setup(invited.cookie);
   for(let i=0;i<5;i++)await form(invited.cookie,{code:'bad'},400);
   const anotherInviteSession=await signIn(origin,'authenticatornewinvite@example.test',{productStatus:401});
   const lockoutStarted=Date.now();
   await form(anotherInviteSession.cookie,{code:totp(newKey)},429);
   assert.equal((await sql("SELECT count(*) AS n FROM nook_audit WHERE kind='auth.authenticator-lockout'"))[0].n,1);
   assert.equal((await sql(`SELECT count(*) AS n FROM oa_limits WHERE count=6 AND window>=${lockoutStarted}
    AND window=(SELECT at FROM nook_audit WHERE kind='auth.authenticator-lockout')`))[0].n,1,
    'the lockout window starts when the account first hits the limit');
   assert.equal((await sql("SELECT count(*) AS n FROM nook_messages WHERE body='Must not post'"))[0].n,0);
   await get('/api/me',owner.cookie);
   const disabled=(await setPolicy(false,enabled.version)).data;
   await get('/api/me',invited.cookie);
   const enabledAgain=(await setPolicy(true,disabled.version)).data;
   assert.equal((await get('/api/me',verified,401)).data.error,'second_factor_required');
   if(!withoutBrowser)await enrollThroughEmailInBrowser(origin,'authenticatorbrowser@example.test',owner.cookie);
   await setPolicy(false,enabledAgain.version);
  }finally{await socket.close()}
 });

}

async function enrollThroughEmailInBrowser(origin,email,ownerCookie) {
 await invite(origin,ownerCookie,'AuthenticatorBrowser',email,{productStatus:401});
 const {chromium,expect}=await import('@playwright/test');
 const browser=await chromium.launch({headless:true});
 try {
  const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
  await browserEmailSignIn(page,origin,email,{destination:'/auth/authenticator'});
  await expect(page.getByRole('heading',{name:'Set up your authenticator app'})).toBeVisible();
  const setupKey=await page.locator('#authenticator-setup-key').textContent();
  assert.ok(setupKey,'the browser shows a manual setup key');
  await page.getByLabel('Six-digit code').fill(totp(setupKey));
  await page.getByRole('button',{name:'Verify and finish setup'}).click();
  await expect(page).toHaveURL(origin+'/app');
  await expect(page.locator('.workspace#primary')).toBeVisible();
 }finally{await browser.close()}
}

async function enableInYou(origin,cookie) {
 const {chromium,expect}=await import('@playwright/test');
 const browser=await chromium.launch({headless:true});
 try {
  const context=await browser.newContext({serviceWorkers:'block'});
  const at=cookie.indexOf('=');
  await context.addCookies([{name:cookie.slice(0,at),value:cookie.slice(at+1),url:origin}]);
  const page=await context.newPage();
  await page.goto(origin+'/app?view=you');
  const section=page.getByRole('region',{name:'Member sign-in',exact:true});
  await section.getByRole('checkbox',{name:'Require authenticator codes for members'}).check();
  await section.getByRole('button',{name:'Save sign-in settings'}).click();
  await expect(section.getByRole('status')).toHaveText('Authenticator codes are required for members.');
 }finally{await browser.close()}
}

// Independent RFC 6238 test client using an authenticator's manual setup key.
function totp(setupKey,step=Math.floor(Date.now()/30_000)) {
 const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567',bytes=[];
 let bits=0,value=0;
 for(const char of setupKey){
  value=(value<<5)|alphabet.indexOf(char);
  bits+=5;
  if(bits>=8){bits-=8;bytes.push((value>>>bits)&255)}
 }
 const counter=Buffer.alloc(8);
 counter.writeBigUInt64BE(BigInt(step));
 const digest=createHmac('sha1',Buffer.from(bytes)).update(counter).digest();
 return String((digest.readUInt32BE(digest[19]&15)&0x7fffffff)%1_000_000).padStart(6,'0');
}
