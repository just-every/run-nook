import {useState} from 'react'
import {api} from '../chat/api'

type Preview={version:string;members:{id:string;name:string}[]}

export function ChannelPrivate({id,refresh}:{id:string;refresh:()=>Promise<void>}){
 const [preview,setPreview]=useState<Preview|null>(null)
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')

 async function review(){
  setBusy(true);setError('')
  try{setPreview(await api<Preview>(`channels/${id}/private-preview`))}
  catch(e){setError((e as Error).message)}
  finally{setBusy(false)}
 }
 async function convert(){
  if(!preview||busy)return
  setBusy(true);setError('')
  try{
   await api(`channels/${id}/make-private`,{preview:preview.version,confirmed:true})
   await refresh()
  }catch(e){setError((e as Error).message);setPreview(null)}
  finally{setBusy(false)}
 }
 return <section className="channel-confirm" aria-label="Make channel private">
  <h3>Make channel private</h3>
  {error&&<p className="warning" role="alert">{error}</p>}
  {preview?<>
   <p>Current members will keep the full history, including messages and files. Other teammates will no longer find this channel in Browse public channels or be able to join on their own.</p>
   <p className="dialog-note">People may have kept copies of content they already read.</p>
   <ul className="channel-private-members" aria-label="People who keep access" tabIndex={0}>
    {preview.members.map(person=><li key={person.id}>{person.name}</li>)}
   </ul>
   <button className="danger-button" disabled={busy} onClick={()=>void convert()}>Confirm make private</button>
   <button className="soft-button" disabled={busy} onClick={()=>setPreview(null)}>Cancel</button>
  </>:<button className="soft-button" disabled={busy} onClick={()=>void review()}>Preview who keeps access</button>}
 </section>
}
