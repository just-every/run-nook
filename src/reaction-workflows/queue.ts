import type {ReactionEmoji} from '../family/team-chat/reaction-workflows'
import type {Context} from '../platform/storage/context'

// This runs in the reaction transaction, before inserting the reaction itself.
// A retry, a second reactor, or removing and re-adding cannot enqueue it twice.
export function queueReactionRequest(c:Context,conversation:string,source:string,emoji:ReactionEmoji){
 return c.sql(`INSERT INTO nook_reaction_workflow_runs(conversation,source,version,due,state)
 SELECT conversation,?,version,?,'pending' FROM nook_reaction_workflows
 WHERE conversation=? AND state='published' AND emoji=?
 AND NOT EXISTS(SELECT 1 FROM nook_reactions WHERE message=? AND user=? AND emoji=?)
 ON CONFLICT(conversation,source) DO NOTHING`,source,Date.now(),conversation,emoji,source,c.uid,emoji)
}
