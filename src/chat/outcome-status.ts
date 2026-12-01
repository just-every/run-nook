const labels:Record<string,string>={proposed:'Awaiting agreement',accepted:'Accepted','reported-complete':'Reported done',recorded:'Decision recorded',cancelled:'Cancelled'}
export function outcomeStatus(outcome:{status:string;blocked:number}){
 return outcome.blocked?'Accepted · Blocked':labels[outcome.status]||outcome.status
}
