import {fail,Fault} from '../../family/team-chat/domain'
import {huddleCapacity,huddleTicketSeconds} from '../../family/team-chat/huddles'
import {channelWritable} from '../../team/channel-policy'
import {authFence,authority,memberFence,type Context,type StorageBindings} from './context'
import {huddleMedia,type HuddleMedia} from './huddle-media'

const checkInterval = 3000
const roomLookupInterval = 30_000
const headers = {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}
type Caller = {conversation:string;session:string;user:string;version:number}
type Admission = Caller & {identity:string;expires:number}
type Room = {name:string;admissions:Admission[];nextLookup:number;closing?:boolean}
type State = {room:Room|null}

export function huddleConversation(value: unknown) {
 if (typeof value !== 'string' || !value || value.length > 128 || /[\s/\\?#]/.test(value)) fail(400,'Choose a conversation for the huddle.')
 return value as string
}

export async function huddleScope(c: Context, id: string) {
 const scope = await c.one<{title:string;open:number}>(`
  SELECT CASE WHEN kind='dm' THEN COALESCE((
   SELECT group_concat(name, ', ') FROM (
    SELECT a.name FROM nook_dm_roster r JOIN nook_actor_history a ON a.id=r.user
    WHERE r.conversation=cv.id AND r.user<>? ORDER BY a.id
   )
  ), cv.name) ELSE '#' || cv.name END AS title, ${channelWritable('cv.id')} AS open
  FROM nook_conversations cv WHERE id=?`,[c.uid,id],id)
 if (!scope?.open) return fail(409,'Huddles are unavailable in read-only conversations.')
 return {title:scope.title,configured:!!huddleMedia(c.env)}
}

export async function joinHuddle(c: Context, id: string) {
 if (!(await huddleScope(c,id)).configured) return fail(503,'Huddles need a calling service configured by your workspace owner.')
 const hub = c.env.CHAT_HUB
 return hub.get(hub.idFromName('huddle:'+id)).fetch('https://hub/huddle',{
  method:'POST',body:JSON.stringify({conversation:id,session:c.session.id,user:c.uid,version:c.session.operator.version}),
 })
}

// Each huddle uses its own ChatHub instance. Only the short-lived room and
// signed-in sessions admitted to it are stored, with no media or bearer tokens.
export class Huddles {
 constructor(private state: DurableObjectState, private env: StorageBindings) {}

 private async allowed(caller: Caller) {
  return this.env.DB.prepare(`
   SELECT display_name FROM oa_operators WHERE id=? AND ${authority} AND ${authFence}
    AND ${memberFence} AND ${channelWritable('?')}`)
   .bind(caller.user,caller.session,caller.user,caller.version,caller.conversation,caller.user,caller.conversation)
   .first<{display_name:string}>()
 }
 private async save(room: Room|null) {
  await this.state.storage.put<State>('huddle',{room})
 }
 private async checkSoon() {
  const at=Date.now()+checkInterval,scheduled=await this.state.storage.getAlarm()
  if (scheduled===null||scheduled>at) await this.state.storage.setAlarm(at)
 }
 private async close(media: HuddleMedia, room: Room) {
  // Keep the old name fenced even if LiveKit is temporarily unreachable.
  await this.save({...room,closing:true})
  await media.close(room.name)
  await this.save(null)
 }
 private async reconcile(media: HuddleMedia, room: Room, checkRoom=false) {
  if (room.closing || (await Promise.all(room.admissions.map(admission => this.allowed(admission)))).some(caller => !caller)) {
   await this.close(media,room)
   return null
  }
  if (checkRoom || Date.now() >= room.nextLookup) {
   if (!await media.exists(room.name)) {
    await this.save(null)
    return null
   }
   room.nextLookup = Date.now()+roomLookupInterval
   await this.save(room)
  }
  return room
 }
 async alarm() {
  const stored = await this.state.storage.get<State>('huddle')
  if (!stored) return false
  await this.state.blockConcurrencyWhile(async () => {
   const room = (await this.state.storage.get<State>('huddle'))?.room
   if (!room) return
   // Arm before outgoing calls so a failed pass cannot strand a live room.
   await this.checkSoon()
   const media = huddleMedia(this.env)
   if (!media) return
   try {
    if (!await this.reconcile(media,room)) await this.state.storage.deleteAlarm()
   } catch {
    console.error('Huddle access reconciliation failed')
   }
  })
  return true
 }
 fetch(request: Request) {
  return this.state.blockConcurrencyWhile(async () => {
   try {
    const caller = await request.json<Caller>()
    const media = huddleMedia(this.env)
    if (!media) return fail(503,'Huddles need a calling service configured by your workspace owner.')
    if (!await this.allowed(caller)) return fail(403,'Conversation access denied')
    const saved = (await this.state.storage.get<State>('huddle'))?.room
    let room = saved ? await this.reconcile(media,saved,true) : null
    const previous = room?.admissions.find(admission => admission.user === caller.user)
    if (room && (previous ? previous.session !== caller.session : room.admissions.length >= huddleCapacity)) {
     const connected = await media.participants(room.name)
     // An expired reservation can be replaced only in a fresh room. Keep old
     // admissions accountable while their room still exists.
     const candidates = previous ? [previous] : room.admissions
     if (!candidates.some(admission => admission.expires <= Date.now() && !connected.has(admission.identity))) {
      return fail(409,previous ? 'You already have a seat in this huddle on another session.' : 'This huddle is full (2 of 2).')
     }
     await this.close(media,room)
     room = null
    }
    const current = await this.allowed(caller)
    if (!current) return fail(403,'Conversation access denied')
    if (!room) {
     room = {name:'nook-'+crypto.randomUUID(),admissions:[],nextLookup:Date.now()+roomLookupInterval}
     await media.create(room.name)
    }
    const identity = room.admissions.find(admission => admission.user === caller.user)?.identity ?? crypto.randomUUID()
    const admission = {...caller,identity,expires:Date.now()+huddleTicketSeconds*1000}
    room.admissions = [...room.admissions.filter(item => item.user !== caller.user),admission]
    await this.save(room)
    await this.checkSoon()
    // The room is tracked before a browser can receive credentials, including
    // when the HTTP response is lost or membership changes during creation.
    if (!await this.allowed(caller)) {
     await this.close(media,room)
     return fail(403,'Conversation access denied')
    }
    return Response.json({url:media.url,token:await media.ticket(room.name,identity,current.display_name)},{headers})
   } catch (error) {
    if (error instanceof Fault) return Response.json({error:error.message},{status:error.status,headers})
    console.error('Huddle admission failed')
    return Response.json({error:'The huddle could not start. Try again.'},{status:503,headers})
   }
  })
 }
}
