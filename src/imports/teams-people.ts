import {normalizeEmail} from '../base/modules/operator-auth/policy.mjs';
import {importDigest} from '../family/team-chat/import-capture.mjs';
import {fail} from '../family/team-chat/domain';
import {filePolicyVersion} from '../files/policy.server';
import {ownerBatch} from './owner';
import {teamsPeople} from './teams.mjs';
import type {Context} from '../platform/storage/context';

type Person = {id:string; sourceId:string; name:string; email:string};
type DirectoryRow = {id:string; email:string; status:string; mode:string|null; active:number|null};
type Decision = {sourceId:string; id?:string; reason?:string; create?:boolean};
const available = "NOT EXISTS (SELECT 1 FROM oa_operators o WHERE o.id=json_extract(p.value,'$.id') OR lower(o.email)=json_extract(p.value,'$.email')) AND NOT EXISTS (SELECT 1 FROM nook_erased_actors e WHERE e.id=json_extract(p.value,'$.id')) AND NOT EXISTS (SELECT 1 FROM nook_invite_plans i WHERE i.email=json_extract(p.value,'$.email') AND i.state='prepared')";

/** Owner-authorized active roster admission. A single fenced transaction
 * creates product identities without invoking invitation, login or mail flows. */
export async function admitTeamsPeople(c:Context, namespace:string|null, input:any, policyVersion:number) {
  if (!namespace) return fail(400,'Teams tenant namespace required');
  if (typeof input.archiveDigest !== 'string' || !/^[a-f0-9]{64}$/.test(input.archiveDigest)) return fail(400,'Teams file digest required');
  const people:Person[] = teamsPeople(input.people, namespace);
  const payload = JSON.stringify(people);
  const rows = await c.rows<DirectoryRow>(`SELECT o.id,o.email,o.status,a.mode,a.active FROM oa_operators o LEFT JOIN nook_access a ON a.user=o.id
    WHERE o.id IN (SELECT json_extract(value,'$.id') FROM json_each(?)) OR lower(o.email) IN (SELECT json_extract(value,'$.email') FROM json_each(?))`,[payload,payload]);
  const unavailable = new Set((await c.rows<{id:string}>(`SELECT json_extract(p.value,'$.id') AS id FROM json_each(?) p WHERE
    EXISTS (SELECT 1 FROM nook_erased_actors e WHERE e.id=json_extract(p.value,'$.id')) OR
    EXISTS (SELECT 1 FROM nook_invite_plans i WHERE i.email=json_extract(p.value,'$.email') AND i.state='prepared')`,[payload])).map(r => r.id));
  const decisions:Decision[] = people.map(person => {
    const same = rows.filter(o => o.id === person.id || o.email.toLowerCase() === person.email);
    if (unavailable.has(person.id)) return {sourceId:person.sourceId,reason:'destination-erased-or-invitation-pending'};
    if (!same.length) return {sourceId:person.sourceId,id:person.id,create:true};
    const [match] = same;
    if (same.length === 1 && normalizeEmail(match.email) === person.email && match.status === 'active' && match.mode === 'member' && match.active === 1 &&
        (!match.id.startsWith('teams-person-') || match.id === person.id)) return {sourceId:person.sourceId,id:match.id};
    return {sourceId:person.sourceId,reason:'destination-identity-inactive-or-conflicting'};
  });
  // An already-created account has the same reviewed identity. A revoked,
  // reassigned, or newly conflicting account changes the receipt fingerprint.
  const results = decisions.map(({create:_create,...decision}) => decision);
  const fingerprint = importDigest([namespace,c.uid,input.archiveDigest,people,results]);
  const prior = await c.one<{archive_digest:string;roster_digest:string;capture_digest:string}>(
    'SELECT archive_digest,roster_digest,capture_digest FROM nook_teams_move_in WHERE tenant=?',[namespace]);
  if (prior && (prior.archive_digest !== input.archiveDigest || prior.roster_digest !== fingerprint)) {
    return fail(409,'The Teams file or roster differs from the approved move-in');
  }
  const additions = decisions.filter(d => d.create);
  if (input.reviewedFingerprint === undefined) return {fingerprint,results,proposed: additions.length};
  if (input.reviewedFingerprint !== fingerprint) fail(409,'Teams roster changed; review it again');
  if (typeof input.captureDigest !== 'string' || !/^[a-f0-9]{64}$/.test(input.captureDigest)) return fail(400,'Teams history digest required');
  if (prior && prior.capture_digest !== input.captureDigest) return fail(409,'Teams history differs from the approved move-in');
  const statements = [
    c.sql('INSERT INTO nook_teams_move_in VALUES(?,?,?,?) ON CONFLICT(tenant) DO NOTHING',namespace,input.archiveDigest,fingerprint,input.captureDigest),
  ];
  if (additions.length) {
    const selected = JSON.stringify(people.filter(person => additions.some(decision => decision.id === person.id)));
    const guard = 'teams-roster:' + crypto.randomUUID();
    statements.push(
      c.sql(`INSERT INTO nook_guard VALUES(?,CASE WHEN NOT EXISTS(SELECT 1 FROM json_each(?) p WHERE NOT (${available})) THEN 1 ELSE 0 END)`,guard,selected),
      c.sql(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
        SELECT json_extract(value,'$.id'),json_extract(value,'$.email'),json_extract(value,'$.name'),'member','active',? FROM json_each(?)`,Date.now(),selected),
      c.sql("INSERT INTO nook_access(user,mode,active,generation) SELECT json_extract(value,'$.id'),'member',1,1 FROM json_each(?)",selected),
      c.sql("UPDATE nook_actors SET active=1 WHERE id IN (SELECT json_extract(value,'$.id') FROM json_each(?))",selected),
      c.sql("INSERT INTO nook_audit(id,actor,service,at,kind,scope,version,reason,outcome,count) VALUES(?,?,'import',?,'teams.people.admitted','workspace',1,'Reviewed Teams roster','confirmed',?)",crypto.randomUUID(),c.uid,Date.now(),additions.length),
      c.sql('DELETE FROM nook_guard WHERE id=?',guard),
    );
  }
  // Check all reused accounts in the same transaction as the new admissions.
  // The snapshot predicate must also be true after a competing first approval.
  const reused = decisions.filter(d => d.id && !d.create).map(d => ({id:d.id,email:people.find(p => p.sourceId===d.sourceId)!.email}));
  statements.push(c.sql(`INSERT INTO nook_guard VALUES(?,CASE WHEN EXISTS(
    SELECT 1 FROM nook_teams_move_in WHERE tenant=? AND archive_digest=? AND roster_digest=? AND capture_digest=?
    ) THEN 1 ELSE 0 END)`,'teams-approved:'+namespace,namespace,input.archiveDigest,fingerprint,input.captureDigest),
    c.sql('DELETE FROM nook_guard WHERE id=?','teams-approved:'+namespace));
  await ownerBatch(c,statements,`${filePolicyVersion}=? AND NOT EXISTS(SELECT 1 FROM json_each(?) p WHERE NOT EXISTS(
    SELECT 1 FROM oa_operators o JOIN nook_access a ON a.user=o.id WHERE o.id=json_extract(p.value,'$.id')
    AND lower(o.email)=json_extract(p.value,'$.email') AND o.status='active' AND a.mode='member' AND a.active=1))`,
    [policyVersion,JSON.stringify(reused)]);
  return {fingerprint,results,created:additions.length};
}
