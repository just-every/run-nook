import {useEffect,useEffectEvent,useState} from 'react'
import {api,ApiError} from '../api'
import {acknowledgePart} from '../drafts'
import {outboxChanged,queuedMessages,removeQueuedMessage} from './message-outbox'

type Destination={conversation:string;parent:string|null}
export function useMessageOutbox(user:string,refresh:()=>Promise<void>,onError:(error:ApiError)=>void){
 const [offline,setOffline]=useState(false),[queued,setQueued]=useState<Destination[]>([]),[failure,setFailure]=useState('')
 const onSent=useEffectEvent(refresh),onSessionLost=useEffectEvent(onError)
 useEffect(()=>{
  const lifetime=new AbortController()
  let running=false,retry:ReturnType<typeof setTimeout>|undefined,delay=1000
  setFailure('')
  const readQueue=()=>{
   try{
    const entries=queuedMessages(user)
    setQueued(entries.map(({conversation,message})=>({conversation,parent:message.parent})))
    return entries
   }catch{
    setQueued([])
    setFailure('Queued messages could not be read in this browser.')
    return []
   }
  }
  async function drain(){
   if(running||lifetime.signal.aborted||!navigator.onLine)return
   running=true
   let sent=false
   try{
    while(!lifetime.signal.aborted&&navigator.onLine){
     const entry=readQueue()[0]
     if(!entry)break
     let refusal:ApiError|undefined
     try{
      const signal=AbortSignal.any([lifetime.signal,AbortSignal.timeout(15000)])
      const receipt=await api<{id:string}>(`conversations/${encodeURIComponent(entry.conversation)}/messages`,{...entry.message,expectedAuthor:user},'POST',signal)
      if(typeof receipt?.id!=='string'||!receipt.id)throw Error('The message receipt was incomplete')
     }catch(error){
      if(lifetime.signal.aborted)break
      if(error instanceof ApiError&&error.status===401){onSessionLost(error);break}
      if(error instanceof ApiError&&error.status>=400&&error.status<500&&![408,425,429].includes(error.status)){
       refusal=error
      }else{
       // The server may have committed the message before the response was lost.
       // Keep the same intent on disk and try again after a bounded delay.
       if(navigator.onLine){retry=setTimeout(wake,delay);delay=Math.min(30000,delay*2)}
       break
      }
     }
     if(lifetime.signal.aborted)break
     // A tab can close between writing the outbox and removing the pending draft.
     // Reconcile that copy only if it still carries this exact intent.
     acknowledgePart({user,conversation:entry.conversation,parent:entry.message.parent},entry.message.intent)
     removeQueuedMessage(entry.key)
     if(refusal)setFailure(`A queued message could not be sent. ${refusal.message}`)
     else sent=true
     delay=1000
    }
   }catch{
    setFailure('The browser could not update queued messages. Reconnect to retry the saved sends.')
   }finally{
    running=false
    if(sent&&!lifetime.signal.aborted)void onSent()
   }
  }
  function wake(){
   clearTimeout(retry);retry=undefined
   setOffline(!navigator.onLine)
   readQueue()
   void drain()
  }
  const changed=()=>{readQueue();if(!retry)void drain()}
  const storage=(event:StorageEvent)=>{if(event.key===null||event.key.startsWith('nook:message-outbox:'))changed()}
  window.addEventListener('online',wake)
  window.addEventListener('offline',wake)
  window.addEventListener(outboxChanged,changed)
  window.addEventListener('storage',storage)
  wake()
  return ()=>{
   lifetime.abort();clearTimeout(retry)
   window.removeEventListener('online',wake)
   window.removeEventListener('offline',wake)
   window.removeEventListener(outboxChanged,changed)
   window.removeEventListener('storage',storage)
  }
 },[user])
 return {offline,queued,failure,dismissFailure:()=>setFailure('')}
}
