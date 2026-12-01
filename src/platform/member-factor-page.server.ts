import {AuthError} from '../base/modules/operator-auth/index.mjs'
// @ts-ignore Base provides this portable HTTP helper.
import {escapeHtml,requirePost,securityHeaders} from '../base/modules/operator-auth/http.mjs'
// @ts-ignore Base provides bounded parsing for native sign-in forms.
import {readInput} from '../base/modules/operator-auth/input.mjs'
import {themeFrame} from '../base/theme-frame'
import {fontHead} from '../base/font-head'
import {theme} from '../theme'
import {completeFactor,factorPath,pendingFactor,type PendingFactor} from './member-factor.server.mjs'
import {encodeSetupKey,enrollmentKey} from './totp.mjs'
import type {OperatorAuth,Session} from '../base/modules/operator-auth/index.mjs'

type FactorConfig={origin:string;local:boolean;SESSION_SECRET:string}

export function factorLocation(returnTo?:string) {
 return returnTo&&returnTo!=='/app'?factorPath+'?'+new URLSearchParams({returnTo}):factorPath
}

export function factorRedirect(location:string,cookie?:string,status=303) {
 return new Response(null,{status,headers:{...securityHeaders(),Location:location,...(cookie?{'Set-Cookie':cookie}:{})}})
}

async function factorPage(request:Request,config:FactorConfig,session:Session,pending:PendingFactor,returnTo:string,error?:AuthError) {
 const frame=await themeFrame(theme)
 const setupKey=pending.sealedKey?null:encodeSetupKey(await enrollmentKey(config.SESSION_SECRET,session.id))
 const title=setupKey?'Set up your authenticator app':'Enter your authenticator code'
 const instructions=setupKey
  ?`<p>Add a new time-based account named Nook in your authenticator app. Enter this setup key, then type the six-digit code the app shows.</p><p><code id="authenticator-setup-key">${setupKey}</code></p>`
  :'<p>Open your authenticator app and enter the six-digit code for Nook.</p>'
 const message=error?.code==='authenticator_locked'?'Too many attempts. Wait 15 minutes before trying again.'
  :error?.code==='authenticator_changed'?'Your sign-in changed. Reload this page and try again.'
   :error?'That code is invalid or has already been used. Try the next code from your app.':''
 const body=`<!doctype html><html lang="en"${frame.htmlClass}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>${fontHead}${frame.head}</head><body><main>${frame.brand}<h1>${title}</h1>${instructions}${message?`<p role="alert">${message}</p>`:''}
  <form method="post" action="${factorPath}">
   <input type="hidden" name="returnTo" value="${escapeHtml(returnTo)}">
   <label>Six-digit code <input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label>
   <button type="submit">${setupKey?'Verify and finish setup':'Verify and sign in'}</button>
  </form>
  <form method="post" action="${factorPath}"><p><button type="submit" name="action" value="signout">Sign out</button></p></form>
 </main></body></html>`
 const headers=securityHeaders()
 return new Response(request.method==='HEAD'?null:body,{status:error?.status??200,headers:{
  ...headers,'Content-Security-Policy':headers['Content-Security-Policy']+'; '+frame.policy,
  // Match the Base confirmation form so browsers send Origin on native POSTs.
  'Referrer-Policy':'strict-origin','Content-Type':'text/html; charset=utf-8',
 }})
}

export async function factorRoute(db:D1Database,config:FactorConfig,auth:OperatorAuth,request:Request,
 session:Session|null,pending:PendingFactor|null,safeReturnTo:(value:unknown)=>string) {
 const url=new URL(request.url)
 if(!session)return factorRedirect('/signin')
 if(request.method==='GET'||request.method==='HEAD') {
  const returnTo=safeReturnTo(url.searchParams.get('returnTo'))
  return pending?factorPage(request,config,session,pending,returnTo):factorRedirect(returnTo)
 }
 requirePost(request,config)
 const input=await readInput(request)
 if(input.action==='signout')return factorRedirect('/signin',(await auth.signOut(request)).cookie)
 const returnTo=safeReturnTo(input.returnTo)
 if(!pending)return factorRedirect(returnTo)
 try {
  const cookie=await completeFactor(db,config,session,pending,typeof input.code==='string'?input.code.trim():'')
  return factorRedirect(returnTo,cookie)
 } catch(error) {
  if(!(error instanceof AuthError))throw error
  const current=await pendingFactor(db,session)
  return current?factorPage(request,config,session,current,returnTo,error):factorRedirect(returnTo)
 }
}
