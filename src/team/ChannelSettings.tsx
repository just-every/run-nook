import {ChannelCategorySelect} from './ChannelCategorySelect'
import {workspaceCategory} from '../brand/workspace-profile.mjs'
import workspaceCopy from '../brand/workspace-copy.json'
import {CHANNEL_DESCRIPTION_LIMIT} from '../family/team-chat/channel-description'
import {ChannelPublic} from './ChannelPublic'
import {ChannelPrivate} from './ChannelPrivate'
import {ChannelRetention} from './ChannelRetention'
import {WorkspacePolicy} from './WorkspacePolicy'
import {BroadcastPolicySettings} from '../broadcast/PolicySettings'
import {useEffect,useId,useState} from 'react'
import {PostingSettings} from './PostingSettings'
import {ReactionWorkflowSettings} from '../reaction-workflows/ReactionWorkflowSettings'
import {api} from '../chat/api'
import type {Conversation,Person} from '../chat/types'
import './channel-settings.css'

type Details={id:string;name:string;kind:string;version:number;manager:string|null;topic:string;description:string;category:string|null;archived:boolean;defaultChannel:boolean;canManage:boolean;canArchive:boolean;canLeave:boolean;leaveReason:string|null;archiveReason?:string|null;transferCandidates?:Person[]}
type Props={conversation:Conversation;members:Person[];user:Person;refresh:()=>Promise<void>;onLeft:()=>void}

