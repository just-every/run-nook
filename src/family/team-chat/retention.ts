import {fail} from './domain'

export const retentionDay=86_400_000
export const retentionMaxDays=3650
export const retentionPreviewLimit=20

export function retentionWindow(value:unknown):number|null {
 if(value===null)return null
 if(typeof value!=='number'||!Number.isInteger(value)||value<1||value>retentionMaxDays)return fail(400,`Use a whole number of days from 1 to ${retentionMaxDays}, or keep messages indefinitely`)
 return value
}

export type RetentionPolicy={days:number|null;version:number}
export type RetentionCursor={created:string;id:string}
export type RetentionPreview={
 token:string
 expiresNow:number
 messages:{id:string;excerpt:string;expiresAt:number}[]
 next:RetentionCursor|null
}
