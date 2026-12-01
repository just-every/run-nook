import {fail,text} from './domain'

export const reactionEmojis=['👍','❤️','🎉','👀','✅','🙌'] as const
export type ReactionEmoji=typeof reactionEmojis[number]

export type ReactionRequest={emoji:ReactionEmoji;assignee:string;body:string}
export function reactionRequest(input:Record<string,unknown>):ReactionRequest{
 const emoji=input.emoji as ReactionEmoji
 if(!reactionEmojis.includes(emoji))fail(400,'Choose an available reaction')
 return {emoji,assignee:text(input.assignee,128),body:text(input.body)}
}
