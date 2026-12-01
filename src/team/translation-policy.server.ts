import {fail} from '../family/team-chat/domain'
import type {Context} from '../platform/storage/context'
import {message} from '../platform/storage/read'
import {fullMember} from './access'

const owner=`EXISTS(SELECT 1 FROM oa_operators o WHERE o.id=? AND o.role='owner' AND o.status='active' AND ${fullMember('o.id')})`

export async function translationPolicy(c:Context,conversation?:string){
 const row=await c.one<{enabled:number;version:number}>('SELECT enabled,version FROM nook_translation_policy WHERE id=1',[],conversation)
 return {enabled:row?.enabled===1,version:row?.version??0}
}

export async function messageTranslationPolicy(c:Context,id:string,version:string|null){
 if(!await c.one(`SELECT 1 WHERE ${fullMember('?')}`,[c.uid]))fail(403,'Only members can translate messages')
 const source=await message(c,id)
 if(source.deleted||String(source.version)!==version)fail(409,'The message changed. Open its current version to translate it.')
 return translationPolicy(c,source.conversation)
}

export async function updateTranslationPolicy(c:Context,input:Record<string,unknown>){
 if(!await c.one(`SELECT 1 WHERE ${owner}`,[c.uid]))fail(403,'Only owners can change message translation')
 const {enabled,version}=input
 if(typeof enabled!=='boolean'||typeof version!=='number'||!Number.isSafeInteger(version)||version<0||version===Number.MAX_SAFE_INTEGER||Object.keys(input).length!==2)return fail(400,'Choose whether to allow translation and provide the current policy version')
 const next=version+1
 await c.batch([
  c.sql('INSERT INTO nook_translation_policy VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled,version=excluded.version',Number(enabled),next),
  c.sql('UPDATE nook_exit_clock SET revision=revision+1 WHERE id=1'),
  c.sql("INSERT INTO nook_audit VALUES(?,?,'translation',?,'policy.translation','workspace',?,?,'confirmed',0)",crypto.randomUUID(),c.uid,Date.now(),next,enabled?'On-device translation enabled':'On-device translation disabled'),
 ],undefined,`${owner} AND COALESCE((SELECT version FROM nook_translation_policy WHERE id=1),0)=?`,[c.uid,version])
 await c.hint()
 return {enabled,version:next}
}
