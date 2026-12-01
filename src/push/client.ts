import {useCallback,useEffect,useRef,useState} from 'react'
import type {TeamRequest} from '../team/types'
import {clearPushNotices} from './notices'
import type {WorkspaceSnapshot} from '../chat/types'
import type {PreviewCaps,PreviewLevel} from './preferences'
export type Choices={threadBadge:'all'|'mentions';broadcasts:boolean;mentions:boolean;urgent:boolean;urgentQuiet:boolean;direct:boolean;threads:boolean;keywords:boolean}
export type PushSettings=Choices&{problems:{error:string;state:string}[];notDelivered:{recipient:string;error:string}[];workspace:{count:number;error:string|null;state:string|null}|null;previewCaps:PreviewCaps}
const decode=(value:string)=>Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))
const STORE='nook.push.device'
const classification=(user:string):'desktop'|'mobile'=>{const saved=localStorage.getItem('nook.push.class.'+user);return saved==='desktop'||saved==='mobile'?saved:/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)||navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1?'mobile':'desktop'}
const supported=()=>typeof window!=='undefined'&&'serviceWorker'in navigator&&'PushManager'in window&&'Notification'in window
export function usePush(user:string,request:TeamRequest,snapshot:WorkspaceSnapshot|null,privateSignal:AbortSignal){
 const [settings,setSettings]=useState<PushSettings|null>(null),[permission,setPermission]=useState<NotificationPermission|'unsupported'>('unsupported'),[enabled,setEnabled]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const [install,setInstall]=useState<any>(null),[standalone,setStandalone]=useState(false)
 useEffect(()=>{const show=(event:Event)=>{event.preventDefault();setInstall(event)};const installed=()=>{setStandalone(true);setInstall(null)};setStandalone(matchMedia('(display-mode: standalone)').matches);window.addEventListener('beforeinstallprompt',show);window.addEventListener('appinstalled',installed);return()=>{window.removeEventListener('beforeinstallprompt',show);window.removeEventListener('appinstalled',installed)}},[])
 const [deviceClass,setDeviceClass]=useState<'desktop'|'mobile'>('desktop')
 const [preview,setPreview]=useState<PreviewLevel>('full')
 const previewKey='nook.push.preview.'+user
 useEffect(()=>setDeviceClass(classification(user)),[user])
 const device=useRef<string|null>(null),registration=useRef<ServiceWorkerRegistration|null>(null),current=useRef(user);current.current=user
 const lastInputAt=useRef(Date.now())
 const page=useRef(crypto.randomUUID()),inflight=useRef<Promise<void>|null>(null)
 // Delivery status belongs to the account, even without browser push support.
 const settingsVersion=useRef(0)
 const loadSettings=useCallback(async()=>{
  if(privateSignal.aborted)return
  const version=++settingsVersion.current,value=await request<{push:PushSettings}>('/api/notify')
  if(!privateSignal.aborted&&current.current===user&&version===settingsVersion.current)setSettings(value.push)
 },[request,user,privateSignal])
 const post=useCallback((path:string,value:unknown,method='POST')=>request(path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(value)}),[request])
 const sync=useCallback(async()=>{
  if(privateSignal.aborted||document.visibilityState!=='visible')return
  const value=await request<{active:string[];badge:number}>('/api/devices/sync')
  const reg=registration.current??await navigator.serviceWorker.getRegistration('/')
  if(privateSignal.aborted||current.current!==user)return
  reg?.active?.postMessage({type:'nook-sync',user,...value})
 },[request,user,privateSignal])
 const reconcile=useCallback(async()=>{
  if(!supported())return
  if(inflight.current)return inflight.current
  const job=(async()=>{
   const reg=await navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'});registration.current=await navigator.serviceWorker.ready
   if(current.current!==user)return
   let stored:{user:string;id:string}|null=null;try{stored=JSON.parse(localStorage.getItem(STORE)??'null')}catch{}
   let sub=await reg.pushManager.getSubscription()
   if(stored?.user!==user&&sub){await sub.unsubscribe();sub=null;reg.active?.postMessage({type:'nook-sync',user,active:[],badge:0})}
   const allowed=localStorage.getItem('nook.push.'+user)==='on'
   setPermission(Notification.permission)
   if(!allowed||Notification.permission!=='granted'){
    if(stored?.user===user){await post('/api/devices',{id:stored.id},'DELETE');localStorage.removeItem(STORE)}
    if(sub)await sub.unsubscribe();device.current=null;setEnabled(false);return
   }
   const info=await request<{publicKey:string;devices:{id:string}[]}>('/api/devices')
   if(sub&&sub.expirationTime!==null&&sub.expirationTime<=Date.now()){await sub.unsubscribe();sub=null}
   if(sub&&stored?.user===user&&!info.devices.some(d=>d.id===stored.id)){await sub.unsubscribe();sub=null}
   if(sub&&sub.options.applicationServerKey){const key=new Uint8Array(sub.options.applicationServerKey),expected=decode(info.publicKey);if(key.length!==expected.length||key.some((v,i)=>v!==expected[i])){await sub.unsubscribe();sub=null}}
   if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:decode(info.publicKey)})
   if(current.current!==user){await sub.unsubscribe();return}
   const saved=localStorage.getItem(previewKey)
   // An opted-in browser without a saved level predates message previews.
   const level=saved==='full'||saved==='generic'?saved:'sender'
   const result=await post('/api/devices',{transport:'webpush',subscription:sub.toJSON(),deviceClass:classification(user),preview:level})
   if(privateSignal.aborted||current.current!==user)return
   device.current=result.id;localStorage.setItem(STORE,JSON.stringify({user,id:result.id}));localStorage.setItem(previewKey,result.preview);setPreview(result.preview);setEnabled(true)
   await post('/api/devices/presence',{id:result.id,page:page.current,visible:document.visibilityState==='visible',lastInputAt:lastInputAt.current,deviceClass:classification(user)})
   await sync()
  })();inflight.current=job
  try{await job}finally{if(inflight.current===job)inflight.current=null}
 },[user,request,post,sync,previewKey,privateSignal])
 useEffect(()=>{
  let gone=false
  setSettings(null);setError('');setBusy(false)
  if(!supported()){setPermission('unsupported');return}
  void reconcile().catch(e=>{if(!gone&&!privateSignal.aborted)setError(e instanceof Error?e.message:'Push unavailable')})
  return()=>{gone=true;device.current=null}
 },[user,request,reconcile,privateSignal])
 useEffect(()=>{
  let gone=false
  const heartbeat=async()=>{try{
   if(privateSignal.aborted)return
   await post('/api/devices/presence',{id:device.current??'web-'+page.current,page:page.current,visible:document.visibilityState==='visible',lastInputAt:lastInputAt.current,deviceClass:classification(user)})
   if(document.visibilityState==='visible'){
    await Promise.all([loadSettings(),...(supported()?[sync()]:[])])
    if(!gone&&!privateSignal.aborted&&supported())setPermission(Notification.permission)
   }
  }catch(e){if(!gone&&!privateSignal.aborted)setError(e instanceof Error?e.message:'Push unavailable')}}
  const visible=()=>{void heartbeat();if(document.visibilityState==='visible')void reconcile().catch(e=>setError(e.message))}
  const input=()=>{lastInputAt.current=Date.now()}
  const focus=()=>{input();void heartbeat()}
  document.addEventListener('keydown',input);document.addEventListener('pointerdown',input);document.addEventListener('pointermove',input);window.addEventListener('focus',focus);void heartbeat()
  const changed=(event:MessageEvent)=>{if(event.data?.type==='nook-resubscribe')void reconcile().catch(e=>setError(e.message))};if(supported())navigator.serviceWorker.addEventListener('message',changed);document.addEventListener('visibilitychange',visible);const timer=setInterval(()=>{void heartbeat()},15_000)
  return()=>{gone=true;clearInterval(timer);document.removeEventListener('keydown',input);document.removeEventListener('pointerdown',input);document.removeEventListener('pointermove',input);window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',visible);if(supported())navigator.serviceWorker.removeEventListener('message',changed);void post('/api/devices/presence',{id:device.current??'web-'+page.current,page:page.current,visible:false,lastInputAt:lastInputAt.current,deviceClass:classification(user)}).catch(()=>{})}
 },[post,sync,reconcile,loadSettings,privateSignal])
 useEffect(()=>{
  if(!snapshot||privateSignal.aborted)return
  settingsVersion.current++;setSettings(snapshot.notify.push as PushSettings)
 },[snapshot?.notify,user,privateSignal])
 useEffect(()=>{
  if(!snapshot||privateSignal.aborted)return
  if(supported())void (async()=>{const reg=registration.current??await navigator.serviceWorker.getRegistration('/');if(!privateSignal.aborted&&current.current===user)reg?.active?.postMessage({type:'nook-sync',user,...snapshot.pushSync})})().catch(()=>{})
 },[snapshot?.pushSync,user,privateSignal])
 const change=useCallback(async(value:Partial<Choices>)=>{setBusy(true);setError('');try{const next=await post('/api/notify',{push:value},'PATCH');if(!privateSignal.aborted&&current.current===user){settingsVersion.current++;setSettings(next.push)}}catch(e){if(!privateSignal.aborted)setError(e instanceof Error?e.message:'Push unavailable')}finally{if(!privateSignal.aborted)setBusy(false)}},[post,user,privateSignal])
 const enable=useCallback(async()=>{
  if(!supported())return
  setBusy(true);setError('')
  try{
   const permission=Notification.permission==='default'?await Notification.requestPermission():Notification.permission
   setPermission(permission)
   if(permission!=='granted')return
   const enabledKey='nook.push.'+user
   if(localStorage.getItem(enabledKey)!=='on'&&localStorage.getItem(previewKey)===null)localStorage.setItem(previewKey,'full')
   localStorage.setItem(enabledKey,'on')
   await reconcile();await loadSettings()
  }catch(e){if(!privateSignal.aborted)setError(e instanceof Error?e.message:'Push unavailable; try enabling again')}finally{if(!privateSignal.aborted)setBusy(false)}
 },[user,reconcile,loadSettings,previewKey,privateSignal])
 const disable=useCallback(async()=>{
  setBusy(true);setError('')
  try{await clearPushNotices();localStorage.removeItem('nook.push.'+user);let stored;try{stored=JSON.parse(localStorage.getItem(STORE)??'null')}catch{}
   if(stored?.user===user)await post('/api/devices',{id:stored.id},'DELETE')
   const reg=registration.current??await navigator.serviceWorker.getRegistration('/');await (await reg?.pushManager.getSubscription())?.unsubscribe();reg?.active?.postMessage({type:'nook-sync',user,active:[],badge:0});localStorage.removeItem(STORE);device.current=null;setEnabled(false)
  }catch(e){setError(e instanceof Error?e.message:'Push unavailable');throw e}finally{setBusy(false)}
 },[post,user])
 const changeDeviceClass=async(value:'desktop'|'mobile')=>{localStorage.setItem('nook.push.class.'+user,value);setDeviceClass(value);setBusy(true);try{if(enabled)await reconcile()}catch(e){setError(e instanceof Error?e.message:'Device settings unavailable')}finally{setBusy(false)}}
 const changePreview=async(value:PreviewLevel)=>{
  if(!device.current)return
  setBusy(true);setError('')
  try{
   const saved=await post('/api/devices/preview',{id:device.current,preview:value},'PATCH')
   if(!privateSignal.aborted&&current.current===user){localStorage.setItem(previewKey,saved.preview);setPreview(saved.preview)}
  }catch(e){if(!privateSignal.aborted)setError(e instanceof Error?e.message:'Preview setting was not saved')}
  finally{if(!privateSignal.aborted)setBusy(false)}
 }
 const changePreviewCap=async(scope:keyof PreviewCaps,level:PreviewLevel)=>{
  setBusy(true);setError('')
  try{await post('/api/team/push-preview-policy',{scope,level},'PATCH');await loadSettings()}
  catch(e){if(!privateSignal.aborted)setError(e instanceof Error?e.message:'Preview limit was not saved')}
  finally{if(!privateSignal.aborted)setBusy(false)}
 }
 return {request,privateSignal,deviceClass,changeDeviceClass,preview,changePreview,changePreviewCap,settings,permission,enabled,error,busy,change,enable,disable,install,standalone,installApp:()=>{void install?.prompt();setInstall(null)}}
}
