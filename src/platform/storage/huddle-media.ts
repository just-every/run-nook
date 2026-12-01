import {Buffer} from 'node:buffer'
import {fail} from '../../family/team-chat/domain'
import {huddleCapacity,huddleTicketSeconds} from '../../family/team-chat/huddles'

export type HuddleMediaBindings = {
 LIVEKIT_URL?: string
 LIVEKIT_API_KEY?: string
 LIVEKIT_API_SECRET?: string
 AUTH_LOCAL?: string
}
type Grant = {roomCreate?:boolean;roomList?:boolean;roomAdmin?:boolean;roomJoin?:boolean;room?:string;canPublish?:boolean;canSubscribe?:boolean;canPublishData?:boolean;canPublishSources?:string[]}
const unavailable = () => fail(503,'The calling service could not be reached. Check your connection or ask your workspace owner.')

export function huddleMedia(env: HuddleMediaBindings) {
 const {LIVEKIT_URL:url,LIVEKIT_API_KEY:key,LIVEKIT_API_SECRET:secret} = env
 if (!url || !key || !secret || secret.length < 32) return null
 let endpoint: URL
 try { endpoint = new URL(url) } catch { return null }
 const loopback = env.AUTH_LOCAL === 'true' && ['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname)
 if (endpoint.protocol !== 'https:' && !(loopback && endpoint.protocol === 'http:')) return null
 if (endpoint.username || endpoint.password || endpoint.pathname !== '/' || endpoint.search || endpoint.hash) return null

 const encoder = new TextEncoder()
 async function token(video: Grant, identity?: string, name?: string) {
  const now = Math.floor(Date.now() / 1000)
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const claims = encode({iss:key,sub:identity,name,nbf:now-5,exp:now+huddleTicketSeconds,video})
  const payload = encode({alg:'HS256',typ:'JWT'}) + '.' + claims
  const signingKey = await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign'])
  return payload + '.' + Buffer.from(await crypto.subtle.sign('HMAC',signingKey,encoder.encode(payload))).toString('base64url')
 }
 function ticket(room: string, identity: string, name?: string) {
  return token({roomJoin:true,room,canPublish:true,canSubscribe:true,canPublishData:false,canPublishSources:['microphone','camera','screen_share','screen_share_audio']},identity,name)
 }
 async function request(path: string, bearer: string, body?: object) {
  try {
   return await fetch(new URL(path,endpoint),{
    method:body === undefined ? 'GET' : 'POST',
    headers:{Authorization:'Bearer '+bearer,...(body === undefined ? {} : {'Content-Type':'application/json'})},
    body:body === undefined ? undefined : JSON.stringify(body),redirect:'manual',signal:AbortSignal.timeout(4000),
   })
  } catch { return unavailable() }
 }
 async function twirp<T>(method: string, grant: Grant, body: object, missing?: T): Promise<T> {
  const response = await request('/twirp/livekit.RoomService/'+method,await token(grant),body)
  if (response.status === 404 && missing !== undefined) return missing
  if (!response.ok) return unavailable()
  try { return await response.json() as T } catch { return unavailable() }
 }
 return {
  url:endpoint.origin.replace(/^http/,'ws'),
  ticket,
  async create(room: string) {
   // A self-hosted LiveKit token may be reused while valid (including tokens
   // LiveKit refreshed during a call). Deleting a room must make that name dead.
   const probe = await request('/rtc/validate',await ticket(room,crypto.randomUUID()))
   if (probe.status !== 404 || !(await probe.text()).includes('requested room does not exist')) {
    fail(503,'The calling service needs room auto-creation disabled. Ask your workspace owner.')
   }
   await twirp('CreateRoom',{roomCreate:true},{name:room,maxParticipants:huddleCapacity,emptyTimeout:45,departureTimeout:20})
  },
  async exists(room: string) {
   const result = await twirp<{rooms?:{name:string}[]}>('ListRooms',{roomList:true},{names:[room]})
   return result.rooms?.some(item => item.name === room) ?? false
  },
  async participants(room: string) {
   const result = await twirp<{participants?:{identity:string}[]}>('ListParticipants',{room,roomAdmin:true},{room},{})
   return new Set(result.participants?.map(item => item.identity))
  },
  async close(room: string) {
   await twirp('DeleteRoom',{roomCreate:true},{room},null)
  },
 }
}
export type HuddleMedia = NonNullable<ReturnType<typeof huddleMedia>>
