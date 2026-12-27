import type {Outcome} from './types'
import {closedOutcome,deadlineLabel,orderedOutcomes,outcomeStatus} from './outcomes'
const shown=2
// Make room for the open work and the decision before closed items. Keep
// status and due date outside the excerpt that can truncate on a phone.
export function OutcomeLines({message,outcomes,onOpen}:{message:string;outcomes:Outcome[];onOpen:(o:Outcome)=>void}) {
 if(!outcomes.length)return null
 const ordered=orderedOutcomes(outcomes)
 return <div className="outcome-lines">
  {ordered.slice(0,shown).map(o=><button key={o.id} type="button" className="outcome-line" data-state={o.status} onClick={()=>onOpen(o)}>
   <span className="outcome-dot" aria-hidden="true"/>
   {o.erased?`Erased ${o.kind==='decision'?'decision':'request'}`:<span className="outcome-summary">
    {o.source!==message&&'From a reply · '}{o.kind==='decision'?(closedOutcome(o)?'Cancelled decision':'Decision'):'Request for '+o.assigneeName} · Version {o.version}
    <span className="outcome-text">{o.body}</span>
    {o.kind==='commitment'&&<span>{outcomeStatus(o)} · {deadlineLabel(o.deadline)}</span>}
   </span>}
  </button>)}
  {ordered.length>shown&&<button type="button" className="text-button" onClick={()=>onOpen(ordered[shown])}>+{ordered.length-shown} more</button>}
 </div>
}
