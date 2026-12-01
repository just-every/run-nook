import {useState} from 'react'
import type {translationPolicy} from './translation-policy.server'

type Policy=Awaited<ReturnType<typeof translationPolicy>>

export function TranslationPolicy({policy,onSave}:{policy:Policy;onSave:(policy:Policy)=>Promise<unknown>}){
 const [draft,setDraft]=useState<Policy|null>(null),[notice,setNotice]=useState(''),[saving,setSaving]=useState(false)
 async function save(event:React.FormEvent){
  event.preventDefault()
  setSaving(true);setNotice('')
  try{await onSave(draft??policy);setNotice('Translation policy saved.')}
  catch(error){setNotice((error as Error).message)}
  finally{setDraft(null);setSaving(false)}
 }
 return <section aria-label="Message translation">
  <h2>Message translation</h2>
  <p>Members can translate messages on demand in browsers that support on-device translation.</p>
  <form onSubmit={save}>
   <label className="field">On-device translation<select aria-label="On-device translation" value={(draft??policy).enabled?'on':'off'} disabled={saving} onChange={event=>setDraft({enabled:event.target.value==='on',version:draft?.version??policy.version})}><option value="off">Off</option><option value="on">Allow</option></select></label>
   <button type="submit" className="soft-button" disabled={saving}>Save translation policy</button>
  </form>
  <p role="status">{notice}</p>
 </section>
}