export function ChannelSettings({conversation,members,user,refresh,onLeft}:Props){
 const transferId=useId(),membershipKey=members.map(person=>person.id).sort().join(',')
 const [details,setDetails]=useState<Details|null>(null),[name,setName]=useState(''),[topic,setTopic]=useState(''),[description,setDescription]=useState(''),[category,setCategory]=useState(''),[manager,setManager]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[confirm,setConfirm]=useState<'leave'|'archive'|null>(null)
 const load=async()=>{const next=await api<Details>(`channels/${conversation.id}/details`);setDetails(next);setName(next.name);setTopic(next.topic);setDescription(next.description);setCategory(next.category??'')}
 useEffect(()=>{let active=true;void api<Details>(`channels/${conversation.id}/details`).then(next=>{if(active){setDetails(next);setName(next.name);setTopic(next.topic);setDescription(next.description);setCategory(next.category??'')}}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[conversation.id,conversation.version,membershipKey])
 const change=async(path:string,input:unknown,method='POST')=>{if(!details||busy)return;setBusy(true);setError('');try{await api(`channels/${conversation.id}`+path,input,method);await load();setConfirm(null);await refresh()}catch(e){setError(e instanceof Error?e.message:'Please try again.')}finally{setBusy(false)}}
 const leave=async()=>{if(!details||busy)return;setBusy(true);setError('');try{await api(`channels/${conversation.id}/leave`,{version:details.version});onLeft()}catch(e){setError(e instanceof Error?e.message:'Please try again.');setBusy(false)}}
 const categoryChanged=!!details&&category!==(details.category??'')
 const candidates=details?.transferCandidates??members.filter(p=>p.id!==user.id&&p.active!==0)
 return <section className="channel-settings" aria-label="Channel settings">
  {error&&<p className="warning" role="alert">{error}</p>}
  {!details?<p className="muted">Loading channel settings…</p>:<>
   <p className="dialog-note">{details.archived?'Archived · History stays available. Restore this channel to post again.':details.kind==='private'?'Private channel · Only members can read it. People you add receive its full history.':'Public channel · Teammates may join and read the full history.'}</p>
   {members.length>=900&&<p className="warning" role="status">Channel membership: {members.length} of 1,000 members. This channel is approaching its membership limit.</p>}
   <p className="dialog-note">Managed by {members.find(p=>p.id===details.manager)?.name??(details.manager?'a former member':'no one')}{details.manager===user.id?' (you)':''}.</p>
   {details.category&&(!details.canManage||!workspaceCategory)&&<p className="channel-topic">{workspaceCategory?.label??'Category'} · {details.category}</p>}
   {details.canManage?<>
    <form onSubmit={e=>{e.preventDefault();void change('',{version:details.version,name,topic,...(categoryChanged?{category:category||null}:{}),...(details.manager===user.id?{description}:{})},'PATCH')}}>
     <label className="field">Channel name<input value={name} onChange={e=>setName(e.target.value)} required maxLength={80} disabled={busy}/></label>
     <label className="field">Topic<textarea value={topic} onChange={e=>setTopic(e.target.value)} maxLength={500} disabled={busy} rows={2}/></label>
     {details.manager===user.id?<label className="field">{workspaceCopy.channelDescriptionLabel}<textarea value={description} onChange={e=>setDescription(e.target.value)} maxLength={CHANNEL_DESCRIPTION_LIMIT} disabled={busy} rows={3}/></label>:details.description&&<p className="channel-topic">{details.description}</p>}
     <ChannelCategorySelect value={category} onChange={setCategory} disabled={busy}/>
     <button className="soft-button" disabled={busy||!name.trim()||name===details.name&&topic===details.topic&&description===details.description&&!categoryChanged}>Save channel details</button>
    </form>
    <form onSubmit={e=>{e.preventDefault();void change('/transfer',{version:details.version,user:manager})}}>
     <div className="field"><label htmlFor={transferId}>Transfer management</label><select id={transferId} value={manager} onChange={e=>setManager(e.target.value)} disabled={busy}><option value="">Choose a current member</option>{candidates.filter(p=>p.id!==details.manager).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
     <button className="soft-button" disabled={busy||!manager}>Transfer management</button>
    </form>
    {details.archived?<button className="soft-button" disabled={busy} onClick={()=>void change('/archive',{version:details.version,archived:false})}>Restore channel</button>:null}
    {details.archiveReason&&<p className="dialog-note">{details.archiveReason}</p>}
   </>:<>{details.topic&&<p className="channel-topic">{details.topic}</p>}{details.description&&<p className="channel-topic">{details.description}</p>}</>}
   {!details.archived&&<button className="text-button" disabled={busy||!details.canArchive||!!details.archiveReason} onClick={()=>setConfirm('archive')}>Archive channel</button>}
   {(user.role==='owner'||user.role==='admin')&&user.mode!=='guest'&&<WorkspacePolicy/>}
   {details.kind==='private'&&details.manager===user.id&&!details.archived&&<ChannelPublic id={conversation.id} refresh={async()=>{await load();await refresh()}}/>}
   {details.kind==='channel'&&details.manager===user.id&&!details.archived&&(details.defaultChannel
    ? <p className="dialog-note">Remove this channel from Team → Default channels before making it private.</p>
    : <ChannelPrivate key={conversation.id} id={conversation.id} refresh={async()=>{await load();await refresh()}}/>)}
   <BroadcastPolicySettings conversation={conversation.id}/>
   <PostingSettings id={conversation.id} version={details.version} canManage={details.canManage} members={members} refresh={async()=>{await load();await refresh()}}/>
   {details.canManage&&<ReactionWorkflowSettings key={conversation.id} id={conversation.id} members={members} archived={details.archived}/>}
   {details.kind!=='dm'&&user.role==='owner'&&user.mode!=='guest'&&<ChannelRetention key={conversation.id} id={conversation.id}/>}
   {confirm==='archive'&&<div className="channel-confirm"><p>Archive #{details.name}? Members keep the history. New messages, replies and uploads stop until the channel is restored.</p><button className="danger-button" disabled={busy} onClick={()=>void change('/archive',{version:details.version,archived:true})}>Confirm archive</button><button className="soft-button" disabled={busy} onClick={()=>setConfirm(null)}>Keep channel open</button></div>}
   {confirm==='leave'?<div className="channel-confirm"><p>Leave #{details.name}? Your messages stay. {details.kind==='private'?'A manager must add you again to return.':'You can rejoin it from Browse public channels.'}</p><button className="danger-button" disabled={busy} onClick={()=>void leave()}>Confirm leave</button><button className="soft-button" disabled={busy} onClick={()=>setConfirm(null)}>Stay in channel</button></div>:<button className="text-button" disabled={busy||!details.canLeave} onClick={()=>setConfirm('leave')}>Leave channel</button>}
   {!details.canLeave&&details.leaveReason&&<p className="dialog-note">{details.leaveReason}</p>}
  </>}
 </section>
}
