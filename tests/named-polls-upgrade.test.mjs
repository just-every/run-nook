import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'

test('migration 0112 preserves a populated anonymous poll and repairs its converted conversation',t=>{
 const db=new DatabaseSync(':memory:')
 t.after(()=>db.close())
 const directory=new URL('../migrations/',import.meta.url)
 const apply=file=>db.exec(readFileSync(new URL(file,directory),'utf8'))
 for(const file of readdirSync(directory).filter(name=>name.endsWith('.sql')&&name<'0112_named_polls.sql').sort())apply(file)

 // Before 0112 a conversion moved the poll's message but left poll custody in the original DM.
 db.exec(`
  INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
   VALUES ('creator','creator@example.test','Creator','owner','active',100);
  INSERT INTO nook_access(user,mode,active) VALUES ('creator','member',1);
  INSERT INTO nook_conversations(id,name,kind,owner) VALUES ('old','Original','dm','creator'),('new','Converted','private','creator');
  INSERT INTO nook_messages(id,conversation,author,body,body_lower,version,deleted,created,intent,payload,sequence,ordinal,author_ordinal)
   VALUES ('poll','new','creator','Question?','question?',1,0,'2026-01-01T00:00:00.000Z','intent','{}',1,1,1);
  INSERT INTO nook_polls VALUES ('poll','old','creator',1,1,1,200,150,'creator',100);
  INSERT INTO nook_poll_options VALUES ('poll',1,'One',1),('poll',2,'Two',1);
  INSERT INTO nook_poll_votes VALUES ('poll','old','creator','opaque ballot fixture',125);
 `)
 const poll=()=>({...db.prepare("SELECT * FROM nook_polls WHERE message='poll'").get()})
 const ballot=()=>({...db.prepare("SELECT * FROM nook_poll_votes WHERE message='poll'").get()})
 const options=()=>db.prepare("SELECT * FROM nook_poll_options WHERE message='poll' ORDER BY position").all()
 const revision=conversation=>db.prepare('SELECT revision FROM nook_exit_changes WHERE conversation=?').get(conversation).revision
 const before={poll:poll(),ballot:ballot(),options:options(),oldRevision:revision('old'),newRevision:revision('new')}

 const createNamed="INSERT INTO nook_polls VALUES ('named','new','creator',0,0,1,NULL,NULL,NULL,200)"
 assert.throws(()=>db.exec(createNamed),/CHECK constraint/)
 apply('0112_named_polls.sql')
 assert.deepEqual(poll(),{...before.poll,conversation:'new'})
 assert.deepEqual(ballot(),{...before.ballot,conversation:'new'})
 assert.deepEqual(options(),before.options)
 assert.ok(revision('old')>before.oldRevision&&revision('new')>before.newRevision,'the move invalidates exports of both conversations')

 db.exec(createNamed)
 db.exec("INSERT INTO nook_poll_named_votes VALUES ('named','creator','[1]',225)")
 assert.equal(db.prepare("SELECT choices FROM nook_poll_named_votes WHERE message='named'").get().choices,'[1]')
})
