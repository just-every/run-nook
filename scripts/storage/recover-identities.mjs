import {validateNormalizedArchive} from '../../src/platform/storage/archive-validation.mjs';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,lstatSync,chmodSync,unlinkSync} from 'node:fs';
import {resolve} from 'node:path';
import {identityMapping} from '../local/identity-recovery.mjs';

export function retainedPeople(db) {
 return db.prepare("SELECT id,name,email,role,active FROM nook_actors WHERE role<>'app' ORDER BY id").all()
  .map(actor=>({...actor,active:!!actor.active}));
}

export async function validateRecovery(db,mapping) {
 if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok' ||
    db.prepare('SELECT authority FROM nook_storage WHERE id=1').get()?.authority!=='normalized')
  throw Error('Invalid normalized source');
 if(db.prepare('SELECT count(*) AS n FROM oa_operators').get().n ||
    db.prepare('SELECT count(*) AS n FROM oa_bootstrap').get().n)
  throw Error('Auth store already populated');
 const users=identityMapping({users:retainedPeople(db)},mapping);
 await validateNormalizedArchive({read:async table=>db.prepare('SELECT * FROM '+table).all()});
 return users;
}

export function writeRecoveredIdentities(db,owner,users) {
 const now=Date.now();
 const insert=db.prepare('INSERT INTO oa_operators(id,email,display_name,role,status,version,created_at) VALUES(?,?,?,?,?,1,?)');
 for(const user of users)
  insert.run(user.id,user.email,user.name,user.role,user.active?'active':'inactive',now);
 db.prepare('INSERT INTO oa_bootstrap VALUES(1,?,?)').run(owner,now);
 return {ok:true,users:users.length,sessions:0};
}

export async function recoverNormalized(source,target,mapping) {
 source=resolve(source);target=resolve(target);
 if(source===target||!lstatSync(source).isFile())throw Error('A regular offline source and new target are required');
 try{lstatSync(target);throw Error('Target exists')}catch(error){if(error.code!=='ENOENT')throw error}
 const db=new DatabaseSync(source,{readOnly:true});
 let out,created=false;
 try {
  const users=await validateRecovery(db,mapping);
  db.prepare('VACUUM INTO ?').run(target);
  created=true;
  chmodSync(target,0o600);
  out=new DatabaseSync(target);
  out.exec('BEGIN IMMEDIATE');
  const result=writeRecoveredIdentities(out,mapping.owner,users);
  out.exec('COMMIT');
  return result;
 } catch(error) {
  out?.close();out=null;
  if(created)unlinkSync(target);
  throw error;
 } finally {
  out?.close();
  db.close();
 }
}
if(process.argv[1]===new URL(import.meta.url).pathname){
 const [source,target,mapping,...extra]=process.argv.slice(2);
 if(!source||!target||!mapping||extra.length)throw Error('recover-identities.mjs SOURCE.sqlite NEW.sqlite MAPPING.json');
 console.log(JSON.stringify(await recoverNormalized(source,target,JSON.parse(readFileSync(mapping,'utf8')))));
}
