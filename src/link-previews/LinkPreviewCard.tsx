import {useEffect,useState} from 'react'
import {IconClose} from '../chat/icons'
import {useTeamBindings} from '../team/TeamBindings'
import type {LinkPreview} from '../family/team-chat/link-previews'
import './link-preview.css'

export function LinkPreviewCard({conversation,message,version,mine}:{
 conversation:string; message:string; version:number; mine:boolean
}) {
 const {request,accessEpoch} = useTeamBindings()
 const path = `/api/conversations/${encodeURIComponent(conversation)}/messages/${encodeURIComponent(message)}/link-preview`
 const [card,setCard] = useState<{accessEpoch:number; preview:LinkPreview} | null>(null)
 const [busy,setBusy] = useState(false)

 useEffect(() => {
  const controller = new AbortController()
  void request<{version:number;preview:LinkPreview|null}>(path,{signal:controller.signal}).then(result => {
   if (!controller.signal.aborted && result.version === version && result.preview) {
    setCard({accessEpoch,preview:result.preview})
   }
  }).catch(() => {})
  return () => controller.abort()
 },[path,version,request,accessEpoch])

 if (!card || card.accessEpoch !== accessEpoch) return null
 const {title,description,siteName} = card.preview
 async function dismiss() {
  setBusy(true)
  try {
   await request(path,{method:'DELETE',body:JSON.stringify({version})})
   setCard(null)
  } catch {
   // The shared request handler reports mutation failures.
  } finally {
   setBusy(false)
  }
 }

 return <div className="link-preview" role="group" aria-label="Link preview">
  <div className="link-preview-copy">
   <small>{siteName}</small>
   <strong>{title}</strong>
   {description && <p>{description}</p>}
  </div>
  {mine && <button type="button" className="icon-button" aria-label="Dismiss link preview"
   disabled={busy} onClick={() => void dismiss()}><IconClose/></button>}
 </div>
}
