import {useEffect,useId,useState} from 'react'
import {formatTime} from '../chat/format-time'
import type {BrowserSession} from '../platform/operator-auth.server'
import type {TeamRequest} from './types'

function browserName(session:BrowserSession){
 return session.browser&&session.os&&session.os!=='Unknown OS'?`${session.browser} on ${session.os}`:session.browser??'Browser details unavailable'
}

export function ActiveSessions({request,signal}:{request:TeamRequest;signal:AbortSignal}){
 const title=useId()
 const [sessions,setSessions]=useState<BrowserSession[]|null>(null)
 const [retry,setRetry]=useState(0),[loadFailed,setLoadFailed]=useState(false)
 const [busy,setBusy]=useState(false),[confirmAll,setConfirmAll]=useState(false),[status,setStatus]=useState('')
 useEffect(()=>{
  const controller=new AbortController()
  void request<{sessions:BrowserSession[]}>('/api/sessions',{signal:AbortSignal.any([signal,controller.signal])}).then(result=>{
   if(!signal.aborted&&!controller.signal.aborted)setSessions(result.sessions)
  }).catch(()=>{if(!signal.aborted&&!controller.signal.aborted)setLoadFailed(true)})
  return ()=>controller.abort()
 },[request,retry,signal])

 async function signOut(session?:BrowserSession){
  if(busy||signal.aborted)return
  setBusy(true);setStatus('')
  try{
   const result=await request<{sessions:BrowserSession[]}>('/api/sessions',{method:'DELETE',body:JSON.stringify(session?{id:session.id}:{others:true}),signal})
   if(signal.aborted)return
   setSessions(result.sessions);setConfirmAll(false);setStatus(session?'Browser signed out.':'All other browsers signed out.')
  }catch{/* The workspace request reports failures and handles expired access. */}
  finally{if(!signal.aborted)setBusy(false)}
 }

 return <section className="team-notifications email-notifications active-sessions" aria-labelledby={title}>
  <h2 id={title}>Active sessions</h2>
  {sessions?<>
   <ul>{sessions.map(session=><li key={session.id}>
    <div className="profile-row">
     <div><strong>{browserName(session)}{session.current&&' · This browser'}</strong>
      <p>{session.method} · {session.location??'Location unavailable'}</p>
      <p>{session.lastSeen?'Last active':'Signed in'} <time dateTime={new Date(session.lastSeen??session.createdAt).toISOString()}>{formatTime(session.lastSeen??session.createdAt)}</time></p>
     </div>
     {!session.current&&<button className="soft-button" aria-label={`Sign out ${browserName(session)}`} disabled={busy||confirmAll} onClick={()=>void signOut(session)}>Sign out</button>}
    </div>
   </li>)}</ul>
   {sessions.some(session=>!session.current)&&(confirmAll?<div>
    <p>All other browsers will need to sign in again.</p>
    <button className="soft-button" disabled={busy} onClick={()=>void signOut()}>Confirm sign out</button>{' '}
    <button className="soft-button" autoFocus disabled={busy} onClick={()=>setConfirmAll(false)}>Cancel</button>
   </div>:<div><button className="soft-button" disabled={busy} onClick={()=>setConfirmAll(true)}>Sign out all other browsers</button></div>)}
  </>:loadFailed?<div><p>Sessions could not be loaded.</p><button className="soft-button" onClick={()=>{setLoadFailed(false);setRetry(previous=>previous+1)}}>Try again</button></div>:<p>Loading sessions…</p>}
  <p className="email-notice" role="status">{status}</p>
 </section>
}
