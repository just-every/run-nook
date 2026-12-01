import {useEffect,useState} from 'react'
import type {TeamRequest} from './types'

type Link={id:string;expiresAt:number;useLimit:number;uses:number;status:string;path:string|null}
const route='/api/team/invitation-links'
const statuses:Record<string,string>={active:'Active',expired:'Expired',exhausted:'Use limit reached',revoked:'Revoked',unavailable:'Unavailable'}

export function InvitationLinks({request}:{request:TeamRequest}){
 const [links,setLinks]=useState<Link[]>([])
 const [ready,setReady]=useState(false)
 const [busy,setBusy]=useState(false)
 const [notice,setNotice]=useState('')
 const [problem,setProblem]=useState('')
 useEffect(()=>{
  const controller=new AbortController()
  request<Link[]>(route,{signal:controller.signal}).then(rows=>{setLinks(rows);setReady(true)}).catch(error=>{
   if(!controller.signal.aborted)setProblem(error.message)
  })
  return ()=>controller.abort()
 },[request])
 async function change(path:string,input:RequestInit,success:string){
  setBusy(true);setNotice('');setProblem('')
  try{await request(path,input);setLinks(await request<Link[]>(route));setNotice(success)}
  catch(error){setProblem((error as Error).message)}
  finally{setBusy(false)}
 }
 function create(event:React.FormEvent<HTMLFormElement>){
  event.preventDefault()
  const data=new FormData(event.currentTarget)
  void change(route,{method:'POST',body:JSON.stringify({days:Number(data.get('days')),useLimit:Number(data.get('useLimit'))})},'Invitation link created.')
 }
 async function copy(input:HTMLInputElement){
  input.select()
  try{await navigator.clipboard.writeText(input.value);setNotice('Invitation link copied.')}
  catch{setNotice('Select and copy the invitation URL to share it.')}
 }
 return <section className="team-section" aria-labelledby="invitation-links-heading">
  <h2 id="invitation-links-heading">Invitation links</h2>
  <p className="team-lead">Anyone with a link can confirm their email and join the default channels as a member. Each confirmed join counts as one use.</p>
  {ready&&<form className="team-invite" onSubmit={create}>
   <label>Expires in days<input name="days" type="number" min="1" max="30" defaultValue="7" required/></label>
   <label>Use limit<input name="useLimit" type="number" min="1" max="400" defaultValue="10" required/></label>
   <div className="team-invite-actions"><button className="send" disabled={busy}>Create invitation link</button></div>
  </form>}
  {notice&&<p className="team-status" role="status">{notice}</p>}
  {problem&&<p className="team-status" role="alert">{problem}</p>}
  {links.length>0&&<ul className="team-people team-invitation-links">{links.map(link=><li key={link.id}>
   <div className="team-person"><strong>{statuses[link.status]}</strong>
    <small>{link.uses} of {link.useLimit} uses · Expires {new Date(link.expiresAt).toLocaleString()}</small>
    {link.path&&<label className="field">Invitation URL<input value={window.location.origin+link.path} readOnly onFocus={event=>event.currentTarget.select()}/></label>}
   </div>
   {(link.path||link.status==='unavailable')&&<div className="team-actions">
    {link.path&&<button type="button" className="soft-button" onClick={event=>{const input=event.currentTarget.closest('li')?.querySelector('input');if(input)void copy(input)}}>Copy link</button>}
    <button type="button" className="soft-button" disabled={busy} onClick={()=>void change(`${route}/${link.id}/revoke`,{method:'POST',body:'{}'},'Invitation link revoked.')}>Revoke link</button>
   </div>}
  </li>)}</ul>}
 </section>
}
