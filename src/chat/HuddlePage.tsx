import {useEffect,useRef,useState} from 'react'
import type {Room,Track,Participant,TrackPublication} from 'livekit-client'
import {NookFrame} from '../brand/NookFrame'
import {huddleHref} from '../family/team-chat/huddles'
import {api,ApiError} from './api'
import './huddle.css'

type Media = {participant:Participant;publication:TrackPublication;track:Track;local:boolean}
type CallView = {participants:Participant[];media:Media[];mic:boolean;camera:boolean;screen:boolean;canPlayAudio:boolean}
const empty:CallView={participants:[],media:[],mic:false,camera:false,screen:false,canPlayAudio:true}
const sourceLabel:Record<string,string>={microphone:'microphone',camera:'camera',screen_share:'screen share',screen_share_audio:'screen share audio'}
const participantName=(participant:Participant)=>participant.name || 'Member'

function MediaTrack({media}: {media:Media}) {
 const {track,participant,local}=media
 const element=useRef<HTMLMediaElement|null>(null)
 useEffect(()=>{
  const node=element.current
  if (!node) return
  track.attach(node)
  // Calling attach on a muted local preview must never play microphone audio.
  if (local) node.muted=true
  return ()=>{track.detach(node)}
 },[track,local])
 const label=(local?'Your':participantName(participant)+'’s')+' '+sourceLabel[media.publication.source]
 return track.kind==='audio'
  ? <audio aria-label={label} autoPlay ref={node=>{element.current=node}}/>
  : <figure><video aria-label={label} autoPlay playsInline muted={local} ref={node=>{element.current=node}}/><figcaption>{label}</figcaption></figure>
}

function snapshot(room: Room): CallView {
 const local=room.localParticipant
 const participants=[local,...room.remoteParticipants.values()]
 const media=participants.flatMap(participant=>[...participant.trackPublications.values()].flatMap(publication=>{
  const track=publication.track
  if (!track||publication.isMuted||participant===local&&track.kind==='audio') return []
  return [{participant,publication,track,local:participant===local}]
 }))
 return {participants,media,mic:local.isMicrophoneEnabled,camera:local.isCameraEnabled,screen:local.isScreenShareEnabled,canPlayAudio:room.canPlaybackAudio}
}

