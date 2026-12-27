import {useEffect,useId,useState} from 'react'
import type {Outcome} from './types'
import {api} from './api'
import {deadlineLabel,outcomeStatus} from './outcomes'

type Version={version:number;body:string;status:string;deadline:string|null;actorName:string|null}
type History={items:Version[];cursor:number|null;hasMore:boolean}
export function OutcomeHistory({outcome,latest,onNewer}: {outcome:Outcome;latest:number;onNewer:(version:number)=>void}){
 const id=useId(),[open,setOpen]=useState(false),[before,setBefore]=useState(0)
 const [history,setHistory]=useState<History|null>(null),[error,setError]=useState(''),[attempt,setAttempt]=useState(0)
 useEffect(()=>{setBefore(0)},[outcome.version])
 useEffect(()=>{
  setHistory(null);setError('')
  if(!open)return
  let current=true
  void api<History>(`outcomes/${outcome.id}/versions?before=${before}`).then(value=>{
   if(!current)return
   // History can reach the server before the live update reaches this tab.
   const newest=value.items[0]?.version
   if(!before&&newest>outcome.version)onNewer(newest)
   setHistory(value)
  },e=>{if(current)setError(e instanceof Error?e.message:'History could not be loaded.')})
  return ()=>{current=false}
 },[open,before,outcome.id,outcome.version,onNewer,attempt])
 const currentVersion=Math.max(outcome.version,latest)
 return <div className="outcome-history">
  <button className="text-button" aria-expanded={open} aria-controls={open?id:undefined} onClick={()=>{setBefore(0);setOpen(value=>!value)}}>Version history · {currentVersion}</button>
  {open&&<div id={id}>
   {error?<p role="alert">{error} <button className="text-button" onClick={()=>setAttempt(n=>n+1)}>Try again</button></p>:!history?<p role="status">Loading versions…</p>:<>
    <ol className="outcome-versions">{history.items.map(version=><li key={version.version}>
     <p className="outcome-meta"><strong>Version {version.version}</strong> · {version.version===currentVersion?'Current':'Superseded'} · {version.actorName||'Erased member'}</p>
     <p>{version.body}</p>
     <p className="outcome-meta">{outcomeStatus(version)}{outcome.kind==='commitment'&&' · '+deadlineLabel(version.deadline)}</p>
    </li>)}</ol>
    {history.hasMore&&<button className="text-button" onClick={()=>setBefore(history.cursor!)}>Earlier versions</button>}
    {before>0&&<button className="text-button" onClick={()=>setBefore(0)}>Latest versions</button>}
   </>}
  </div>}
 </div>
}
