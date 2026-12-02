import {workspaceName} from '../agent-door/business.server'
import {lobbyResponse} from '../base/lobby'
import {identity} from '../identity'
import type {Bindings} from '../platform/operator-auth.server'

export async function workspaceLobby(request:Request,env:Bindings){
 const response=await lobbyResponse(request,env,identity)
 if(!response?.ok||!response.body||!response.headers.get('content-type')?.includes('text/html'))return response
 const name=await workspaceName(env)
 // Base uses the software name for both the lockup and its open-source credit.
 return new HTMLRewriter()
  .on('h1 [data-rer-name]',{element(element){element.setInnerContent(name)}})
  .on('html[data-state="claimed"] title',{element(element){element.setInnerContent(name)}})
  .on('html[data-state="unclaimed"] title',{element(element){element.setInnerContent(`Finish setup · ${name}`)}})
  .on('html[data-state="unclaimed"] .line',{element(element){element.setInnerContent('This workspace is waiting for its owner.')}})
  .transform(response)
}

export async function workspaceManifest(request:Request,env:Bindings){
 const headers={'Content-Type':'application/manifest+json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}
 if(request.method!=='GET'&&request.method!=='HEAD'){
  return new Response(null,{status:405,headers:{...headers,Allow:'GET, HEAD'}})
 }
 if(request.method==='HEAD')return new Response(null,{headers})
 const name=await workspaceName(env)
 return Response.json({
  id:'/app',name,short_name:name,start_url:'/app',scope:'/',display:'standalone',
  background_color:'#fffaf7',theme_color:'#f2b0a5',
  icons:[192,512].map(size=>({src:`/icons/nook-${size}.png`,sizes:`${size}x${size}`,type:'image/png',purpose:'any'})),
 },{headers})
}
