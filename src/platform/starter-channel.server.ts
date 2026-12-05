import type {FirstRunContent} from '@runeditrun/rer/modules/first-run'
import {allowedGrant} from '../team/access'
import {creationAllowed} from '../team/workspace-policy.server'
import firstRun from '../first-run.json'
import type {Context} from './storage/context'

const receipt=firstRun.starter.rows[0].values.id
const pending="id=? AND service='installer' AND kind='workspace.first-content' AND outcome='uncertain' AND scope='workspace'"

function introduction(content?:FirstRunContent) {
 if(!content)return firstRun.starterChannel
 const offers=Array.isArray(content.offers)?content.offers.map(offer=>offer?.name).filter(name=>typeof name==='string').join(', '):''
 const description=[typeof content.about==='string'&&content.about,offers].filter(Boolean).join('\n\n')
 return {name:'welcome',description:(description||firstRun.starterChannel.description).slice(0,2000).trim()}
}

export async function openStarterChannel(c:Context) {
 if(c.session.operator.role!=='owner')return null
 if(await c.one(`SELECT 1 FROM nook_audit WHERE ${pending}`,[receipt])){
  const id=crypto.randomUUID()
  const {name,description}=introduction((firstRun as {content?:FirstRunContent}).content)
  // The native session, installation claim and channel policy must all still
  // authorize this owner when the receipt is consumed.
  await c.batch([
   c.sql(`INSERT INTO nook_conversations(id,name,kind,owner)
    SELECT ?,?,'private',o.id FROM oa_bootstrap b JOIN oa_operators o ON o.id=b.claim_id
    WHERE b.singleton=1 AND o.id=? AND o.role='owner' AND ${creationAllowed('o.id','private')}
    AND EXISTS(SELECT 1 FROM oa_first_run WHERE singleton=1)
    AND NOT EXISTS(SELECT 1 FROM rer_first_run WHERE hash='restored-v1')
    AND EXISTS(SELECT 1 FROM nook_audit WHERE ${pending})
    AND NOT EXISTS(SELECT 1 FROM nook_conversations)`,id,name,c.uid,receipt),
   c.sql('INSERT INTO nook_members(conversation,user) SELECT id,owner FROM nook_conversations WHERE id=?',id),
   c.sql('INSERT INTO nook_channel_descriptions(conversation,description) SELECT id,? FROM nook_conversations WHERE id=?',description,id),
   c.sql(`UPDATE nook_audit SET at=?,scope=?,reason='Created the starter channel',outcome='confirmed',count=1
    WHERE id=? AND EXISTS(SELECT 1 FROM nook_conversations WHERE id=?)`,Date.now(),id,receipt,id),
  ])
 }
 return c.one<{id:string}>(`SELECT m.conversation AS id FROM nook_members m
  JOIN nook_audit a ON a.scope=m.conversation
  WHERE a.id=? AND a.outcome='confirmed' AND m.user=? AND ${allowedGrant('m.user','m.conversation')}
  AND NOT EXISTS(SELECT 1 FROM nook_channel_settings s WHERE s.conversation=m.conversation AND s.archived=1)
  AND NOT EXISTS(SELECT 1 FROM nook_members other WHERE other.user=m.user AND other.conversation<>m.conversation
   AND ${allowedGrant('other.user','other.conversation')})`,[receipt,c.uid])
}
