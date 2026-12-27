import {useId,useRef,useState} from 'react'
import {isCalendarDay} from '../family/team-chat/domain'
import type {Outcome} from './types'
import {closedOutcome,deadlineLabel,outcomeStatus} from './outcomes'

type Props={
 original:Outcome
 current?:Outcome
 busy:boolean
 error:string
 onReview:()=>void
 onSave:(input:{version:number;body:string;deadline?:string|null})=>void
}

export function OutcomeRevision({original,current,busy,error,onReview,onSave}:Props){
 const id=useId(),field=useRef<HTMLTextAreaElement>(null)
 const [base,setBase]=useState(original),[body,setBody]=useState(original.body),[deadline,setDeadline]=useState(original.deadline)
 const request=base.kind==='commitment',newer=current&&current.version>base.version?current:null
 const invalid=request&&deadline!==null&&!isCalendarDay(deadline)
 const changed=body.trim()!==base.body||deadline!==base.deadline
 const matches=newer&&body.trim()===newer.body&&(!request||deadline===newer.deadline)
 const canSave=!busy&&!newer&&!invalid&&changed&&!!body.trim()
 // Carry forward only fields the writer touched. A text edit must not
 // revert a newer date. Saving still requires an explicit second action.
 const review=(latest:Outcome)=>{
  if(body.trim()===base.body)setBody(latest.body)
  if(deadline===base.deadline)setDeadline(latest.deadline)
  setBase(latest)
  onReview()
  field.current?.focus()
 }
 return <form onSubmit={event=>{
  event.preventDefault()
  if(canSave)onSave({version:base.version,body,...(request?{deadline}:{})})
 }}>
  <div className="field">
   <label htmlFor={id}>{request?'Updated request':'Updated decision'}</label>
   <textarea ref={field} id={id} name="body" required maxLength={8000} value={body} onChange={event=>setBody(event.target.value)} autoFocus/>
  </div>
  {request&&<label className="field">Do by<input name="deadline" type="date" value={invalid?'':deadline??''} onChange={event=>setDeadline(event.target.value||null)}/></label>}
  {invalid&&<p role="alert">The saved date {deadline} is invalid. Choose another day or <button type="button" className="text-button" onClick={()=>setDeadline(null)}>Clear due date</button>.</p>}
  {newer?<div role="alert" className="source-warning">
   <strong>Version {newer.version} is current. {matches?'It already matches your edits.':changed?'Your draft differs from it.':'Review the changes below.'}</strong>
   <p className="message-body">{newer.body}</p>
   <p>{outcomeStatus(newer)}{request&&' · '+deadlineLabel(newer.deadline)}</p>
   {closedOutcome(newer)||newer.erased?<p>This item can no longer be revised.</p>:matches?<p>You can close this dialog. No further save is needed.</p>:<>
    <p>Keep the fields you edited and use the latest values for the rest. Review before saving.</p>
    <button type="button" className="soft-button" disabled={busy} onClick={()=>review(newer)}>Review edits on version {newer.version}</button>
   </>}
  </div>:<>
   <p className="dialog-note">Editing version {base.version}. {request?'Changing the request or due date asks '+base.assigneeName+' to agree again.':'Earlier versions stay in the history.'}</p>
   {error&&<p role="alert" className="warning">{error}</p>}
  </>}
  <button className="send" disabled={!canSave}>Save changes</button>
 </form>
}
