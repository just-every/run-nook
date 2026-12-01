import {workspaceBrand as branding} from '../brand/workspace-profile.mjs'
import {AuthError} from '../base/modules/operator-auth/index.mjs'
// @ts-ignore The shared native auth document and request guards are JavaScript.
import {escapeHtml,requirePost} from '../base/modules/operator-auth/http.mjs'
// @ts-ignore Base's bounded, duplicate-rejecting form reader.
import {readInput,readParameters} from '../base/modules/operator-auth/input.mjs'
// @ts-ignore Base's auth document frame.
import {pageResponse} from '../base/modules/operator-auth/page.mjs'
// @ts-ignore Base's upload handling for requests refused before parsing.
import {rejectedResponse} from '../base/modules/operator-auth/rejected-response.mjs'
// @ts-ignore Product configuration and issuance use the portable Base store.
import {issueSharedInvitation} from '../platform/shared-invitation-auth.mjs'
// @ts-ignore Product auth configuration is shared with sign-in.
import {authConfig} from '../platform/operator-auth-runtime.mjs'
// @ts-ignore Base validates and frames native auth presentation.
import {configureBranding} from '../base/modules/operator-auth/branding.mjs'
import type {Bindings} from '../platform/operator-auth.server'
import {fontDocumentResponse} from '../base/font-response'
import {liveInvitationLink} from './invitations.server'

export async function joinRoute(env:Bindings,request:Request){
 const config=authConfig(env,branding),presentation=configureBranding(config.branding)
 const render=async (heading:string,content:string,status=200,referrer?:string)=>
  (await fontDocumentResponse(await pageResponse({branding:presentation,heading,content,status,method:request.method,referrer})))!
 const unavailable=()=>render('Invitation link unavailable','<p>This link may have expired, reached its use limit, or been revoked. Ask a workspace owner for a new link.</p><a class="action" href="/signin">Sign in</a>',410)
 const form=(id:string,code:string,error?:string,status=200)=>render('Join this workspace',`
  <p>Confirm your email address to join as a member and get access to the default channels.</p>
  ${error?`<p class="notice" role="alert">${escapeHtml(error)}</p>`:''}
  <form method="post" action="/join">
   <input type="hidden" name="id" value="${escapeHtml(id)}"><input type="hidden" name="code" value="${escapeHtml(code)}">
   <label for="name">Name</label><input id="name" name="name" autocomplete="name" required maxlength="120">
   <label for="email">Work email</label><input id="email" name="email" type="email" autocomplete="email" required maxlength="254">
   <button type="submit">Send confirmation email</button>
  </form><p class="secondary-link"><a href="/signin">Already a member? Sign in</a></p>`, status, 'strict-origin')
 let credentials:{id:string;code:string}|undefined
 try {
  const url=new URL(request.url)
  if(request.method==='POST')requirePost(request,config)
  else if(!['GET','HEAD'].includes(request.method))throw new AuthError('method_not_allowed',405)
  const input=request.method==='POST'?await readInput(request):readParameters(url.searchParams)
  const link=await liveInvitationLink(env,input.id,input.code)
  if(!link)return unavailable()
  credentials={id:link.id,code:input.code}
  if(request.method!=='POST')return form(credentials.id,credentials.code)
  await issueSharedInvitation(env,request,link,input)
  return render('Check your email','<p>If this address can join, you’ll receive a confirmation link. Open it and select Confirm to join.</p><p class="secondary-link"><a href="/signin">Already a member? Sign in</a></p>',202)
 } catch(error) {
  if(error instanceof AuthError&&credentials){
   const messages:Record<string,string>={invalid_email:'Enter a valid work email address.',invalid_display_name:'Enter a name between 1 and 120 characters.',provider_required:'This address requires a sign-in provider. Ask a workspace owner for help joining.',rate_limited:'Too many requests. Wait a few minutes before trying again.'}
   return form(credentials.id,credentials.code,messages[error.code]??'The confirmation email could not be sent. Try again.',error.status)
  }
  const status=error instanceof AuthError?error.status:503
  return rejectedResponse(request,await render('Unable to open invitation','<p>Open the invitation again or ask a workspace owner for a new link.</p>',status))
 }
}
