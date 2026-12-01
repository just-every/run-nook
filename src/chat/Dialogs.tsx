import {PollForm} from '../team/PollForm'
import {ReadableExport} from '../exit/ReadableExport'
import {ReminderEditor} from '../reminders/ReminderEditor'
import {ScheduleEditor} from '../scheduled/ScheduleEditor'
import {useEffect,useId,useRef,useState} from 'react'
import type {Conversation,DialogState,Outcome,Person,Projection} from './types'
import {Avatar} from './Avatar'
import {NewMessage} from './NewMessage'
import {ChannelSettings} from '../team/ChannelSettings'
import {ApiError} from './api'
import {containDialogFocus} from './dialog-focus'
import {IconClose} from './icons'
import {PinsView} from './PinsView'
import {BookmarksManager} from '../team/BookmarksManager'
import {ConversationNotifications} from './ConversationNotifications'
import {requestEvidenceHref} from '../family/team-chat/request-draft'
import {MESSAGE_LIMIT} from '../family/team-chat/domain'
import '../app-style/dialogs.css'
const textFields='input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=button]):not([type=submit]),textarea'
type Props={dialog:DialogState;close:()=>void;user:Person;users:Person[];conversation?:Conversation;data:Projection|null;mutate:<T>(path:string,input:unknown,method?:string)=>Promise<T>;onCreated:(c:Conversation)=>void;refresh:()=>Promise<void>;onLeft:()=>void;privateSignal:AbortSignal;revision:number;onOpen:(conversation:string,focus:string,thread:string|null)=>void;onError:(error:unknown)=>void}
export function Dialogs(props:Props) {
 const ref=useRef<HTMLDialogElement>(null),opener=useRef(typeof document==='undefined'?null:document.activeElement as HTMLElement|null)
 useEffect(()=>{
  const origin=opener.current,dialog=ref.current!
  dialog.showModal()
  // The first field takes the caret so the first keystrokes land; Close keeps focus only where the dialog has no field.
  // A field that arrives with the dialog's data is focused when it appears, unless the person has already moved on.
  const close=dialog.querySelector('.dialog-heading .icon-button'),idle=()=>[close,dialog,document.body].includes(document.activeElement as HTMLElement)
  const focusField=()=>{if(!idle())return true;const field=dialog.querySelector<HTMLElement>(textFields)??dialog.querySelector<HTMLElement>('select');field?.focus({preventScroll:true});return Boolean(field)}
  const observer=focusField()?null:new MutationObserver(()=>{if(focusField())observer?.disconnect()}),stop=()=>observer?.disconnect(),timer=setTimeout(stop,5000)
  observer?.observe(dialog,{childList:true,subtree:true});dialog.addEventListener('keydown',stop);dialog.addEventListener('pointerdown',stop)
  return ()=>{stop();clearTimeout(timer);dialog.removeEventListener('keydown',stop);dialog.removeEventListener('pointerdown',stop);if(origin?.isConnected)origin.focus({preventScroll:true})}
 },[])
 const title={ 'new-message':'New message','new-channel':'Create a channel',reminder:'Create reminder',schedule:'Schedule message',details:'Conversation details',pins:'Pinned messages',bookmarks:'Channel bookmarks',poll:'Create poll',notifications:'Conversation notifications',edit:'Edit message',delete:'Delete message','request-draft':'Review request draft',outcome:props.dialog.kind==='outcome'&&props.dialog.outcomeKind==='commitment'?'Ask someone':'Record a decision',revise:props.dialog.kind==='revise'&&props.dialog.outcome.kind==='decision'?'Revise decision':'Revise request' }[props.dialog.kind]
 return <dialog ref={ref} id="dialog" data-kind={props.dialog.kind} aria-labelledby="dialog-title" onKeyDown={containDialogFocus} onCancel={e=>{e.preventDefault();props.close()}} onClose={props.close}><div className="dialog-heading"><h2 id="dialog-title">{title}</h2><button className="icon-button" data-tooltip="Close dialog" aria-label="Close dialog" onClick={props.close}><IconClose/><span className="sr-only">Close</span></button></div><DialogBody {...props}/></dialog>
}
function DialogBody({dialog,close,user,users,conversation,data,mutate,onCreated,refresh,onLeft,privateSignal,revision,onOpen,onError}:Props){
 const fieldId=useId()
 const [busy,setBusy]=useState(false),[error,setError]=useState('')
 const run=async(fn:()=>Promise<unknown>,dismiss=true)=>{setBusy(true);setError('');try{await fn();if(dismiss)close()}catch(e){setError(e instanceof Error?e.message:'Please try again.');if(e instanceof ApiError&&e.status===409)close()}finally{setBusy(false)}}
 const submit=(fn:(f:FormData)=>Promise<unknown>)=>(e:React.FormEvent<HTMLFormElement>)=>{e.preventDefault();const f=new FormData(e.currentTarget);void run(()=>fn(f))}
 const feedback=error&&<p role="alert" className="warning">{error}</p>
 const canManageMembers=conversation&&conversation.kind!=='dm'&&user.mode!=='guest'&&((conversation.manager===undefined?conversation.owner:conversation.manager)===user.id||user.role==='owner'||user.role==='admin')
 if(dialog.kind==='new-message')return <NewMessage users={users} user={user} busy={busy} feedback={feedback} create={participants=>void run(async()=>{const name=users.filter(p=>participants.includes(p.id)).map(p=>p.name).join(', ').slice(0,80);const c=await mutate<Conversation>('conversations',{name,kind:'dm',participants});onCreated(c)})}/>
 if(dialog.kind==='new-channel')return <form onSubmit={submit(async f=>{const c=await mutate<Conversation>('conversations',{name:f.get('name'),kind:f.get('visibility'),participants:f.getAll('people')});onCreated(c)})}><label className="field">Channel name<input name="name" required maxLength={80} autoFocus/></label><div className="field"><label htmlFor={fieldId+'-visibility'}>Visibility</label><select id={fieldId+'-visibility'} name="visibility"><option value="private">Private channel</option><option value="channel">Public channel</option></select></div><fieldset><legend>Add teammates</legend><div className="check-grid">{users.filter(p=>p.id!==user.id).map(p=><label className="check" key={p.id}><input type="checkbox" name="people" value={p.id}/>{p.name}</label>)}</div></fieldset><p className="dialog-note">Only members can read this channel. People you add receive its full history.</p>{feedback}<button className="send" disabled={busy}>Create channel</button></form>
 if(dialog.kind==='reminder')return <ReminderEditor conversation={conversation?.id} source={dialog.source} sourceKind={dialog.sourceKind} initialPhrase={dialog.phrase} privateSignal={privateSignal} onSaved={()=>{dialog.onSaved?.();void refresh();close()}}/>
 if(dialog.kind==='schedule')return conversation?<ScheduleEditor conversation={conversation.id} parent={dialog.draft?.parent??data?.threadWindow?.root?.id??null} draft={dialog.draft} privateSignal={privateSignal} onSaved={()=>{dialog.onScheduled?.();void refresh();close()}}/>:null
 if(dialog.kind==='notifications')return conversation?<ConversationNotifications conversation={conversation} privateSignal={privateSignal} refresh={refresh} onError={onError}/>:null
 if(dialog.kind==='pins')return conversation&&conversation.kind!=='dm'?<PinsView conversation={conversation} privateSignal={privateSignal} revision={revision} refresh={refresh} onOpen={onOpen} onError={onError}/>:null
 if(dialog.kind==='poll')return conversation?<PollForm onPost={input=>mutate(`conversations/${conversation.id}/polls`,input).then(()=>{})} onClose={close}/>:null
 if(dialog.kind==='bookmarks')return conversation&&conversation.kind!=='dm'?<BookmarksManager conversation={conversation} refresh={refresh}/>:null
 if(dialog.kind==='details')return <>{conversation&&data&&<><h3 className="dialog-section">Members</h3><div className="dialog-members">{(conversation.kind==='dm'?data.roster:users.filter(p=>(canManageMembers&&p.mode!=='guest')||data.members.some(m=>m.id===p.id))).map(p=><div className="member-row reveal-host" key={p.id}><Avatar person={p} size={28}/><span className="member-name">{p.name}</span>{p.id===(conversation.manager===undefined?conversation.owner:conversation.manager)&&<span className="member-tag">Manager</span>}{p.active===0&&<span className="member-tag">Inactive</span>}{canManageMembers&&p.id!==user.id&&<button className="text-button reveal" disabled={busy} onClick={()=>void run(()=>mutate(`conversations/${conversation.id}/members`,{user:p.id,remove:data.members.some(m=>m.id===p.id)}),false)}>{data.members.some(m=>m.id===p.id)?'Remove':'Add'}<span className="sr-only"> {p.name}</span></button>}</div>)}</div>{conversation.kind==='dm'&&<p className="dialog-note">This conversation keeps its original participants. A group can move together to a private channel below.</p>}{conversation.kind==='dm'&&data.roster.length>2&&!conversation.convertedTo&&<form onSubmit={submit(async f=>{const converted=await mutate<Conversation>(`conversations/${conversation.id}/convert`,{name:f.get('name'),version:conversation.version});onCreated(converted)})}><h3>Move to a private channel</h3><p className="dialog-note">Move this full history to a new private channel. Current participants keep access; inactive participants remain in the original roster without regaining access. You manage the new channel. This group DM becomes read-only and links to it. Later invitations use normal channel permissions.</p><label className="field">Private channel name<input name="name" maxLength={80} required/></label><button className="send" disabled={busy}>Convert to private channel</button></form>}{conversation.convertedFrom&&<><h3 className="dialog-section">Original group participants</h3><p className="dialog-note">The original audience is retained as history. Inactive participants need an explicit channel invitation to regain access.</p><div className="dialog-members">{data.roster.map(p=><div className="member-row" key={p.id}><Avatar person={p} size={28}/><span>{p.name}</span>{p.active===0&&<span className="member-tag">Inactive</span>}</div>)}</div></>}{conversation.kind!=='dm'&&<ChannelSettings conversation={conversation} members={data.members} user={user} refresh={refresh} onLeft={onLeft}/>}<ReadableExport userId={user.id} privateSignal={privateSignal} conversationId={conversation.id}/></>}{feedback}</>
 if(dialog.kind==='delete')return <><p className="dialog-lead">Delete this message and its attached files?</p><p className="message-body dialog-quote">{dialog.message.body}</p>{feedback}<button className="danger-button" disabled={busy} onClick={()=>void run(()=>mutate(`messages/${dialog.message.id}`,{version:dialog.message.version,delete:true},'PATCH'))}>Delete message</button></>
 if(dialog.kind==='edit')return <MessageEdit key={dialog.message.id+':'+dialog.message.version} initial={dialog.message.body} busy={busy} feedback={feedback} onSave={body=>void run(()=>mutate(`messages/${dialog.message.id}`,{version:dialog.message.version,body},'PATCH'))}/>
 if(dialog.kind==='revise')return <form onSubmit={submit(f=>mutate(`outcomes/${dialog.outcome.id}`,{version:dialog.outcome.version,body:f.get('body'),...(dialog.outcome.kind==='commitment'?{deadline:f.get('deadline')||null}:{})},'PATCH'))}><div className="field"><label htmlFor={fieldId+'-body'}>{dialog.outcome.kind==='decision'?'Updated decision':'Updated request'}</label><textarea id={fieldId+'-body'} name="body" required maxLength={8000} defaultValue={dialog.outcome.body} autoFocus/></div>{dialog.outcome.kind==='commitment'&&<label className="field">Do by<input name="deadline" type="date" defaultValue={dialog.outcome.deadline||''}/></label>}<p className="dialog-note">{dialog.outcome.kind==='commitment'?'Changes will ask '+dialog.outcome.assigneeName+' to agree again.':'This update will be saved as a new version. Earlier versions stay in the history.'}</p>{feedback}<button className="send" disabled={busy}>Save changes</button></form>
 if(dialog.kind==='request-draft'&&conversation){
  const {draft,thread}=dialog
  const cite=(message:string)=>requestEvidenceHref(conversation.id,thread,message)
  return <form onSubmit={submit(f=>mutate(`conversations/${conversation.id}/outcomes`,{
   kind:'commitment',body:f.get('body'),assignee:draft.assignee,deadline:f.get('deadline')||null,source:draft.source,
   draft:{thread,sourceVersion:draft.sourceVersion,agreement:draft.agreement,agreementVersion:draft.agreementVersion},
  }))}>
   <p className="dialog-note">{draft.assigneeName} will be asked to accept this version.</p>
   <p className="request-evidence"><a href={cite(draft.source)} target="_blank" rel="noopener">Original ask</a><a href={cite(draft.agreement)} target="_blank" rel="noopener">Agreement reply</a></p>
   <div className="field"><label htmlFor={fieldId+'-draft-body'}>What needs to happen?</label><textarea id={fieldId+'-draft-body'} name="body" required maxLength={8000} defaultValue={draft.body} autoFocus/></div>
   <label className="field">Do by<input name="deadline" type="date" defaultValue={draft.deadline??''}/></label>
   {feedback}
   <div className="card-actions">
    <button className="send" disabled={busy}>Send request</button>
    <button type="button" className="soft-button" disabled={busy} onClick={()=>{dialog.dismiss();close()}}>Dismiss draft</button>
   </div>
  </form>
 }
 if(dialog.kind==='outcome'&&conversation){
  const source=dialog.source&&data?[data.threadWindow?.root,...(data.threadWindow?.items??[]),...data.rootWindow.items].find(m=>m?.id===dialog.source):null
  return <form onSubmit={submit(f=>mutate<Outcome>(`conversations/${conversation.id}/outcomes`,{kind:dialog.outcomeKind,body:f.get('body'),assignee:dialog.outcomeKind==='commitment'?f.get('assignee'):null,deadline:f.get('deadline')||null,source:dialog.source}))}>{source&&!source.deleted&&source.body&&<p className="dialog-quote">{source.authorName}: {source.body}</p>}<label className="field">{dialog.outcomeKind==='commitment'?'What needs to happen?':'What was decided?'}<textarea name="body" required maxLength={8000} autoFocus/></label>{dialog.outcomeKind==='commitment'&&<div className="field-row"><div className="field"><label htmlFor={fieldId+'-assignee'}>Ask a person</label><select id={fieldId+'-assignee'} name="assignee" required defaultValue=""><option value="" disabled>Choose a person</option>{data?.members.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></div><label className="field">Do by<input name="deadline" type="date"/></label></div>}{feedback}<button className="send" disabled={busy}>{dialog.outcomeKind==='commitment'?'Ask person':'Record decision'}</button></form>
 }
 return null
}
function MessageEdit({initial,busy,feedback,onSave}:{initial:string;busy:boolean;feedback:React.ReactNode;onSave:(body:string)=>void}){
 const [body,setBody]=useState(initial),id=useId(),overlength=body.length>MESSAGE_LIMIT
 return <form onSubmit={event=>{event.preventDefault();if(!busy&&!overlength&&body.trim())onSave(body)}}>
  <div className="field"><label htmlFor={id}>Message</label><textarea id={id} name="body" required readOnly={busy} value={body} onChange={event=>setBody(event.target.value)} aria-invalid={overlength||undefined} aria-describedby={body.length>=36000?id+'-count':undefined} autoFocus/></div>
  {body.length>=36000&&<p id={id+'-count'} role={overlength?'alert':undefined} className={overlength?'warning':'dialog-note'}>{overlength?`Message is ${body.length-MESSAGE_LIMIT} characters over the 40,000-character limit. All text is kept. Shorten it before saving.`:`${MESSAGE_LIMIT-body.length} characters remaining`}</p>}
  {feedback}<button className="send" disabled={busy||overlength||!body.trim()}>Save edit</button>
 </form>
}
