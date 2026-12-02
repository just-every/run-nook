import {useEditorLeafReady} from './base/modules/editor/src/react'
import {useEffect} from 'react'
import {useWorkspaceName} from './brand/workspace-name'
import {NookFrame} from './brand/NookFrame'
export function NotFound(){
 useEditorLeafReady('not-found')
 const name=useWorkspaceName()
 useEffect(()=>{document.title=`Page not found · ${name}`},[name])
 return <NookFrame id="not-found" label="Skip to page"><h1>That page is not here</h1><p className="frame-lead">The link may have changed. Your conversations are still in your workspace.</p><div className="frame-actions"><a className="frame-primary" href="/app">Go to workspace</a></div></NookFrame>
}
