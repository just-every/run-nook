import {businessSettings} from '../agent-door/business.server'
import {auditDatabase} from '../audit/database'
import {createAuthHandler,AuthError} from '../base/modules/operator-auth/index.mjs'
// @ts-ignore Product configuration uses the portable Base JavaScript API.
import {authBindings,developmentMail,acceptsRequest,createConfiguredAuth,authConfig} from './operator-auth-runtime.mjs'
// @ts-ignore Base provides the same cookie configuration and redirect validation as email sign-in.
import {configure} from '../base/modules/operator-auth/config.mjs'
// @ts-ignore Base provides redirect validation for native sign-in forms.
import {safeReturnTo} from '../base/modules/operator-auth/policy.mjs'
import {fail} from '../family/team-chat/domain'
import {factorPath,factorRequired,pendingFactor} from './member-factor.server.mjs'
import {factorLocation,factorRedirect,factorRoute} from './member-factor-page.server'
import type {OperatorAuth,Session} from '../base/modules/operator-auth/index.mjs'
import branding from '../branding.json'
import {fontDocumentResponse} from '../base/font-response'
export type Bindings={DB:D1Database;RER_DEMO?:string;RER_BUSINESS_TRUST?:string;RER_OWNER_CLAIM_ISSUER?:string;RER_OWNER_CLAIM_INSTALLATION_ID?:string;RER_OWNER_CLAIM_PUBLIC_KEYS?:string;RER_DEV_ORIGIN?:string;RER_DEV_KEY?:string;RER_DEV_IDENTITY?:string;RER_INSTALLATION_ID?:string;RER_MANAGEMENT_ORIGIN?:string;AUTH_ORIGIN:string;AUTH_LOCAL:string;OWNER_EMAIL:string;SESSION_SECRET:string;SETUP_TOKEN?:string;MAIL_PROVIDER:string;MAIL_FROM?:string;MAIL_RELAY_URL?:string;MAIL_API_KEY?:string;SENDGRID_API_KEY?:string;RESEND_API_KEY?:string;CLOUDFLARE_EMAIL_API_TOKEN?:string;CLOUDFLARE_EMAIL_ACCOUNT_ID?:string}
export {authBindings,developmentMail,acceptsRequest}
function baseAuth(bindings:Bindings,audited=bindings){
 return createConfiguredAuth(audited,branding,businessSettings(bindings as any),{
  async afterConfirm({operator,session,returnTo}: {operator:Session['operator'];session:Session;returnTo:string}){
   if(await pendingFactor(bindings.DB,{...session,operator,operatorId:operator.id}))return {returnTo:factorLocation(returnTo)}
  },
 }) as OperatorAuth
}
async function sessionState(env:Bindings,request:Request,auth=baseAuth(env)){
 const session=await auth.getSession(request)
 return {session,pending:session?await pendingFactor(env.DB,session):null}
}
export function operatorAuth(bindings:Bindings){
 const auth=baseAuth(bindings)
 return {...auth,async getSession(request:Request){
  const {session,pending}=await sessionState(bindings,request,auth)
  return pending?null:session
 }}
}
export async function productSession(env:Bindings,request:Request){
 const {session,pending}=await sessionState(env,request)
 if(pending)fail(401,factorRequired)
 return session
}
export async function pendingSignIn(env:Bindings,request:Request){
 if(!request.headers.has('cookie')||!['GET','HEAD'].includes(request.method))return null
 if(!(await sessionState(env,request)).pending)return null
 return factorRedirect(factorLocation(safeReturnTo(new URL(request.url).searchParams.get('returnTo'))))
}
const pendingAuthDoors=new Set(['/auth/magic-link','/auth/confirm','/auth/signout'])
export async function authRoute(env:Bindings,request:Request){
 try{
  const path=new URL(request.url).pathname
  if(path==='/auth/bootstrap'){
   // Signed admission is permanent. Refuse legacy bootstrap before its rate-limit writes.
   if(await env.DB.prepare('SELECT singleton FROM oc_owner_claims WHERE singleton=1').first())return Response.json({error:'already_initialized'},{status:409,headers:{'Cache-Control':'no-store'}})
  }
  const auth=baseAuth(env),{session,pending}=await sessionState(env,request,auth)
  if(path===factorPath)return await factorRoute(env.DB,configure(authConfig(env,branding)),auth,request,session,pending,safeReturnTo)
  if(pending&&!pendingAuthDoors.has(path))throw new AuthError(factorRequired,401)
  const audited={...env,DB:auditDatabase(env.DB,session?.operatorId??null)}
  return fontDocumentResponse(await createAuthHandler(baseAuth(env,audited))(request))
 }catch(error){return Response.json({error:error instanceof AuthError?error.code:'auth_unavailable'},{status:error instanceof AuthError?error.status:503,headers:{'Cache-Control':'no-store'}})}
}
