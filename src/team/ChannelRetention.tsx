import {useEffect,useState} from 'react'
import {api} from '../chat/api'
import {retentionMaxDays,type RetentionPolicy,type RetentionPreview} from '../family/team-chat/retention'

export function ChannelRetention({id}:{id:string}){
 const path=`channels/${id}/retention`
 const [policy,setPolicy]=useState<RetentionPolicy|null>(null)
 const [windowDays,setWindowDays]=useState('')
 const [preview,setPreview]=useState<RetentionPreview|null>(null)
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const [notice,setNotice]=useState('')
 useEffect(()=>{
  let active=true
  void api<RetentionPolicy>(path).then(value=>{if(active){setPolicy(value);setWindowDays(value.days?.toString()??'')}})
   .catch(error=>{if(active)setError(error.message)})
  return ()=>{active=false}
 },[path])
 const days=windowDays===''?null:Number(windowDays)
 const valid=days===null||Number.isInteger(days)&&days>=1&&days<=retentionMaxDays
 const review=async(continuePreview=false)=>{
  const previous=continuePreview?preview:null
  setBusy(true);setError('');setNotice('')
  if(!previous)setPreview(null)
  try{
   const page=await api<RetentionPreview>(path,{days,...(previous&&{after:previous.next,preview:previous.token})})
   setPreview({...page,messages:[...(previous?.messages??[]),...page.messages]})
  }catch(error){
   setPreview(null)
   setError(error instanceof Error?error.message:'Preview unavailable. Try again.')
  }
  finally{setBusy(false)}
 }
 const save=async()=>{
  if(!preview)return
  setBusy(true);setError('')
  try{
   setPolicy(await api<RetentionPolicy>(path,{days,preview:preview.token},'PATCH'))
   setNotice('Message retention saved.')
  }catch(error){setError(error instanceof Error?error.message:'Message retention could not be saved. Try again.')}
  finally{setPreview(null);setBusy(false)}
 }
 return <section aria-label="Message retention">
  <h3>Message retention</h3>
  {error&&<p className="warning" role="alert">{error}</p>}
  {policy&&<>
   <p className="dialog-note">{policy.days===null?'Keep messages indefinitely.':`Messages expire after ${policy.days} ${policy.days===1?'day':'days'}.`}</p>
   <p className="dialog-note">Expiry uses the original posting time. It removes messages, their files and forwarded copies. Imported history follows its own custody rules.</p>
   <form onSubmit={event=>{event.preventDefault();void review()}}>
    <label className="field">Retention in days
     <input type="number" min={1} max={retentionMaxDays} step={1} value={windowDays} disabled={busy}
      onChange={event=>{setWindowDays(event.target.value);setPreview(null);setNotice('')}}/>
    </label>
    <p className="dialog-note">Leave blank to keep messages indefinitely.</p>
    <button className="soft-button" disabled={!valid||busy}>Preview expiry</button>
   </form>
  </>}
  {preview&&<div className="channel-confirm">
   <p role="status">{days===null?'Automatic expiry will be turned off.':`${preview.expiresNow} ${preview.expiresNow===1?'message is':'messages are'} already old enough to expire.`}</p>
   {preview.messages.length>0&&<>
    <p>Oldest {preview.messages.length} {preview.messages.length===1?'message':'messages'} and their expiry times</p>
    <ul className="channel-retention-preview">{preview.messages.map(message=><li key={message.id}>
     {message.excerpt||'Message with no text'} <time dateTime={new Date(message.expiresAt).toISOString()}>{new Date(message.expiresAt).toLocaleString()}</time>
    </li>)}</ul>
   </>}
   {preview.next&&<button className="soft-button" disabled={busy} onClick={()=>void review(true)}>Show more messages</button>}
   <button className={days===null?'soft-button':'danger-button'} disabled={busy} onClick={()=>void save()}>Save message retention</button>
  </div>}
  {notice&&<p role="status">{notice}</p>}
 </section>
}
