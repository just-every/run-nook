import {fail} from './domain'
import {validGroupMentions} from './user-group-handles.mjs'

export type GroupAudience={handle:string;recipients:{id:string;name:string}[]}

export function groupMentionInput(value:unknown,body:string):string[]{
 if(value===undefined||Array.isArray(value)&&value.length===0)return []
 if(!validGroupMentions(value,body))return fail(400,'Invalid user group mentions')
 return value.slice().sort()
}
