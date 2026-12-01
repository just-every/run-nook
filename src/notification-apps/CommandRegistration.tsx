import {useState} from 'react'
import type {TeamRequest} from '../team/types'

export function CommandRegistration({app,request,onSaved}:{app:string;request:TeamRequest;onSaved:()=>Promise<void>}){
 const [name,setName]=useState(''),[endpoint,setEndpoint]=useState(''),[secret,setSecret]=useState('')
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState('')
 async function register(event:React.FormEvent){
  event.preventDefault()
  setBusy(true);setNotice('')
  try{
   const result=await request<{name:string}>(`/api/notification-apps/${app}/commands`,{method:'POST',body:JSON.stringify({name,endpoint,signingSecret:secret})})
   setSecret('');setName('');setEndpoint('')
   await onSaved();setNotice(`/${result.name} is available in this channel.`)
  }catch(error){setNotice((error as Error).message)}finally{setBusy(false)}
 }
 return <details><summary>Register a slash command</summary>
  <form className="integration-create" onSubmit={register}>
   <p>When a member runs this command, Nook sends their arguments, user ID and channel ID to this receiver. Only the caller sees its reply.</p>
   <label className="field">Command name<input required maxLength={33} value={name} placeholder="/oncall" onChange={event=>setName(event.target.value)}/></label>
   <label className="field">Receiver URL<input required type="url" maxLength={2048} value={endpoint} placeholder="https://app.example/commands" onChange={event=>setEndpoint(event.target.value)}/></label>
   <label className="field">Receiver signing secret<input required type="password" autoComplete="new-password" minLength={8} maxLength={256} value={secret} onChange={event=>setSecret(event.target.value)}/></label>
   <button className="soft-button" disabled={busy}>Register command</button>
  </form><p role="status">{notice}</p>
 </details>
}
