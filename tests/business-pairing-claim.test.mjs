import './import-door-support.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {teamFixture} from './team-sql-support.mjs';
import {mailBindings} from './mail-edge.mjs';

// A Business pairs a self-hosted Nook with the six settings its Set up door issues (RER_IMPORT_DOOR=on included),
// then its owner claims through Nook's real /auth/owner-claim door on migrated native storage.
const canonical=v=>Array.isArray(v)?`[${v.map(canonical).join(',')}]`:v&&typeof v==='object'?`{${Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,i])=>`${JSON.stringify(k)}:${canonical(i)}`).join(',')}}`:JSON.stringify(v);
test('a Business-paired owner claims Nook, its import door opens, and another installation cannot claim',async()=>{
 const {ownerClaim}=await import('../src/platform/owner-claim.server.ts');
 const f=await teamFixture({bootstrap:false});
 try{
  const origin='http://127.0.0.1:15820',issuer='https://business.example.test',installation=randomUUID(),kid='business-1';
  const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
  const {x,y}=await crypto.subtle.exportKey('jwk',pair.publicKey),keys={[kid]:{kty:'EC',crv:'P-256',x,y}};
  const env={DB:f.adapter,AUTH_ORIGIN:origin,AUTH_LOCAL:'true',OWNER_EMAIL:'owner@example.test',SESSION_SECRET:'synthetic-test-secret-at-least-thirty-two-characters',
   SETUP_TOKEN:'synthetic-test-setup-token-thirty-two-characters',...mailBindings,
   RER_OWNER_CLAIM_ISSUER:issuer,RER_OWNER_CLAIM_INSTALLATION_ID:installation,RER_OWNER_CLAIM_APP_ORIGIN:origin,RER_OWNER_CLAIM_PUBLIC_KEYS:canonical(keys),
   RER_IMPORT_DOOR:'on',RER_BUSINESS_TRUST:canonical({v:1,issuer,audience:origin,subject:installation,keys})};
  async function token(changes={}){
   const now=Math.floor(Date.now()/1000),encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
   const input=encode({alg:'ES256',typ:'rer-owner-claim+jwt',kid})+'.'+encode({v:1,iss:issuer,aud:origin,installationId:installation,email:env.OWNER_EMAIL,jti:randomUUID(),iat:now,exp:now+300,...changes});
   return input+'.'+Buffer.from(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},pair.privateKey,Buffer.from(input))).toString('base64url');
  }
  const claim=(method,body)=>ownerClaim(env,new Request(origin+'/auth/owner-claim',{method,headers:{Origin:origin,Host:new URL(origin).host,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}));
  const count=table=>f.db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n;
  const door=()=>f.db.prepare("SELECT enabled FROM ik_door_settings WHERE installation_id='nook-history-imports-v1'").get();
  for(const method of ['GET','HEAD'])assert.equal((await claim(method)).status,200,`${method} confirmation page opens on a paired install`);
  const wrong=await claim('POST',{token:await token({installationId:randomUUID()})});
  assert.equal(wrong.status,403,'a claim for another installation is refused');
  assert.equal(count('oa_operators')+count('oc_owner_claims'),0);assert.equal(door(),undefined);
  const won=await claim('POST',{token:await token(),displayName:'Owner',returnTo:'/app'});
  assert.equal(won.status,303,'the authorized owner claims');
  assert.deepEqual(f.db.prepare('SELECT lower(email) AS email,role,status FROM oa_operators').all().map(r=>({...r})),[{email:'owner@example.test',role:'owner',status:'active'}]);
  assert.equal(door()?.enabled,1,'the completed claim opens the Business import door');
  assert.equal((await claim('POST',{token:await token()})).status,409,'the installation is claimed once');
  assert.equal(count('oa_operators'),1);
 }finally{f.close()}
});
