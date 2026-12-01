import {createAgentDoor,type Trust} from '../base/modules/agent-door/index.ts'
import {verifyJws} from '../base/modules/agent-door/credentials.ts'
import {error} from '../base/modules/agent-door/errors.ts'
import {authBindings} from '../platform/operator-auth.server'
import type {StorageBindings} from '../platform/storage/context'
import {nativePeople} from './people.server'
import {nookTools} from './registry.server'
import {nookResources} from './resources.server'
export const capabilities=['tools','policy','pause','audit','idempotency','resources'] as const
export const notTools=[
 {clauses:['NOOK-006', 'NOOK-041', 'NOOK-042', 'NOOK-043', 'NOOK-044', 'NOOK-045', 'NOOK-046', 'NOOK-077', 'NOOK-103', 'NOOK-076', 'NOOK-131'],reason:'import-door' as const},
 {clauses:['NOOK-021', 'NOOK-074', 'NOOK-078', 'NOOK-097', 'NOOK-136', 'NOOK-138', 'NOOK-133'],reason:'device' as const},
 {clauses:['NOOK-104', 'NOOK-127', 'NOOK-128', 'NOOK-129', 'DOCS-001', 'NOOK-107', 'NOOK-052'],reason:'screen' as const},
 {clauses:['NOOK-088', 'NOOK-090', 'NOOK-106'],reason:'connector' as const},
 {clauses:['NOOK-008', 'NOOK-050', 'NOOK-098', 'NOOK-109', 'NOOK-126', 'NOOK-132', 'NOOK-134'],reason:'installation' as const},
]

function trust(env:StorageBindings):Trust|null{
 const {RER_OWNER_CLAIM_ISSUER:issuer,RER_OWNER_CLAIM_INSTALLATION_ID:installationId,RER_OWNER_CLAIM_PUBLIC_KEYS:publicKeys}=env
 if(!issuer&&!installationId&&!publicKeys)return null
 if(!issuer||!installationId||!publicKeys)throw new Error('Incomplete agent door trust')
 return {issuer,installationId,appOrigin:env.AUTH_ORIGIN,publicKeys:JSON.parse(publicKeys)}
}
export function nookAgentDoor(bindings:StorageBindings){
 const env={...bindings,...authBindings(bindings)}
 const pairing=trust(env)
 const door=createAgentDoor({seed:'nook',name:'Nook',specialist:'conversation-clerk',db:env.DB,origin:env.AUTH_ORIGIN,trust:pairing,capabilities,people:nativePeople(env),tools:nookTools(env),resources:nookResources(env),notTools})
 return {...door,async handle(request:Request){
  if(pairing&&request.method==='POST'&&new URL(request.url).pathname==='/api/rer/agent-policy'){
   const body=await request.clone().json().catch(()=>null) as {policy?:unknown}|null
   if(typeof body?.policy==='string'){
    const envelope=await verifyJws(body.policy,'rer-agent-policy+jwt',pairing.publicKeys)
    if(envelope?.iss===pairing.issuer&&envelope.aud===pairing.appOrigin&&envelope.sub===pairing.installationId&&typeof envelope.business==='string'){
     // Business settings establish the installation's company independently of its agent policy.
     const binding=await bindings.DB.prepare("SELECT json_extract(document,'$.business') AS business FROM bs_settings WHERE singleton=1 AND stopped=0").first<{business:string|null}>()
     if(binding?.business!==envelope.business)return error('policy_stale',409)
    }
   }
  }
  return door.handle(request)
 }}
}
