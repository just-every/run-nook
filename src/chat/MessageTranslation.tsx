import {useEffect,useRef,useState} from 'react'
import {SafeMarkdown} from './composition/SafeMarkdown'
import type {TeamRequest} from '../team/types'

type LanguagePair={sourceLanguage:string;targetLanguage:string}
type BrowserTranslator={
 create:(options:LanguagePair & {signal:AbortSignal})=>Promise<{
  translate:(text:string,options:{signal:AbortSignal})=>Promise<string>
  destroy:()=>void
 }>
}
export function browserTranslator(){
 return (globalThis as typeof globalThis & {Translator?:BrowserTranslator}).Translator
}

const languages=[
 ['ar','Arabic'],['bn','Bengali'],['bg','Bulgarian'],['zh','Chinese (Simplified)'],['zh-Hant','Chinese (Traditional)'],
 ['cs','Czech'],['da','Danish'],['nl','Dutch'],['en','English'],['fi','Finnish'],['fr','French'],['de','German'],
 ['el','Greek'],['he','Hebrew'],['hi','Hindi'],['hu','Hungarian'],['id','Indonesian'],['it','Italian'],['ja','Japanese'],
 ['ko','Korean'],['ms','Malay'],['no','Norwegian'],['fa','Persian'],['pl','Polish'],['pt','Portuguese'],['ro','Romanian'],
 ['ru','Russian'],['es','Spanish'],['sv','Swedish'],['ta','Tamil'],['te','Telugu'],['th','Thai'],['tr','Turkish'],
 ['uk','Ukrainian'],['vi','Vietnamese'],
]

export function MessageTranslation({body,original,message,policyVersion,request,onClose}:{body:string;original:React.ReactNode;message:{id:string;version:number};policyVersion:number;request:TeamRequest;onClose:()=>void}){
 const [source,setSource]=useState(''),[target,setTarget]=useState('en'),[translation,setTranslation]=useState(''),[pending,setPending]=useState(false),[notice,setNotice]=useState('')
 const active=useRef<AbortController|null>(null),form=useRef<HTMLFormElement>(null),restore=useRef<HTMLButtonElement>(null),focusResult=useRef(false)
 useEffect(()=>()=>active.current?.abort(),[])
 useEffect(()=>{if(translation&&focusResult.current)restore.current?.focus({preventScroll:true})},[translation])

 async function translate(event:React.FormEvent){
  event.preventDefault()
  const browser=browserTranslator()
  if(!browser||!source||source===target||active.current)return
  const controller=new AbortController(),timeout=AbortSignal.timeout(120_000)
  const signal=AbortSignal.any([controller.signal,timeout])
  const pair={sourceLanguage:source,targetLanguage:target}
  active.current=controller;setPending(true);setNotice('Preparing translation…')
  const allowed=async()=>{
   const policy=await request<{enabled:boolean;version:number}>(`/api/messages/${encodeURIComponent(message.id)}/translation?version=${message.version}`,{signal})
   signal.throwIfAborted()
   return policy.enabled&&policy.version===policyVersion
  }
  try{
   // Downloading a model can require the submit click's transient activation.
   // Creation receives only language codes. Recheck access before sending text to the model.
   const translator=await browser.create({...pair,signal})
   try{
    if(!await allowed()){setNotice('The workspace translation policy changed.');return}
    const result=await translator.translate(body,{signal})
    if(!await allowed()){setNotice('The workspace translation policy changed.');return}
    if(!result.trim()){setNotice('A translation is unavailable for this message.');return}
    focusResult.current=Boolean(form.current?.contains(document.activeElement))
    setTranslation(result);setNotice('')
   }finally{translator.destroy()}
  }catch(error){
   if(controller.signal.aborted)return
   if(timeout.aborted)setNotice('Translation took too long. Try again.')
   else if(error instanceof DOMException&&error.name==='NotSupportedError')setNotice('This browser cannot translate between these languages.')
   else setNotice('Translation could not be completed. Try again.')
  }finally{
   active.current=null
   if(!controller.signal.aborted)setPending(false)
  }
 }

 const options=languages.map(([code,label])=><option key={code} value={code}>{label}</option>)
 return <>
  {translation?<div className="message-body" lang={target} dir="auto"><SafeMarkdown text={translation} literal/></div>:original}
  {translation
   ?<div className="message-translation"><span role="status">Translated to {languages.find(([code])=>code===target)?.[1]}</span><button type="button" ref={restore} className="text-button" onClick={onClose}>Show original</button></div>
   :<form ref={form} className="message-translation" aria-label="Translate message" onSubmit={translate} onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();onClose()}}}>
    <label>From <select autoFocus required value={source} disabled={pending} onChange={event=>{setSource(event.target.value);setNotice('')}}><option value="">Choose language</option>{options}</select></label>
    <label>To <select value={target} disabled={pending} onChange={event=>{setTarget(event.target.value);setNotice('')}}>{options}</select></label>
    <button type="submit" className="soft-button" disabled={!source||source===target} aria-disabled={pending||undefined}>Translate</button>
    <button type="button" className="text-button" onClick={onClose}>Cancel</button>
    <div role="status">{notice}</div>
   </form>}
 </>
}
