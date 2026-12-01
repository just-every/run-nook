import {useEffect,useId,useState} from 'react'
import {GROUP_HANDLE_PATTERN} from '../family/team-chat/user-group-handles.mjs'
import type {TeamRequest} from './types'

type CreatedGroup={handle:string;members:string[]}
type Group=CreatedGroup&{memberNames:Record<string,string>}
type GroupPerson={id:string;name:string;email:string;status:string;productActive:number}
type DirectoryPage={items:GroupPerson[];cursor:string|null}
const route='/api/team/user-groups'

export function UserGroups({request}:{request:TeamRequest}){
 const [groups,setGroups]=useState<Group[]>([]),[handle,setHandle]=useState(''),[members,setMembers]=useState<GroupPerson[]>([])
 const [search,setSearch]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState('')
 const [cursors,setCursors]=useState(['']),[directory,setDirectory]=useState<DirectoryPage|null>(null),[directoryError,setDirectoryError]=useState('')
 const heading=useId(),help=useId()
 const after=cursors.at(-1)??''
 const matching=directory?.items.filter(person=>person.status==='active'&&person.productActive)??[]

 useEffect(()=>{
  const controller=new AbortController()
  void request<Group[]>(route,{signal:controller.signal}).then(setGroups).catch(e=>{if(!controller.signal.aborted)setError(e.message)})
  return ()=>controller.abort()
 },[request])
 useEffect(()=>{
  const controller=new AbortController()
  const query=new URLSearchParams({page:'1',limit:'50',after,q:search.trim()})
  setDirectory(null);setDirectoryError('')
  void request<DirectoryPage>('/api/team?'+query,{signal:controller.signal}).then(page=>{
   if(!controller.signal.aborted)setDirectory(page)
  }).catch(e=>{if(!controller.signal.aborted)setDirectoryError(e.message)})
  return ()=>controller.abort()
 },[after,request,search])

 async function create(event:React.FormEvent){
  event.preventDefault()
  setBusy(true);setError('');setNotice('')
  try{
   const created=await request<CreatedGroup>(route,{method:'POST',body:JSON.stringify({handle,members:members.map(person=>person.id)})})
   const group={...created,memberNames:Object.fromEntries(members.map(person=>[person.id,person.name]))}
   setGroups(current=>[...current.filter(item=>item.handle!==group.handle),group].sort((a,b)=>a.handle.localeCompare(b.handle)))
   setHandle('');setMembers([]);setSearch('');setCursors(['']);setNotice(`Created @${group.handle}.`)
  }catch(e){setError((e as Error).message)}
  finally{setBusy(false)}
 }

 return <section className="team-section" aria-labelledby={heading}>
  <h2 id={heading}>User groups</h2>
  <p className="team-lead">Mention a group in a channel to notify its members who can currently read that channel.</p>
  {groups.map(group=><details className="team-about" key={group.handle}>
   <summary>@{group.handle} ({group.members.length})</summary>
   {group.members.length>0&&<ul>{group.members.map(id=><li key={id}>{group.memberNames[id]??'Person unavailable'}</li>)}</ul>}
  </details>)}
  <form className="team-invite" onSubmit={create}>
   <label>Group handle<input value={handle} onChange={event=>setHandle(event.target.value.toLowerCase())} placeholder="design" pattern={GROUP_HANDLE_PATTERN} maxLength={32} aria-describedby={help} disabled={busy} required/></label>
   <p className="team-lead" id={help}>Use lowercase letters, numbers or hyphens, beginning with a letter and ending with a letter or number.</p>
   <fieldset disabled={busy}>
    <legend>Group members</legend>
    <label>Find group members<input type="search" value={search} maxLength={200} onChange={event=>{setDirectory(null);setSearch(event.target.value);setCursors([''])}}/></label>
    <p>{members.length} selected</p>
    <div className="team-checks">{matching.map(person=><label key={person.id} className="team-check">
     <input type="checkbox" checked={members.some(member=>member.id===person.id)} onChange={event=>setMembers(event.target.checked?[...members,person]:members.filter(member=>member.id!==person.id))}/>{person.name} ({person.email})
    </label>)}</div>
    {directoryError?<p className="warning" role="alert">{directoryError}</p>:!directory?<p className="team-lead">Finding teammates…</p>:!matching.length&&<p className="team-lead">No active people on this page.</p>}
    {(cursors.length>1||directory?.cursor)&&<div className="team-actions">
     <button type="button" className="soft-button" disabled={cursors.length===1} onClick={()=>setCursors(current=>current.slice(0,-1))}>Previous group members</button>
     <button type="button" className="soft-button" disabled={!directory?.cursor} onClick={()=>{if(directory?.cursor)setCursors([...cursors,directory.cursor])}}>Next group members</button>
    </div>}
   </fieldset>
   <button className="send" disabled={busy||!members.length||members.length>1000}>Create user group</button>
  </form>
  {notice&&<p role="status">{notice}</p>}
  {error&&<p className="warning" role="alert">{error}</p>}
 </section>
}
