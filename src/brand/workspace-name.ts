import {useRouteContext} from '@tanstack/react-router'

export function useWorkspaceName(){
 return useRouteContext({from:'__root__',select:context=>context.workspaceName})
}
