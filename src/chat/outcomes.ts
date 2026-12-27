import type {Outcome} from './types'
export {dueDate as deadlineLabel} from './day'

export const openRequest=(o:Outcome)=>o.kind==='commitment'&&(o.status==='proposed'||o.status==='accepted')
export const waitingFor=(o:Outcome,user:string)=>openRequest(o)&&o.assignee===user
export const closedOutcome=(o:Outcome)=>o.status==='cancelled'||o.status==='reported-complete'
const priority=(o:Outcome)=>openRequest(o)?0:closedOutcome(o)?2:1
export const orderedOutcomes=(items:Outcome[])=>[...items].sort((a,b)=>priority(a)-priority(b))

// At the root show work from the replies too. In a thread each item
// belongs only to its exact source.
export const linkedOutcomes=(items:Outcome[],message:string,inThread=false)=>
 items.filter(o=>o.source===message||!inThread&&o.sourceParent===message)

export function outcomeStatus({status,version}:Pick<Outcome,'status'|'version'>){
 switch(status){
  case 'proposed':return version===1?'Awaiting agreement':'Awaiting new agreement'
  case 'accepted':return 'Accepted'
  case 'reported-complete':return 'Reported done'
  case 'recorded':return 'Decision recorded'
  case 'cancelled':return 'Cancelled'
  default:return status
 }
}
