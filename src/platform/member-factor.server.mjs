import {AuthError} from '../base/modules/operator-auth/errors.mjs'
import {hashToken,opaqueToken} from '../base/modules/operator-auth/crypto.mjs'
import {sessionCookie} from '../base/modules/operator-auth/http.mjs'
import {fullMember} from '../team/access.ts'
import {enrollmentKey,matchingStep,sealKey,unsealKey} from './totp.mjs'

export const factorPath='/auth/authenticator'
export const factorRequired='second_factor_required'

// The same predicate protects new requests, in-flight data operations and
// existing live connections. OIDC relies on the identity provider's MFA.
const factorPolicy=`p.id=1 AND p.enabled=1 AND o.role='member' AND s.kind<>'oidc' AND ${fullMember('o.id')}
 AND NOT EXISTS(SELECT 1 FROM oa_nook_totp_sessions proof WHERE proof.session_id=s.id AND proof.policy_version=p.version)`
export const factorFence=`NOT EXISTS(SELECT 1 FROM nook_member_factor_policy p WHERE ${factorPolicy})`
const pendingFrom=`FROM oa_sessions s JOIN oa_operators o ON o.id=s.operator_id
 JOIN nook_member_factor_policy p ON p.id=1 LEFT JOIN oa_nook_totp t ON t.operator_id=o.id
 WHERE s.id=? AND s.operator_id=? AND s.operator_version=? AND o.version=s.operator_version
 AND o.status='active' AND s.revoked_at IS NULL AND s.expires_at>CAST(unixepoch('subsec')*1000 AS INTEGER)
 AND ${factorPolicy}`

const sessionKeys=session=>[session.id,session.operatorId,session.operator.version]

export function pendingFactor(db,session) {
 return db.prepare(`SELECT p.version,t.sealed_key AS sealedKey,t.last_step AS lastStep ${pendingFrom}`)
  .bind(...sessionKeys(session)).first()
}

const attemptWindow=15*60_000
const attemptLimit=5
async function takeAttempt(db,key,session,pending,now) {
 // The account, rather than a browser or email link, owns the attempt budget.
 const [attempt]=await db.batch([
  db.prepare(`INSERT INTO oa_limits(key,window,count)
   SELECT ?,?,1 WHERE EXISTS(SELECT 1 ${pendingFrom} AND p.version=?)
   ON CONFLICT(key) DO UPDATE SET
    count=CASE WHEN window<=? THEN 1 ELSE count+1 END,
    window=CASE WHEN window<=? OR count=? THEN excluded.window ELSE window END
   WHERE window<=? OR count<=? RETURNING count`)
   .bind(key,now,...sessionKeys(session),pending.version,now-attemptWindow,now-attemptWindow,attemptLimit,now-attemptWindow,attemptLimit),
  db.prepare(`INSERT INTO nook_audit(id,actor,service,at,kind,scope,version,reason,outcome,count)
   SELECT ?,?,'operator-auth',?,'auth.authenticator-lockout','workspace',?, 'Too many authenticator code attempts','failed',?
   WHERE changes()=1 AND (SELECT count FROM oa_limits WHERE key=?)=?`)
   .bind(crypto.randomUUID(),session.operatorId,now,pending.version,attemptLimit,key,attemptLimit+1),
 ])
 const count=attempt.results[0]?.count
 if(!count||count>attemptLimit)throw new AuthError('authenticator_locked',429)
}

export async function completeFactor(db,config,session,pending,code) {
 const now=Date.now(),user=session.operatorId
 const limit=await hashToken(config.SESSION_SECRET,'nook-totp-attempts',user)
 await takeAttempt(db,limit,session,pending,now)
 const key=pending.sealedKey
  ?await unsealKey(config.SESSION_SECRET,user,pending.sealedKey)
  :await enrollmentKey(config.SESSION_SECRET,session.id)
 const step=await matchingStep(key,code,now)
 if(step===null||(pending.lastStep!==null&&step<=pending.lastStep))throw new AuthError('invalid_authenticator_code',400)
 const sealedKey=pending.sealedKey??await sealKey(config.SESSION_SECRET,user,key)

 // A fresh session ID and token leave the pending browser credential unusable.
 // Check the policy, account, session and consumed code in the same transaction.
 const id=crypto.randomUUID(),token=opaqueToken(),hash=await hashToken(config.SESSION_SECRET,'session',token)
 const sql=(statement,...values)=>db.prepare(statement).bind(...values)
 try {
  await db.batch([
   sql(`INSERT INTO nook_guard VALUES(?,CASE WHEN EXISTS(SELECT 1 ${pendingFrom} AND p.version=?
     AND t.sealed_key IS ? AND (t.last_step IS NULL OR t.last_step<?)) THEN 1 ELSE 0 END)`,
    id,...sessionKeys(session),pending.version,pending.sealedKey,step),
   sql(`INSERT INTO oa_nook_totp VALUES(?,?,?) ON CONFLICT(operator_id) DO UPDATE SET last_step=excluded.last_step`,user,sealedKey,step),
   sql(`INSERT INTO oa_sessions(id,token_hash,operator_id,operator_version,kind,created_at,expires_at)
     SELECT ?,?,operator_id,operator_version,kind,?,expires_at FROM oa_sessions WHERE id=?`,id,hash,now,session.id),
   sql(`INSERT INTO oa_dev_credentials(credential,id,created_at)
     SELECT credential,?,? FROM oa_dev_credentials WHERE credential='oa_sessions' AND id=?`,id,now,session.id),
   sql('INSERT INTO oa_nook_totp_sessions VALUES(?,?)',id,pending.version),
   // Keep this browser's registered devices and their preferences. The push
   // fence blocks delivery until the verified replacement session commits.
   sql('UPDATE nook_push_devices SET session=? WHERE session=? AND user=? AND version=?',
    id,session.id,user,session.operator.version),
   sql('UPDATE oa_sessions SET revoked_at=? WHERE id=?',now,session.id),
   sql('DELETE FROM oa_limits WHERE key=?',limit),
   sql(`INSERT INTO nook_audit(id,actor,service,at,kind,scope,version,reason,outcome,count)
     VALUES(?,?,'operator-auth',?,?,'workspace',?,?,'confirmed',1)`,
    crypto.randomUUID(),user,now,pending.sealedKey?'auth.authenticator-confirmed':'auth.authenticator-enrolled',
    pending.version,pending.sealedKey?'Authenticator code confirmed':'Authenticator app enrolled'),
   sql('DELETE FROM nook_guard WHERE id=?',id),
  ])
 } catch(error) {
  if(String(error).includes('CHECK constraint'))throw new AuthError('authenticator_changed',409)
  throw error
 }
 return sessionCookie(token,config,Math.max(0,Math.floor((session.expiresAt-Date.now())/1000)))
}
