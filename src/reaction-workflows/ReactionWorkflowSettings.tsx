import {useEffect,useState} from 'react'
import {api} from '../chat/api'
import type {Person} from '../chat/types'
import {reactionEmojis,type ReactionRequest} from '../family/team-chat/reaction-workflows'
import type {previewReactionWorkflow,reactionWorkflow} from './service'

type View=Awaited<ReturnType<typeof reactionWorkflow>>
type Preview=Awaited<ReturnType<typeof previewReactionWorkflow>>
const labels={pending:'Queued',requested:'Request created',stopped:'Stopped',failed:'Failed'}
const emojiNames=['Thumbs up','Heart','Celebrate','Eyes','Check mark','Raised hands']
const initial:ReactionRequest={emoji:'✅',assignee:'',body:''}

export function ReactionWorkflowSettings({id,members,archived}:{id:string;members:Person[];archived:boolean}){
 const path=`channels/${id}/reaction-workflow`
 const [view,setView]=useState<View|null>(null)
 const [draft,setDraft]=useState(initial),[preview,setPreview]=useState<Preview|null>(null)
 const [busy,setBusy]=useState(false),[error,setError]=useState('')
 const workflow=view?.workflow
 const people=members.filter(p=>p.active!==0)
 useEffect(()=>{
  let active=true
  void api<View>(path).then(next=>{
   if(!active)return
   setView(next)
   if(next.workflow)setDraft({emoji:next.workflow.emoji,assignee:next.workflow.assignee??'',body:next.workflow.body})
  }).catch(e=>{if(active)setError(e.message)})
  return ()=>{active=false}
 },[path])
 function edit(change:Partial<ReactionRequest>){setDraft({...draft,...change});setPreview(null)}
 async function run(action:()=>Promise<void>){
  setBusy(true);setError('')
  try{await action()}catch(e){setError(e instanceof Error?e.message:'Could not update this workflow')}
  finally{setBusy(false)}
 }
 async function change(action:'publish'|'pause'){
  const input=action==='publish'?draft:{}
  const next=await api<View>(path,{...input,action,version:workflow?.version??0},'PATCH')
  setView(next);setPreview(null)
 }
 return <details>
  <summary>Reaction workflow</summary>
  {error&&<p className="warning" role="alert">{error}</p>}
  {view&&<>
   <p className="dialog-note" role="status">{workflow?.state==='published'
    ? `Published · ${workflow.emoji} requests work from ${people.find(p=>p.id===workflow.assignee)?.name??'a former member'}`
    : workflow?'Paused':'No workflow published'}</p>
   {workflow?.state==='published'&&<button type="button" className="soft-button" disabled={busy} onClick={()=>void run(()=>change('pause'))}>Pause workflow</button>}
   {archived?<p className="dialog-note">Restore the channel before publishing a workflow.</p>:<form onSubmit={e=>{
    e.preventDefault()
    void run(async()=>setPreview(await api<Preview>(path+'/preview',draft)))
   }}>
    <label className="field">Trigger reaction<select value={draft.emoji} disabled={busy} onChange={e=>edit({emoji:e.target.value as ReactionRequest['emoji']})}>
     {reactionEmojis.map((emoji,i)=><option key={emoji} value={emoji}>{emoji} {emojiNames[i]}</option>)}
    </select></label>
    <label className="field">Request assignee<select required value={draft.assignee} disabled={busy} onChange={e=>edit({assignee:e.target.value})}>
     <option value="">Choose a channel member</option>
     {people.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
    </select></label>
    <label className="field">Request text<textarea required maxLength={8000} rows={3} value={draft.body} disabled={busy} onChange={e=>edit({body:e.target.value})}/></label>
    <button className="soft-button" disabled={busy||!draft.assignee||!draft.body.trim()}>Preview workflow</button>
    {preview&&<div className="channel-confirm" role="region" aria-label="Workflow preview">
     <p>When someone adds {preview.emoji} to a message in #{preview.channel}, Nook proposes one request per message to {preview.assignee.name}. Channel members can see the request and only {preview.assignee.name} can accept it. You are listed as the requester.</p>
     <p className="channel-topic">{preview.body}</p>
     <button type="button" className="soft-button" disabled={busy} onClick={()=>void run(()=>change('publish'))}>Publish workflow</button>
    </div>}
   </form>}
   <details>
    <summary>Recent runs</summary>
    {view.runs.length?<ul>{view.runs.map(row=><li key={row.source}>
     {new Date(row.due).toLocaleString()} · {labels[row.state]}{row.reason&&` · ${row.reason}`}
    </li>)}</ul>:<p className="dialog-note">No runs yet.</p>}
    <button type="button" className="text-button" disabled={busy} onClick={()=>void run(async()=>{setView(await api<View>(path));setPreview(null)})}>Refresh workflow</button>
   </details>
  </>}
 </details>
}
