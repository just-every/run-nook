import {useState} from 'react'
import type {usePush} from '../push/client'
import './email-offer.css'

export function PushOffer({push,onSaved}:{push:ReturnType<typeof usePush>;onSaved:()=>void}){
 const {busy,enabled,enable,permission,error,request,privateSignal}=push
 const [skipping,setSkipping]=useState(false),[skipped,setSkipped]=useState(false),[skipError,setSkipError]=useState('')
 if(enabled||skipped||permission==='unsupported')return null

 async function skip(){
  setSkipping(true)
  setSkipError('')
  try{
   await request('/api/notify',{method:'PATCH',body:JSON.stringify({dismissPushOffer:true}),signal:privateSignal})
   if(!privateSignal.aborted){setSkipped(true);onSaved()}
  }catch{
   if(!privateSignal.aborted)setSkipError('Could not save your choice. Try again.')
  }finally{
   if(!privateSignal.aborted)setSkipping(false)
  }
 }

 return <section className="email-offer" aria-label="Push notification offer">
  <p>{permission==='denied'?'Notifications are blocked in browser settings.':'Get alerts on this device using your workspace’s notification defaults.'}</p>
  {permission!=='denied'&&<button className="soft-button" disabled={busy||skipping} onClick={()=>void enable()}>Enable push on this device</button>}
  <button className="text-button" disabled={busy||skipping} onClick={()=>void skip()}>Skip for now</button>
  {(skipError||error)&&<p role="alert">{skipError||error}</p>}
 </section>
}
