import {useEffect,useRef,useState} from 'react'
import type {FormEvent} from 'react'
import type {ChannelChoice,TeamRequest} from './types'

const labels={
 pending:'Awaiting review',
 sending:'Sending invitation',
 approved:'Approved',
 declined:'Declined',
 cancelled:'Invitation cancelled',
 'delivery-unconfirmed':'Delivery unconfirmed',
}
type Status=keyof typeof labels
type Row={id:string;email:string;name:string;status:Status;requester?:string}
type Page={items:Row[];cursor:string|null}
type Review={channels:(ChannelChoice&{archived?:boolean})[];onDecision:()=>Promise<void>}

export function InvitationRequests({request,review}:{request:TeamRequest;review?:Review}){
 const path=review?'/api/team/invitation-requests':'/api/people/invitation-requests'
 const [page,setPage]=useState<Page|null>(null),[busy,setBusy]=useState(false)
 const [notice,setNotice]=useState(''),[error,setError]=useState('')
 const [selected,setSelected]=useState<Row|null>(null),[scopes,setScopes]=useState<string[]>([])
 const [showForm,setShowForm]=useState(false)
 const reviewForm=useRef<HTMLFormElement>(null)
 const initialRead=useRef<AbortController|null>(null)
 const channels=review?.channels.filter(channel=>channel.kind!=='dm'&&!channel.archived)??[]

 useEffect(()=>{
  const controller=new AbortController()
  initialRead.current=controller
  request<Page>(path,{signal:controller.signal}).then(result=>{
   if(!controller.signal.aborted)setPage(result)
  }).catch(cause=>{
   if(!controller.signal.aborted)setError(cause.message)
  })
  return ()=>controller.abort()
 },[request,path])
 useEffect(()=>{if(selected)reviewForm.current?.focus()},[selected])

 async function load(before?:string){
  initialRead.current?.abort()
  const result=await request<Page>(before?path+'?before='+encodeURIComponent(before):path)
  setPage(prior=>before&&prior?{...result,items:[...prior.items,...result.items]}:result)
 }

 async function run(operation:()=>Promise<void>){
  setBusy(true)
  setError('')
  setNotice('')
  try{await operation()}catch(cause){setError((cause as Error).message)}finally{setBusy(false)}
 }

 function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault()
  const data=new FormData(event.currentTarget)
  void run(async()=>{
   await request(path,{method:'POST',body:JSON.stringify({email:data.get('email'),name:data.get('name')})})
   setShowForm(false)
   setNotice('Invitation request submitted.')
   await load()
  })
 }

 function decide(row:Row,action:'approve'|'decline'){
  void run(async()=>{
   const result=await request<{status:Status}>(path+'/'+row.id,{method:'PATCH',
    body:JSON.stringify(action==='approve'?{action,scopes}:{action})})
   setSelected(null)
   setNotice(result.status==='approved'?'Invitation approved and sent.':labels[result.status])
   await load()
   if(result.status==='approved')await review?.onDecision()
  })
 }

 return <section className="team-section invitation-requests" aria-label="Invitation requests">
  <h2>{review?'Invitation requests':'Your invitation requests'}</h2>
  <div className="team-actions">
   {!review&&<button className="soft-button" type="button" aria-expanded={showForm} onClick={()=>setShowForm(value=>!value)}>Request an invitation</button>}
   <button className="soft-button" type="button" disabled={busy} onClick={()=>void run(()=>load())}>Refresh requests</button>
  </div>
  {showForm&&<form className="team-invite" onSubmit={submit}>
   <label>Invitee name<input name="name" required maxLength={120}/></label>
   <label>Invitee email<input name="email" type="email" required maxLength={254}/></label>
   <div className="team-invite-actions"><button className="send" disabled={busy}>Submit request</button></div>
  </form>}
  {notice&&<p className="team-status" role="status">{notice}</p>}
  {error&&<p className="team-status" role="alert">{error}</p>}
  {page?.items.length===0&&<p className="team-lead">{review?'No requests awaiting review.':'You have no invitation requests.'}</p>}
  {!!page?.items.length&&<ul className="team-people">{page.items.map(row=><li key={row.id}>
   <div className="team-person">
    <strong>{row.name}</strong><span>{row.email}</span>
    {row.requester&&<span>Requested by {row.requester}</span>}
    <small>{labels[row.status]}</small>
   </div>
   {review&&row.status!=='sending'&&<div className="team-actions">
    <button className="soft-button" type="button" disabled={busy} onClick={()=>{setSelected(row);setScopes([])}}>Review request</button>
    <button className="soft-button" type="button" disabled={busy} onClick={()=>decide(row,'decline')}>Decline request</button>
   </div>}
  </li>)}</ul>}
  {page?.cursor&&<button className="soft-button" type="button" disabled={busy}
   onClick={()=>void run(()=>load(page.cursor!))}>Load more requests</button>}
  {selected&&<form ref={reviewForm} tabIndex={-1} className="team-invite" onSubmit={event=>{event.preventDefault();decide(selected,'approve')}}>
   <fieldset>
    <legend>Channels for {selected.name}</legend>
    <p className="team-lead">New members see the full history of these channels and join the workspace’s default channels.</p>
    {selected.status==='delivery-unconfirmed'&&<p className="team-lead">Check the Team people list for an existing invitation before trying again.</p>}
    <div className="team-checks">{channels.map(channel=><label key={channel.id} className="team-check">
     <input type="checkbox" checked={scopes.includes(channel.id)} disabled={busy||scopes.length>=50&&!scopes.includes(channel.id)}
      onChange={event=>setScopes(prior=>event.target.checked?[...prior,channel.id]:prior.filter(id=>id!==channel.id))}/>
     {channel.name}
    </label>)}</div>
    {!channels.length&&<p className="team-lead">Join or create a channel to approve this request.</p>}
   </fieldset>
   <div className="team-invite-actions">
    <button className="send" disabled={busy||!scopes.length}>Approve and send invitation</button>
    <button className="soft-button" type="button" disabled={busy} onClick={()=>setSelected(null)}>Close review</button>
   </div>
  </form>}
 </section>
}
