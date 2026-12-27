import {useCallback,useEffect,useRef,useState} from 'react'
import type {ReactNode} from 'react'
import type {Outcome,Person} from './types'
import {OutcomeHistory} from './OutcomeHistory'
import {closedOutcome,deadlineLabel,outcomeStatus} from './outcomes'
import {IconMore} from './icons'
import {useDismiss} from './useDismiss'
// The same card appears in the conversation, in a thread and in Attention.
// Attention supplies the extra triage actions as children.
export function OutcomeCard({outcome:o,user,onAction,onDiscuss,onRevise,refresh,compact=false,children}:{outcome:Outcome;user:Person;onAction:(o:Outcome,action:string)=>Promise<unknown>;onDiscuss:(o:Outcome)=>void;onRevise:(o:Outcome)=>void;refresh:(retry?:boolean)=>Promise<void>;compact?:boolean;children?:ReactNode}) {
 const [busy,setBusy]=useState(false),[confirming,setConfirming]=useState(false)
 const [latest,setLatest]=useState(o.version),outdated=latest>o.version
 const observe=useCallback((version:number)=>setLatest(previous=>Math.max(previous,version)),[])
 useEffect(()=>{if(outdated)void refresh()},[outdated,latest,refresh])
 const menu=useRef<HTMLDetailsElement>(null)
 // A saved revision or a cancellation closes the menu once the outcome moves on.
 useDismiss(menu,o.version+':'+o.status)
 // Cancelling closes a decision or request for everyone, so it asks first. The question goes once the item moves on.
 useEffect(()=>{setConfirming(false)},[o.version,o.status])
 const run=async(action:string)=>{setBusy(true);try{await onAction(o,action)}catch{}finally{setBusy(false)}}
 const noun=o.kind==='commitment'?'request':'decision',mine=o.author===user.id&&!closedOutcome(o)
 const className='outcome-card reveal-host'+(compact?' compact':'')
 if(o.erased)return <article id={'outcome-'+o.id} data-outcome={o.id} tabIndex={-1} className={className}><span className={'status status-'+o.status}>{outcomeStatus(o)}</span><h3>Erased {o.kind}</h3><p>Content and attribution erased. {o.version} historical {o.version===1?'version':'versions'}; state preserved.</p></article>
 return <article aria-label={(o.kind==='decision'?'Decision':'Request')+' by '+o.authorName} id={'outcome-'+o.id} data-outcome={o.id} tabIndex={-1} className={className}>
  {outdated&&<div role="status">This {noun} changed. <button className="text-button" onClick={()=>void refresh(true)}>Refresh {noun}</button></div>}
  <div hidden={outdated}>
   <span className={'status status-'+o.status}>{outcomeStatus(o)}</span><span className="outcome-meta"> · Version {o.version}</span>
   <h3>{o.body}</h3>
   {o.kind==='commitment'?<>
    <p className="outcome-meta">For <strong>{o.assigneeName}</strong> · {deadlineLabel(o.deadline)}</p>
    <p className="outcome-meta">Requested by {o.authorName}</p>
    {o.status==='reported-complete'&&<p className="outcome-meta">Nook records the report without verifying the work.</p>}
   </>:<p className="outcome-meta">Recorded by {o.authorName}</p>}
   {(o.sourceState==='changed'||o.sourceState==='deleted')&&<p className="source-warning">The original message was {o.sourceState}. Review this {o.kind==='decision'?'decision':'request'}.</p>}
   {o.sourceState==='none'&&<p className="outcome-meta">No linked message.</p>}
   <div className="card-actions">
    {o.assignee===user.id&&o.status==='proposed'&&<button className="send" disabled={busy} onClick={()=>void run('accept')}>{busy?'Saving…':'Accept'}</button>}
    {o.assignee===user.id&&o.status==='accepted'&&<button className="send" disabled={busy} onClick={()=>void run('complete')}>{busy?'Saving…':'Report done'}</button>}
    {(o.source||children)&&<button className="soft-button" onClick={()=>onDiscuss(o)}>{o.source?'Discuss':'View in conversation'}</button>}
    {children}
    {mine&&<details ref={menu} className="card-more menu"><summary className="icon-button" data-tooltip="More actions" aria-label="More actions"><IconMore/><span className="sr-only">More</span></summary><div className="popover end"><button onClick={()=>onRevise(o)}>Revise</button><button disabled={busy} onClick={()=>{if(menu.current)menu.current.open=false;setConfirming(true)}}>Cancel {noun}</button></div></details>}
   </div>
   {confirming&&mine&&<div className="outcome-confirm" role="group" aria-label={'Cancel '+noun} onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();setConfirming(false)}}}><p>Cancel this {noun}? It closes for everyone and stays in the history as cancelled.</p><button className="danger-button" disabled={busy} onClick={()=>void run('cancel')}>{busy?'Cancelling…':'Confirm cancel'}</button><button className="soft-button" disabled={busy} autoFocus onClick={()=>setConfirming(false)}>Keep {noun}</button></div>}
  </div>
  <OutcomeHistory outcome={o} latest={latest} onNewer={observe}/>
 </article>
}
