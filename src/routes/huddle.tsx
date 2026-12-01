import {createFileRoute} from '@tanstack/react-router'
import {useEditorLeafReady} from '../base/modules/editor/src/react'
import {HuddlePage} from '../chat/HuddlePage'
import {loadHuddle} from '../loaders'

export const Route=createFileRoute('/huddle')({
 validateSearch:(search:Record<string,unknown>)=>({conversation:typeof search.conversation==='string'?search.conversation:''}),
 loaderDeps:({search})=>search,
 loader:({deps})=>loadHuddle({data:deps.conversation}),
 head:()=>({meta:[{title:'Huddle · Nook'},{name:'robots',content:'noindex'}]}),
 component:Huddle,
})

function Huddle() {
 useEditorLeafReady('/huddle')
 const {conversation}=Route.useSearch()
 const {title,configured}=Route.useLoaderData()
 return <HuddlePage key={conversation} conversation={conversation} title={title} configured={configured}/>
}
