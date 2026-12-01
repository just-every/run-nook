import {useEffect,useState} from 'react'
import {useTeamBindings} from '../team/TeamBindings'

type Choice={id:string;title:string}
type Page={items:Choice[];cursor:string|null}

export function DecisionEvidenceField({conversation,initial}:{conversation:string;initial?:Choice}){
 const {request}=useTeamBindings()
 const [page,setPage]=useState<Page>({items:[],cursor:null})
 const [query,setQuery]=useState<{after:string|null}>({after:null})
 const [loading,setLoading]=useState(true),[error,setError]=useState('')
 useEffect(()=>{
  const abort=new AbortController(),params=new URLSearchParams({scope:'decision-evidence'})
  if(query.after)params.set('after',query.after)
  setLoading(true)
  setError('')
  void request<Page>(`/api/conversations/${encodeURIComponent(conversation)}/notes?${params}`,{signal:abort.signal})
   .then(next=>{if(!abort.signal.aborted)setPage(old=>({...next,items:query.after?[...old.items,...next.items]:next.items}))})
   .catch(error=>{if(!abort.signal.aborted)setError(error instanceof Error?error.message:'Could not load evidence notes.')})
   .finally(()=>{if(!abort.signal.aborted)setLoading(false)})
  return ()=>abort.abort()
 },[conversation,query,request])
 return <div className="field">
  <label>Evidence note (optional)
   <select name="evidenceNote" defaultValue={initial?.id??''}>
    <option value="">No linked note</option>
    {initial&&<option value={initial.id}>{page.items.find(note=>note.id===initial.id)?.title??initial.title}</option>}
    {page.items.filter(note=>note.id!==initial?.id).map(note=><option key={note.id} value={note.id}>{note.title}</option>)}
   </select>
  </label>
  <p className="dialog-note">Edits to this note will appear in your Attention.</p>
  {loading&&<p className="dialog-note" role="status">Loading notes…</p>}
  {error&&<p role="alert" className="warning">{error} <button type="button" className="text-button" onClick={()=>setQuery({...query})}>Retry</button></p>}
  {!loading&&!error&&page.cursor&&<button type="button" className="text-button" onClick={()=>setQuery({after:page.cursor})}>Load more notes</button>}
 </div>
}
