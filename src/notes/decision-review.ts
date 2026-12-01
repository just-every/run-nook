import {allowedGrant} from '../team/access'
import type {Context} from '../platform/storage/context'

export const decisionEvidenceFence=`(? IS NULL OR EXISTS(
 SELECT 1 FROM nook_notes n JOIN nook_conversations cv ON cv.id=n.conversation
 WHERE n.id=? AND n.conversation=? AND cv.kind<>'dm' AND n.deleted=0
))`

// A note version and its review items commit together. Several decisions can
// cite one note, but each decision gets at most one item per saved version.
export function queueDecisionReviews(c:Context,conversation:string,note:string){
 return c.sql(`INSERT INTO nook_decision_reviews(id,outcome,note,note_version,user,conversation,event_seq,state,created)
 SELECT 'decision-review:'||o.id||':'||n.id||':'||n.version,o.id,n.id,n.version,o.author,n.conversation,cv.seq,'open',n.updated
 FROM nook_notes n JOIN nook_conversations cv ON cv.id=n.conversation
 JOIN nook_decision_evidence e ON e.note=n.id JOIN nook_outcomes o ON o.id=e.outcome AND o.conversation=n.conversation
 JOIN nook_members m ON m.conversation=n.conversation AND m.user=o.author
 WHERE n.id=? AND n.conversation=? AND o.kind='decision' AND o.status='recorded' AND ${allowedGrant('m.user','m.conversation')}`,note,conversation)
}
