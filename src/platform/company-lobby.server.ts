import {setupState, type SetupState} from '../base/setup-state'
import {themeFrame} from '../base/theme-frame'
import {theme} from '../theme'
import {companyBrand} from './company-setup.server'

const escape=(value:string)=>value.replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]!))

export async function companyLobby(request:Request,db:D1Database,signedIn:()=>Promise<boolean>):Promise<Response> {
 const headers={'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff','x-rer-document':'lobby'}
 if(request.method!=='GET'&&request.method!=='HEAD')return new Response(null,{status:405,headers:{...headers,allow:'GET, HEAD'}})
 const {name,contact}=companyBrand
 const email=contact?.email
 const website=contact?.website&&URL.canParse(contact.website)?new URL(contact.website):undefined
 const contactLinks=[
  email&&`<a href="mailto:${encodeURIComponent(email).replace('%40','@')}">Email ${escape(name)}</a>`,
  website&&['https:','http:'].includes(website.protocol)&&!website.username&&!website.password&&
   `<a href="${escape(website.href)}">Visit the company website</a>`,
 ].filter(Boolean)
 let state:SetupState,member:boolean
 try {
  state=await setupState(db)
  member=state==='claimed'&&await signedIn()
 }catch{return Response.json({error:'setup_unavailable'},{status:503,headers})}
 const action=state==='unclaimed'
  ? {href:'/setup',label:'Finish setup',line:'This workspace is waiting for its owner.'}
  : member
   ? {href:'/app',label:'Open workspace',line:'Continue to your team workspace.'}
   : {href:'/signin',label:'Sign in',line:'This is an invitation-only team workspace. Sign in if you’ve been invited.'}
 const frame=await themeFrame({...theme,productName:undefined})
 const body=`<!doctype html><html lang="en"${frame.htmlClass}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(name)} · Nook</title>${frame.head}</head>
 <body><main><h1 data-rer-name>${escape(name)}</h1><p>${action.line}</p>
 <p><a href="${action.href}">${action.label}</a></p>
 ${contactLinks.length?`<p>${contactLinks.join(' · ')}</p>`:''}</main></body></html>`
 return new Response(request.method==='HEAD'?null:body,{headers:{...headers,'content-type':'text/html; charset=utf-8','content-security-policy':`default-src 'none'; ${frame.policy}; base-uri 'none'; frame-ancestors 'none'`}})
}
