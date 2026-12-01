import {businessSettings} from '../agent-door/business.server'
import {auditDatabase} from '../audit/database'
import {createAuthHandler,AuthError} from '../base/modules/operator-auth/index.mjs'
import type {AuthHooks,OperatorAuth} from '../base/modules/operator-auth/index.mjs'
// @ts-ignore Product configuration uses the portable Base JavaScript API.
import {authBindings,developmentMail,acceptsRequest,createConfiguredAuth} from './operator-auth-runtime.mjs'
// @ts-ignore Product invitation constraints use the Base JavaScript store.
import {sharedInvitationPreviewAvailable,sharedInvitationRefused} from './shared-invitation-auth.mjs'
import {workspaceBrand as branding} from '../brand/workspace-profile.mjs'
import {fontDocumentResponse} from '../base/font-response'
import {fail} from '../family/team-chat/domain'
import {retimePushDelivery} from '../push/devices'
import type {Context} from './storage/context'
export type Bindings={DB:D1Database;RER_DEMO?:string;RER_BUSINESS_TRUST?:string;RER_OWNER_CLAIM_ISSUER?:string;RER_OWNER_CLAIM_INSTALLATION_ID?:string;RER_OWNER_CLAIM_PUBLIC_KEYS?:string;RER_DEV_ORIGIN?:string;RER_DEV_KEY?:string;RER_DEV_IDENTITY?:string;RER_INSTALLATION_ID?:string;RER_MANAGEMENT_ORIGIN?:string;AUTH_ORIGIN:string;AUTH_LOCAL:string;OWNER_EMAIL:string;SESSION_SECRET:string;SETUP_TOKEN?:string;MAIL_PROVIDER:string;MAIL_FROM?:string;MAIL_RELAY_URL?:string;MAIL_API_KEY?:string;SENDGRID_API_KEY?:string;RESEND_API_KEY?:string;CLOUDFLARE_EMAIL_API_TOKEN?:string;CLOUDFLARE_EMAIL_ACCOUNT_ID?:string}
export {authBindings,developmentMail,acceptsRequest}
export function operatorAuth(bindings:Bindings,audit?:AuthHooks['audit']){return createConfiguredAuth(bindings,branding,businessSettings(bindings as any),audit?{audit}:undefined) as OperatorAuth}

export type BrowserSession={id:string;current:boolean;browser:string|null;os:string|null;location:string|null;method:string;lastSeen:number|null;createdAt:number}

