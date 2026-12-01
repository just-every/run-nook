export const GROUP_HANDLE_PATTERN:string
export const GROUP_MENTION_LIMIT:number
export function isGroupHandle(value:unknown):value is string
export function groupMentionsInBody(handles:string[],body:string):string[]
export function validGroupMentions(value:unknown,body:unknown):value is string[]
