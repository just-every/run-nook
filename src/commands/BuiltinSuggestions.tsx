import {useEffect,useState} from 'react'
import {api} from '../chat/api'
import {builtins,type AppCommand} from './catalog'

type Props={body:string;conversation:string;signal:AbortSignal;onChoose:(value:string,app?:AppCommand)=>void}
export function BuiltinSuggestions(props:Props){
 if(!/^\/[a-z0-9_-]*$/i.test(props.body))return null
 return <Suggestions key={props.conversation} {...props}/>
}
function Suggestions({body,conversation,signal,onChoose}:Props){
 const [list,setList]=useState<{signal:AbortSignal;apps:AppCommand[]}>()
 useEffect(()=>{
  let active=true
  void api<{commands:AppCommand[]}>(`conversations/${conversation}/app-commands`).then(result=>{
   if(active&&!signal.aborted)setList({signal,apps:result.commands})
  }).catch(()=>{if(active)setList(undefined)})
  return ()=>{active=false}
 },[conversation,signal])
 const prefix=body.slice(1).toLowerCase()
 const apps=!signal.aborted&&list?.signal===signal?list.apps:[]
 const choices=[
  ...builtins,
  ...apps.map(app=>[app.name,'[text]',app.appName+' · '+app.host,app] as const)
 ].filter(([name])=>name.startsWith(prefix))
 return <div className="builtin-suggestions" aria-label="Slash commands" style={{flexBasis:'100%',maxHeight:220,overflowY:'auto',display:'grid',gap:4}}>{choices.map(([name,args,description,app])=><button className="soft-button" type="button" key={name} style={{whiteSpace:'normal',textAlign:'left'}} onClick={()=>onChoose('/'+name+(args?' ':''),app)}><strong>/{name}</strong> {args} · {description}</button>)}</div>
}