const browsers=[
 [/Edg(?:A|iOS)?\//,'Edge'],
 [/OPR\/|Opera\//,'Opera'],
 [/Firefox\/|FxiOS\//,'Firefox'],
 [/Chrome\/|CriOS\//,'Chrome'],
 [/Safari\//,'Safari'],
] as const
const systems=[
 [/iPhone|iPad|iPod/,'iOS'],
 [/Android/,'Android'],
 [/Windows/,'Windows'],
 [/CrOS/,'ChromeOS'],
 [/Macintosh|Mac OS X/,'macOS'],
 [/Linux/,'Linux'],
] as const

export async function observeBrowserSession(c:Context,request:Request){
 const ua=request.headers.get('user-agent')??''
 if(!ua)return
 const browser=browsers.find(([pattern])=>pattern.test(ua))?.[1]??'Browser'
 const os=systems.find(([pattern])=>pattern.test(ua))?.[1]??'Unknown OS'
 const cf=c.env.AUTH_LOCAL==='true'?undefined:request.cf
 const location=[cf?.region,cf?.country].filter((value):value is string=>typeof value==='string'&&value.length>0&&value.length<=80).join(', ')||null
 const now=Date.now()
 // Keep coarse labels and throttle updates during repeated workspace reads.
 await c.sql(`INSERT INTO nook_browser_sessions(session,browser,os,location,last_seen)
  SELECT ?,?,?,?,? WHERE ${c.fence}
  ON CONFLICT(session) DO UPDATE SET browser=excluded.browser,os=excluded.os,location=excluded.location,last_seen=excluded.last_seen
  WHERE nook_browser_sessions.last_seen<=excluded.last_seen-300000`,c.session.id,browser,os,location,now,...c.credentials).run()
}

export async function browserSessions(c:Context):Promise<{sessions:BrowserSession[]}>{
 const rows=await c.rows<Omit<BrowserSession,'current'>&{current:number}>(`SELECT s.id,s.id=? AS current,b.browser,b.os,b.location,b.last_seen AS lastSeen,s.created_at AS createdAt,
  CASE s.kind WHEN 'oidc' THEN 'Single sign-on' WHEN 'password' THEN 'Password' WHEN 'dev' THEN 'Local development'
   WHEN 'review' THEN 'Review link' ELSE CASE t.kind WHEN 'magic' THEN 'Email link' WHEN 'invite' THEN 'Email invitation' ELSE 'Workspace sign-in' END END AS method
  FROM oa_sessions s LEFT JOIN nook_browser_sessions b ON b.session=s.id LEFT JOIN oa_tokens t ON t.id=s.source_token_id
  WHERE s.operator_id=? AND s.operator_version=? AND s.revoked_at IS NULL AND s.expires_at>?
  AND (s.kind<>'oidc' OR EXISTS(SELECT 1 FROM oa_provider_sessions p JOIN oa_auth_settings a ON a.singleton=1 AND a.idp_sign_in=1 AND a.generation=p.generation WHERE p.session_id=s.id))
  ORDER BY current DESC,COALESCE(b.last_seen,s.created_at) DESC,s.id`,[...c.credentials,Date.now()])
 return {sessions:rows.map(row=>({...row,current:!!row.current}))}
}

export async function revokeOtherBrowserSessions(c:Context,input:Record<string,unknown>){
 const id=typeof input.id==='string'&&/^[\w-]{1,80}$/.test(input.id)?input.id:null
 if(Object.keys(input).length!==1||!(id||input.others===true))fail(400,'Choose a session or all other sessions')
 if(id===c.session.id)fail(400,'Use Sign out for this browser')
 if(id&&!await c.one('SELECT 1 FROM oa_sessions WHERE operator_id=? AND id=?',[c.uid,id]))fail(404,'Session unavailable')
 const now=Date.now()
 const scope='operator_id=? AND operator_version=? AND id<>? AND (? IS NULL OR id=?)'
 const target=[c.uid,c.session.operator.version,c.session.id,id,id]
 // The existing session trigger deletes subscriptions and cancels queued push
 // in this same transaction. Also remove presence from unsubscribed browsers.
 await c.batch([
  c.sql(`UPDATE oa_sessions SET revoked_at=? WHERE ${scope} AND revoked_at IS NULL AND expires_at>?`,now,...target,now),
  c.sql(`DELETE FROM nook_push_presence WHERE user=? AND session IN (SELECT id FROM oa_sessions WHERE ${scope} AND revoked_at IS NOT NULL)`,c.uid,...target),
  retimePushDelivery(c,now),
 ])
 await c.hint()
 return browserSessions(c)
}

export async function authRoute(env:Bindings,request:Request,audit?:AuthHooks['audit']){
 try{
  if(new URL(request.url).pathname==='/auth/bootstrap'){
   // Signed admission is permanent. Refuse legacy bootstrap before its rate-limit writes.
   if(await env.DB.prepare('SELECT singleton FROM oc_owner_claims WHERE singleton=1').first())return Response.json({error:'already_initialized'},{status:409,headers:{'Cache-Control':'no-store'}})
  }
  const session=await operatorAuth(env).getSession(request)
  const audited={...env,DB:auditDatabase(env.DB,session?.operatorId??null)}
  const auth=operatorAuth(audited,audit)
  return fontDocumentResponse(await createAuthHandler({
   ...auth,
   async previewLink(request,token){
    const preview=await auth.previewLink(request,token)
    if(preview?.kind==='invite'&&token&&!await sharedInvitationPreviewAvailable(env,token))return null
    return preview
   },
   async confirmLink(request,input){
    try{return await auth.confirmLink(request,input)}catch(error){
     if(sharedInvitationRefused(error))throw new AuthError('invalid_or_expired',400)
     throw error
    }
   },
  })(request))
 }catch(error){return Response.json({error:error instanceof AuthError?error.code:'auth_unavailable'},{status:error instanceof AuthError?error.status:503,headers:{'Cache-Control':'no-store'}})}
}
