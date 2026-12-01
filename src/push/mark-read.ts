import {fail} from '../family/team-chat/domain'
import {readConversation} from '../platform/storage/commands'
import type {Context} from '../platform/storage/context'
import {readThread} from '../platform/storage/threads'
import {authorizedPushSnapshot} from './snapshot'

export async function markNotificationRead(c:Context,input:Record<string,unknown>){
 const {delivery,message}=input
 if(typeof delivery!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(delivery)||typeof message!=='string'||!/^[a-zA-Z0-9-]{1,160}$/.test(message))return fail(400,'Invalid push notification')
 // A notice opens the lead message of its delivery burst. Also accept a click
 // while the provider acknowledgment is in flight or its outcome is uncertain.
 const lead=await c.one<{conversation:string;message:string|null}>(`SELECT conversation,message FROM nook_notify_queue
  WHERE channel='push' AND user=? AND email=? AND (state IN ('sent','sending') OR (state='failed' AND error='uncertain'))
  ORDER BY created,id LIMIT 1`,[c.uid,delivery])
 if(!lead||lead.message!==message)return fail(404,'Push notification unavailable')
 const target=await c.one<{parent:string|null;sequence:number}>('SELECT parent,sequence FROM nook_messages WHERE id=? AND conversation=? AND deleted=0',[message,lead.conversation],lead.conversation)
 if(!target)return fail(404,'Push notification unavailable')
 // Both read commands enforce current membership and session in the write.
 if(target.parent)await readThread(c,target.parent,{seq:target.sequence,conversation:lead.conversation})
 else await readConversation(c,lead.conversation,target.sequence)
 return authorizedPushSnapshot(c,lead.conversation)
}
