import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';

test('NOOK-062 preserves text-free previews on existing subscriptions and defaults new subscriptions to full',()=>{
 const db=new DatabaseSync(':memory:');
 const migrations=new URL('../migrations/',import.meta.url),upgrade='0109_push_preview.sql';
 const apply=file=>db.exec(readFileSync(new URL(file,migrations),'utf8'));
 try{
  for(const file of readdirSync(migrations).filter(name=>name.endsWith('.sql')&&name<upgrade).sort())apply(file);
  const insert=()=>db.prepare("INSERT INTO nook_push_devices(id,user,session,version,transport,endpoint_hash,subscription,created,updated) VALUES(?,'member','session',1,'webpush',?,'{}',1,1)");
  insert().run('existing','existing-endpoint');
  const original=db.prepare('SELECT * FROM nook_push_devices').get();
  apply(upgrade);
  assert.deepEqual(db.prepare('SELECT * FROM nook_push_devices').get(),{__proto__:null,...original,preview:'sender'});
  insert().run('new','new-endpoint');
  assert.equal(db.prepare("SELECT preview FROM nook_push_devices WHERE id='new'").get().preview,'full');
 }finally{db.close()}
});
