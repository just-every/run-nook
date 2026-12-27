import type {Context} from './context'
import {read} from './read'

export async function conversationProjection(c:Context,q:URLSearchParams){
 const id=q.get('conversation')!,landing=q.get('landing')==='1'
 const thread=q.get('thread'),target=q.get('focus'),before=q.get('before'),threadBefore=q.get('threadBefore')
 // A legacy card link and a panel opened over a message both use focus.
 // Only the former should omit that target from the message window.
 const legacyCard=target&&q.get('panel')==='outcomes'&&!q.get('outcome')&&await c.one('SELECT 1 FROM nook_outcome_history WHERE conversation=? AND id=?',[id,target],id)
 const focus=legacyCard?null:target
 const explicit=!landing&&Boolean(thread||focus||Boolean(q.get('panel'))||before||threadBefore)
 const retained=landing&&!explicit?q.get('target'):null
 const options=before?{before}:explicit&&focus&&!thread?{around:focus}:retained?{around:retained}:landing&&q.get('mobile')==='1'?{firstUnread:true}:{}
 const [rootWindow,outcomes,members,roster,preferences]=await Promise.all([
  read(c,'historyWindow',id,{limit:50,...options}),read(c,'outcomes',id),
  read(c,'members',id),read(c,'roster',id),read(c,'preferences',id),
 ])
 const selectedThread=landing?null:thread
 const threadWindow=selectedThread?await read(c,'historyWindow',id,{limit:50,thread:selectedThread,before:threadBefore,around:threadBefore?null:focus}):null
 return {conversation:id,rootWindow,threadWindow,outcomes,members,roster,preferences,frontier:Math.min(rootWindow.frontier,threadWindow?.frontier??rootWindow.frontier),newMessageCount:0}
}
