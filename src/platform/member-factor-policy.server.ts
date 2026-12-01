import {fail} from '../family/team-chat/domain'
import type {Context} from './storage/context'

const owner="EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active')"

export async function memberFactorPolicy(c:Context) {
 if(!await c.one(`SELECT 1 WHERE ${owner}`,[c.uid]))fail(403,'Only the owner can manage authenticator codes')
 const policy=await c.one<{enabled:number;version:number}>('SELECT enabled,version FROM nook_member_factor_policy WHERE id=1')
 return {enabled:!!policy!.enabled,version:policy!.version}
}

export async function updateMemberFactorPolicy(c:Context,input:Record<string,unknown>) {
 const current=await memberFactorPolicy(c)
 if(typeof input.enabled!=='boolean'||!Number.isSafeInteger(input.version))fail(400,'Choose the authenticator requirement and its current version')
 if(input.version!==current.version)fail(409,'Authenticator policy changed. Reload and try again.')
 if(input.enabled===current.enabled)return current
 const enabled=input.enabled
 await c.batch([
  c.sql('UPDATE nook_member_factor_policy SET enabled=?,version=version+1 WHERE id=1',Number(enabled)),
  c.sql(`INSERT INTO nook_audit(id,actor,service,at,kind,scope,version,reason,outcome,count)
   VALUES(?,?,'operator-auth',?,'policy.member-authenticator','workspace',?,?,'confirmed',1)`,
   crypto.randomUUID(),c.uid,Date.now(),current.version+1,enabled?'Member authenticator codes required':'Member authenticator requirement turned off'),
 ],undefined,`${owner} AND EXISTS(SELECT 1 FROM nook_member_factor_policy WHERE id=1 AND version=?)`,[c.uid,current.version])
 await c.hint()
 return {enabled,version:current.version+1}
}