export function HuddlePage({conversation,title,configured}:{conversation:string;title:string;configured:boolean}) {
 const path='conversations/'+encodeURIComponent(conversation)+'/huddle'
 const back='/app?'+new URLSearchParams({view:'chat',conversation})
 const room=useRef<Room|null>(null)
 const mounted=useRef(false)
 const generation=useRef(0)
 const [phase,setPhase]=useState<'ready'|'connecting'|'connected'|'reconnecting'|'closed'>('ready')
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const [notice,setNotice]=useState('')
 const [view,setView]=useState(empty)

 useEffect(()=>{
  mounted.current=true
  function leavePage() {
   generation.current++
   const current=room.current
   room.current=null
   if (current) void current.disconnect()
  }
  function restorePage(event: PageTransitionEvent) {
   if (!event.persisted) return
   setView(empty)
   setPhase('ready')
   setBusy(false)
   setNotice('')
   setError('')
  }
  window.addEventListener('pagehide',leavePage)
  window.addEventListener('pageshow',restorePage)
  return ()=>{
   mounted.current=false
   window.removeEventListener('pagehide',leavePage)
   window.removeEventListener('pageshow',restorePage)
   leavePage()
  }
 },[])

 function leave() {
  generation.current++
  const current=room.current
  room.current=null
  setView(empty)
  setError('')
  setNotice('You left the huddle.')
  setBusy(false)
  setPhase('ready')
  if (current) void current.disconnect()
 }

 async function join(video: boolean) {
  const attempt=++generation.current
  const current=()=>mounted.current&&generation.current===attempt
  setPhase('connecting')
  setError('')
  setNotice('')
  let connected:Room|undefined
  try {
   const {Room,RoomEvent}=await import('livekit-client')
   if (!current()) return
   const credentials=await api<{url:string;token:string}>(path,{})
   if (!current()) return
   const call=new Room({adaptiveStream:true,dynacast:true})
   connected=call
   room.current=call
   const active=()=>current()&&room.current===call
   const update=()=>{if (active()) setView(snapshot(call))}
   for(const event of [
    RoomEvent.ParticipantConnected,RoomEvent.ParticipantDisconnected,RoomEvent.TrackSubscribed,RoomEvent.TrackUnsubscribed,
    RoomEvent.TrackUnpublished,RoomEvent.LocalTrackPublished,RoomEvent.LocalTrackUnpublished,RoomEvent.TrackMuted,RoomEvent.TrackUnmuted,
    RoomEvent.AudioPlaybackStatusChanged,
   ]) call.on(event,()=>queueMicrotask(update))
   call.on(RoomEvent.Reconnecting,()=>{if (active()) setPhase('reconnecting')})
   call.on(RoomEvent.Reconnected,()=>{if (active()) {setPhase('connected');update()}})
   call.on(RoomEvent.MediaDevicesError,()=>{if (active())setError('Check this browser’s microphone and camera permissions, then try again.')})
   let joined=false
   call.on(RoomEvent.Disconnected,()=>{
    if (!active()||!joined) return
    room.current=null
    setView(empty)
    setBusy(false)
    setError('')
    setPhase('closed')
    setNotice('The huddle ended.')
    void api(path).then(()=>{
     if (current()) {setPhase('ready');setNotice('The huddle ended. You can join again.')}
    }).catch((error:unknown)=>{
     if (!current()) return
     if (error instanceof ApiError&&[401,403,409].includes(error.status)) setError(error.message)
     else {setPhase('ready');setError('The call disconnected. Check your connection and try again.')}
    })
   })
   try {await call.connect(credentials.url,credentials.token,{maxRetries:0})}
   catch {
    if (active()) room.current=null
    void call.disconnect()
    throw Error('Could not connect to the call. Check your network or ask your workspace owner about the calling service.')
   }
   if (!active()) {void call.disconnect();return}
   joined=true
   setPhase('connected')
   update()
   setBusy(true)
   const participant=call.localParticipant
   const micReady=await participant.setMicrophoneEnabled(true).then(()=>true,()=>false)
   if (!active()) return
   const cameraReady=!video || await participant.setCameraEnabled(true).then(()=>true,()=>false)
   if (!active()) return
   if (!micReady||!cameraReady) {
    const device=!micReady&&!cameraReady?'Microphone and camera':!micReady?'Microphone':'Camera'
    setError(device+' unavailable. Check permissions and devices, then use the call controls to try again.')
   }
   setBusy(false)
   update()
  } catch (failure) {
   if (connected&&room.current===connected) {room.current=null;void connected.disconnect()}
   if (!current()) return
   setPhase('ready')
   setError(failure instanceof Error?failure.message:'The huddle could not start. Try again.')
  }
 }

 async function toggle(source: 'mic'|'camera'|'screen') {
  const call=room.current
  if (!call) return
  const participant=call.localParticipant
  const enabled=!view[source]
  setBusy(true)
  setError('')
  try {
   if (source==='mic') await participant.setMicrophoneEnabled(enabled)
   if (source==='camera') await participant.setCameraEnabled(enabled)
   if (source==='screen') await participant.setScreenShareEnabled(enabled)
  } catch {
   if (room.current===call) setError(source==='screen'?'Could not share your screen. Choose a screen or window and grant permission when prompted.':'Check your browser permissions and connected devices, then try again.')
  } finally {
   if (room.current===call) {setBusy(false);setView(snapshot(call))}
  }
 }

 async function copy() {
  try {
   await navigator.clipboard.writeText(new URL(huddleHref(conversation),location.origin).href)
   setNotice('Huddle link copied.')
  } catch {setNotice('Copy the address from your browser to share this huddle.')}
 }

 const inCall=phase==='connected'||phase==='reconnecting'
 return <div className="huddle-page"><NookFrame id="huddle-call" label="Skip to huddle">
  <h1>Huddle</h1>
  <p className="frame-lead">{title}</p>
  {!configured&&<p className="frame-notice">Huddles need a calling service configured by your workspace owner.</p>}
  {configured&&<section aria-label="Call">
   {phase==='ready'&&<div className="frame-actions huddle-controls">
    <button className="frame-primary" onClick={()=>void join(false)}>Join with voice</button>
    <button className="huddle-button" onClick={()=>void join(true)}>Join with video</button>
   </div>}
   {phase==='connecting'&&<p role="status">Connecting to huddle…</p>}
   {inCall&&<>
    <p role="status">{phase==='reconnecting'?'Reconnecting…':view.participants.length===1?'In huddle · Waiting for someone to join':'In huddle · '+view.participants.length+' people'}</p>
    <ul className="huddle-people" aria-label="Participants">{view.participants.map((participant,index)=><li key={participant.identity}>{index===0?'You':participantName(participant)}</li>)}</ul>
    <div className="huddle-media">{view.media.map(media=><MediaTrack key={media.publication.trackSid} media={media}/>)}</div>
    <div className="huddle-controls">
     <button className="huddle-button" disabled={busy||phase!=='connected'} onClick={()=>void toggle('mic')}>{view.mic?'Mute microphone':'Unmute microphone'}</button>
     <button className="huddle-button" disabled={busy||phase!=='connected'} onClick={()=>void toggle('camera')}>{view.camera?'Turn camera off':'Turn camera on'}</button>
     <button className="huddle-button" disabled={busy||phase!=='connected'} onClick={()=>void toggle('screen')}>{view.screen?'Stop sharing':'Share screen'}</button>
     {!view.canPlayAudio&&<button className="huddle-button" onClick={()=>void room.current?.startAudio().catch(()=>setError('Audio could not start. Check the browser’s audio settings.'))}>Play call audio</button>}
     <button className="huddle-button huddle-leave" onClick={leave}>Leave huddle</button>
    </div>
   </>}
   {notice&&<p role="status">{notice}</p>}
   {error&&<p className="frame-notice" role="alert">{error}</p>}
  </section>}
  <nav className="huddle-controls" aria-label="Huddle links">
   <a className="frame-link" href={back}>Back to conversation</a>
   {configured&&phase!=='closed'&&<button className="huddle-button" onClick={()=>void copy()}>Copy huddle link</button>}
  </nav>
 </NookFrame></div>
}
