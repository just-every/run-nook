import {useEffect,useId,useState} from 'react'
import {GROUP_HANDLE_PATTERN} from '../family/team-chat/user-group-handles.mjs'
import type {TeamRequest} from './types'

type Group={handle:string;members:string[]}
type GroupPerson={id:string;name:string;email:string;status:string;productActive:number}
const route='/api/team/user-groups'

export function UserGroups({request,people}:{request:TeamRequest;people:GroupPerson[]}){
 const [groups,setGroups]=useState<Group[]>([]),[handle,setHandle]=useState(''),[members,setMembers]=useState<string[]>([])
 const [search,setSearch]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState('')
 const heading=useId(),help=useId()
 const names=new Map(people.map(person=>[person.id,person.name]))
 const matching=people.filter(person=>person.status==='active'&&person.productActive&&
  (person.name+' '+person.email).toLowerCase().includes(search.trim().toLowerCase()))

 useEffect(()=>{
  const controller=new AbortController()
  void request<Group[]>(route,{signal:controller.signal}).then(setGroups).catch(e=>{if(!controller.signal.aborted)setError(e.message)})
  return ()=>controller.abort()
 },[request])

 async function create(event:React.FormEvent){
  event.preventDefault()
  setBusy(true);setError('');setNotice('')
  try{
   const group=await request<Group>(route,{method:'POST',body:JSON.stringify({handle,members})})
   setGroups(current=>[...current.filter(item=>item.handle!==group.handle),group].sort((a,b)=>a.handle.localeCompare(b.handle)))
   setHandle('');setMembers([]);setSearch('');setNotice(`Created @${group.handle}.`)
  }catch(e){setError((e as Error).message)}
  finally{setBusy(false)}
 }

 return <section className="team-section" aria-labelledby={heading}>
  <h2 id={heading}>User groups</h2>
  <p className="team-lead">Mention a group in a channel to notify its members who can currently read that channel.</p>
  {groups.map(group=><details className="team-about" key={group.handle}>
   <summary>@{group.handle} ({group.members.length})</summary>
   {group.members.length>0&&<ul>{group.members.map(id=><li key={id}>{names.get(id)??'Person unavailable'}</li>)}</ul>}
  </details>)}
  <form className="team-invite" onSubmit={create}>
   <label>Group handle<input value={handle} onChange={event=>setHandle(event.target.value.toLowerCase())} placeholder="design" pattern={GROUP_HANDLE_PATTERN} maxLength={32} aria-describedby={help} disabled={busy} required/></label>
   <p className="team-lead" id={help}>Use lowercase letters, numbers or hyphens, beginning with a letter and ending with a letter or number.</p>
   <fieldset disabled={busy}>
    <legend>Group members</legend>
    <label>Find group members<input type="search" value={search} onChange={event=>setSearch(event.target.value)}/></label>
    <p>{members.length} selected</p>
    <div className="team-checks">{matching.slice(0,50).map(person=><label key={person.id} className="team-check">
     <input type="checkbox" checked={members.includes(person.id)} onChange={event=>setMembers(event.target.checked?[...members,person.id]:members.filter(id=>id!==person.id))}/>{person.name} ({person.email})
    </label>)}</div>
    {matching.length>50&&<p className="team-lead">Search by name or email to find more people.</p>}
    {!matching.length&&<p className="team-lead">No active people match this search.</p>}
   </fieldset>
   <button className="send" disabled={busy||!members.length||members.length>1000}>Create user group</button>
  </form>
  {notice&&<p role="status">{notice}</p>}
  {error&&<p className="warning" role="alert">{error}</p>}
 </section>
}
