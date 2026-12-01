import {useEffect,useState} from 'react'
import type {TeamRequest} from './types'

type Policy={enabled:boolean;version:number}
const path='/api/team/member-authenticator'

export function MemberAuthenticatorSettings({request}:{request:TeamRequest}) {
 const [policy,setPolicy]=useState<Policy|null>(null)
 const [enabled,setEnabled]=useState(false)
 const [busy,setBusy]=useState(false)
 const [notice,setNotice]=useState('')
 useEffect(()=>{
  let live=true
  void request(path).then((value:Policy)=>{
   if(live){setPolicy(value);setEnabled(value.enabled)}
  }).catch(error=>{if(live)setNotice(error.message)})
  return ()=>{live=false}
 },[request])

 async function save() {
  if(!policy||busy)return
  setBusy(true)
  setNotice('')
  try {
   const value:Policy=await request(path,{method:'PATCH',body:JSON.stringify({enabled,version:policy.version})})
   setPolicy(value)
   setEnabled(value.enabled)
   setNotice(value.enabled?'Authenticator codes are required for members.':'The authenticator requirement is off.')
  } catch(error) {
   setNotice(error instanceof Error?error.message:'The setting could not be saved.')
  } finally {
   setBusy(false)
  }
 }

 return <section className="team-section" aria-label="Member sign-in">
  <h2>Member sign-in</h2>
  <p>Members who sign in by email will need an authenticator app. Members who are already signed in will be asked to verify when they next use Nook.</p>
  {policy&&<form onSubmit={event=>{event.preventDefault();void save()}}>
   <label className="check"><input type="checkbox" checked={enabled} disabled={busy} onChange={event=>setEnabled(event.target.checked)}/>Require authenticator codes for members</label>
   <button className="soft-button" disabled={busy||enabled===policy.enabled}>Save sign-in settings</button>
  </form>}
  <p role="status">{notice}</p>
 </section>
}
