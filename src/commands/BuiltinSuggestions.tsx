import {useEffect,useState} from 'react'
import {api} from '../chat/api'
import {builtins,type AppCommand} from './catalog'

type Props={body:string;conversation:string;signal:AbortSignal;onChoose:(value:string)=>void}
export function BuiltinSuggestions(props:Props){
 if(!/^\/[a-z0-9_-]*$/i.test(props.body))return null
 return <Suggestions key={props.conversation} {...props}/>
}
function Suggestions({body,conversation,signal,onChoose}:Props){
 const [apps,setApps]=useState<AppCommand[]>([])
 useEffect(()=>{
  let active=true
  void api<{commands:AppCommand[]}>(`conversations/${conversation}/app-commands`).then(result=>{
   if(active&&!signal.aborted)setApps(result.commands)
  }).catch(()=>{if(active)setApps([])})
  return ()=>{active=false}
 },[conversation,signal])
 const prefix=body.slice(1).toLowerCase()
 const choices=[
  ...builtins,
  ...(!signal.aborted?apps:[]).map(app=>[app.name,'[text]',app.appName+' · '+app.host] as const)
 ].filter(([name])=>name.startsWith(prefix))
 return <div className="builtin-suggestions" aria-label="Slash commands" style={{flexBasis:'100%',maxHeight:220,overflowY:'auto',display:'grid',gap:4}}>{choices.map(([name,args,description])=><button className="soft-button" type="button" key={name} style={{whiteSpace:'normal',textAlign:'left'}} onClick={()=>onChoose('/'+name+(args?' ':''))}><strong>/{name}</strong> {args} · {description}</button>)}</div>
}
