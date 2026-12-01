import {constantEqual} from '../base/modules/operator-auth/crypto.mjs'

const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const encoder=new TextEncoder()

async function keyMaterial(secret,purpose,identity) {
 const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign'])
 return new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(`nook-totp:${purpose}\0${identity}`)))
}

// Each pending session gets its own setup key, stable across page reloads.
export async function enrollmentKey(secret,sessionId) {
 return (await keyMaterial(secret,'enroll',sessionId)).slice(0,20)
}

export function encodeSetupKey(bytes) {
 let bits=0,value=0,result=''
 for(const byte of bytes) {
  value=(value<<8)|byte
  bits+=8
  while(bits>=5) {
   bits-=5
   result+=alphabet[(value>>>bits)&31]
  }
 }
 if(bits)result+=alphabet[(value<<(5-bits))&31]
 return result
}

async function encryptionKey(secret,operatorId) {
 return crypto.subtle.importKey('raw',await keyMaterial(secret,'storage',operatorId),'AES-GCM',false,['encrypt','decrypt'])
}

export async function sealKey(secret,operatorId,bytes) {
 const iv=crypto.getRandomValues(new Uint8Array(12))
 const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv},await encryptionKey(secret,operatorId),bytes)
 return btoa(String.fromCharCode(...iv,...new Uint8Array(sealed)))
}

export async function unsealKey(secret,operatorId,value) {
 const bytes=Uint8Array.from(atob(value),char=>char.charCodeAt(0))
 return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},await encryptionKey(secret,operatorId),bytes.slice(12)))
}

// RFC 6238 with SHA-1, six digits, and one clock step of skew on either side.
export async function matchingStep(bytes,code,now) {
 if(!/^\d{6}$/.test(code))return null
 const key=await crypto.subtle.importKey('raw',bytes,{name:'HMAC',hash:'SHA-1'},false,['sign'])
 const current=Math.floor(now/30_000)
 for(const step of [current,current-1,current+1]) {
  if(step<0)continue
  const counter=new DataView(new ArrayBuffer(8))
  counter.setBigUint64(0,BigInt(step))
  const digest=new DataView(await crypto.subtle.sign('HMAC',key,counter))
  const offset=digest.getUint8(19)&15
  const number=(digest.getUint32(offset)&0x7fffffff)%1_000_000
  if(constantEqual(String(number).padStart(6,'0'),code))return step
 }
 return null
}
