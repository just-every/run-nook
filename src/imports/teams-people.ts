import {normalizeEmail} from '../base/modules/operator-auth/policy.mjs';
import {importDigest} from '../family/team-chat/import-capture.mjs';
import {fail} from '../family/team-chat/domain';
import {ownerBatch} from './owner';
import {teamsPeople} from './teams.mjs';
import type {Context} from '../platform/storage/context';

type Person = {id:string; sourceId:string; name:string; email:string};
type DirectoryRow = {id:string; email:string; status:string; mode:string|null; active:number|null};
type Decision = {sourceId:string; id?:string; reason?:string; create?:boolean};
const available = "NOT EXISTS (SELECT 1 FROM oa_operators o WHERE o.id=json_extract(p.value,'$.id') OR lower(o.email)=json_extract(p.value,'$.email')) AND NOT EXISTS (SELECT 1 FROM nook_erased_actors e WHERE e.id=json_extract(p.value,'$.id')) AND NOT EXISTS (SELECT 1 FROM nook_invite_plans i WHERE i.email=json_extract(p.value,'$.email') AND i.state='prepared')";

/** Owner-authorized active roster admission. A single fenced transaction
 * creates product identities without invoking invitation, login or mail flows. */
export async function admitTeamsPeople(c:Context, namespace:string|null, input:any) {
  if (!namespace) return fail(400,'Teams tenant namespace required');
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
  const fingerprint = importDigest([namespace,c.uid,people,results]);
  const additions = decisions.filter(d => d.create);
  if (input.reviewedFingerprint === undefined) return {fingerprint,results,proposed: additions.length};
  if (input.reviewedFingerprint !== fingerprint) fail(409,'Teams roster changed; review it again');
  if (additions.length) {
    const selected = JSON.stringify(people.filter(person => additions.some(decision => decision.id === person.id)));
    const guard = 'teams-roster:' + crypto.randomUUID();
    await ownerBatch(c,[
      c.sql(`INSERT INTO nook_guard VALUES(?,CASE WHEN NOT EXISTS(SELECT 1 FROM json_each(?) p WHERE NOT (${available})) THEN 1 ELSE 0 END)`,guard,selected),
      c.sql(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
        SELECT json_extract(value,'$.id'),json_extract(value,'$.email'),json_extract(value,'$.name'),'member','active',? FROM json_each(?)`,Date.now(),selected),
      c.sql("INSERT INTO nook_access(user,mode,active,generation) SELECT json_extract(value,'$.id'),'member',1,1 FROM json_each(?)",selected),
      c.sql("UPDATE nook_actors SET active=1 WHERE id IN (SELECT json_extract(value,'$.id') FROM json_each(?))",selected),
      c.sql("INSERT INTO nook_audit(id,actor,service,at,kind,scope,version,reason,outcome,count) VALUES(?,?,'import',?,'teams.people.admitted','workspace',1,'Reviewed Teams roster','confirmed',?)",crypto.randomUUID(),c.uid,Date.now(),additions.length),
      c.sql('DELETE FROM nook_guard WHERE id=?',guard),
    ]);
  }
  return {fingerprint,results,created:additions.length};
}
