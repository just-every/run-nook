export type BroadcastKind='channel'|'here'|'everyone'

export function broadcastKinds(body:string):BroadcastKind[]{
 // A hyphenated handle such as @channel-design names a user group, while
 // punctuation after a standalone @channel still ends that mention.
 const matches=body.matchAll(/(?:^|[^\p{L}\p{N}_])@(channel|here|everyone)(?![\p{L}\p{N}_]|-[a-z0-9-]*[a-z0-9])|<!(channel|here|everyone)>/gu)
 return [...new Set(Array.from(matches,match=>(match[1]??match[2]) as BroadcastKind))]
}
