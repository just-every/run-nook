import {useEffect,useState} from 'react'
import {attachmentPreviewKind} from '../family/team-chat/attachment-preview'

export type InertPreviewProps={
 attachment:{id:string;name:string;mime:string}
 accessEpoch:number|string
 onDenied:()=>void
}

type Result={scope:string;preview:{text:string;truncated:boolean}|null}

export function InertPreview({attachment,accessEpoch,onDenied,chat=false}:InertPreviewProps&{chat?:boolean}){
 const kind=attachmentPreviewKind(attachment)
 const supported=kind!==null&&kind!=='image'&&(!chat||kind!=='zip'&&kind!=='text'||attachment.mime==='text/plain')
 const scope=JSON.stringify([attachment.id,kind,accessEpoch])
 const [open,setOpen]=useState(false),[result,setResult]=useState<Result|null>(null)
 useEffect(()=>{
  if(!supported||!open)return
  const controller=new AbortController()
  void (async()=>{
   try{
    const response=await fetch(`/api/attachments/${encodeURIComponent(attachment.id)}/preview`,{
     signal:controller.signal,credentials:'same-origin',cache:'no-store',
    })
    if(controller.signal.aborted)return
    if(response.status===401||response.status===403||response.status===404)onDenied()
    if(!response.ok||!response.headers.get('Content-Type')?.startsWith('text/plain'))throw Error('Preview unavailable')
    const text=await response.text()
    if(!controller.signal.aborted)setResult({scope,preview:{text,truncated:response.headers.get('X-Nook-Preview-Truncated')==='true'}})
   }catch{
    if(!controller.signal.aborted)setResult({scope,preview:null})
   }
  })()
  return()=>controller.abort()
 },[attachment.id,scope,onDenied,supported,open])

 if(!supported)return null
 const current=result?.scope===scope?result:null
 const toggle=(details:HTMLDetailsElement)=>{
  setOpen(details.open)
  if(!details.open)setResult(null)
 }
 return <details className={chat?'text-preview':'file-inert-preview'} open={open} onToggle={event=>toggle(event.currentTarget)}>
  <summary>Preview {attachment.name}</summary>
  {open&&(!current?<p role="status">Loading preview…</p>:!current.preview?<p role="status">Preview unavailable. Use the file download.</p>:<>
   <pre tabIndex={0} aria-label={(chat?'Text of ':'Preview of ')+attachment.name}>{current.preview.text}</pre>
   {current.preview.truncated&&<p role="status">Truncated preview. Download the file for the complete contents.</p>}
   {kind==='zip'&&<p className="muted">Entry names and sizes only. Files are not extracted.</p>}
  </>)}
 </details>
}
