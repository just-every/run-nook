import type {DraftScope,Intent} from '../drafts'

export const outboxChanged='nook:message-outbox'
const prefix=(user:string)=>`nook:message-outbox:${encodeURIComponent(location.origin)}:${encodeURIComponent(user)}:`
type Entry={conversation:string;message:Intent;queuedAt:number}
export type QueuedMessage=Entry&{key:string}

export function enqueueMessage(scope:DraftScope,message:Intent){
 const key=prefix(scope.user)+message.intent
 if(localStorage.getItem(key)===null){
  const entry:Entry={conversation:scope.conversation,message,queuedAt:Date.now()}
  localStorage.setItem(key,JSON.stringify(entry))
  window.dispatchEvent(new Event(outboxChanged))
 }
}

export function queuedMessages(user:string):QueuedMessage[]{
 const start=prefix(user),entries:QueuedMessage[]=[]
 for(const key of Object.keys(localStorage)){
  if(!key.startsWith(start))continue
  const raw=localStorage.getItem(key)
  if(raw===null)continue
  const entry=JSON.parse(raw) as Entry
  entries.push({...entry,key})
 }
 return entries.sort((a,b)=>a.queuedAt-b.queuedAt||a.key.localeCompare(b.key))
}

export function removeQueuedMessage(key:string){
 if(localStorage.getItem(key)===null)return false
 localStorage.removeItem(key)
 window.dispatchEvent(new Event(outboxChanged))
 return true
}

export function clearMessageOutbox(user:string){
 const start=prefix(user)
 for(const key of Object.keys(localStorage))if(key.startsWith(start))localStorage.removeItem(key)
 window.dispatchEvent(new Event(outboxChanged))
}
