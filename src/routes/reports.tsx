import {createFileRoute} from '@tanstack/react-router'
import {Reports} from '../reports/Reports'
export const Route=createFileRoute('/reports')({head:({match})=>({meta:[{title:`Workspace reports · ${match.context.workspaceName}`}]}),component:Reports})
