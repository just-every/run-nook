import { slackZone } from './slack-zone.ts';
import { fail } from '../family/team-chat/domain';
import { importDigest } from '../family/team-chat/import-capture.mjs';
import type { Context } from '../platform/storage/context';
// @ts-ignore Base's operator-auth validators, shared with ordinary admission.
import { normalizeEmail } from '../base/modules/operator-auth/policy.mjs';
// @ts-ignore Base's operator-auth validators, shared with ordinary admission.
import { displayName } from '../base/modules/operator-auth/accounts/admin.mjs';

type Candidate = { sourceId: string; email: string; name: string; mode: 'member' | 'guest'; zone: string | null };
type Match = { wantedId: string; id: string | null; email: string | null; mode: string | null;
  name: string | null; zone: string | null; zoneChosen: number | null; status: string | null; active: number | null; erased: number; invited: number };
const sourceIdPattern = /^[A-Za-z0-9_.-]{1,128}$/;

export async function slackPeople(c: Context, input: any, namespace: string | null) {
  if (!namespace || Object.keys(input).some(key => !['people', 'approval'].includes(key))
    || !Array.isArray(input.people) || input.people.length > 1000) fail(400, 'Supply a Slack namespace and up to 1,000 reviewed people');
  const people: Candidate[] = input.people.map((row: Candidate) => {
    if (!row || Object.keys(row).sort().join() !== 'email,mode,name,sourceId,zone'
      || typeof row.sourceId !== 'string' || !sourceIdPattern.test(row.sourceId)
      || !['member', 'guest'].includes(row.mode) || row.zone !== null && !slackZone(row.zone)) fail(400, 'Invalid Slack person');
    try { return { sourceId: row.sourceId, email: normalizeEmail(row.email), name: displayName(row.name), mode: row.mode, zone: row.zone }; }
    catch { return fail(400, 'Invalid Slack email or display name'); }
  }).sort((a: Candidate, b: Candidate) => a.sourceId.localeCompare(b.sourceId));
  if (new Set(people.map(p => p.sourceId)).size !== people.length) fail(400, 'Duplicate Slack person ID');

  const emailCount = new Map<string, number>();
  for (const person of people) emailCount.set(person.email, (emailCount.get(person.email) ?? 0) + 1);
  const candidates = people.map(person => ({ ...person, id: 'slack-person-' + importDigest([namespace, person.sourceId]).slice(0, 40) }));
  const state = await c.rows<Match>(`WITH wanted AS (
    SELECT json_extract(value,'$.id') AS id,json_extract(value,'$.email') AS email FROM json_each(?)
  ) SELECT w.id AS wantedId,o.id,o.email,o.status,o.display_name AS name,a.mode,a.active,p.zone,p.zone_chosen AS zoneChosen,
    EXISTS(SELECT 1 FROM nook_erased_actors e WHERE e.id=w.id) AS erased,
    EXISTS(SELECT 1 FROM nook_invite_plans p WHERE p.email=w.email AND p.state='prepared') AS invited
    FROM wanted w LEFT JOIN oa_operators o ON o.id=w.id OR o.email=w.email
    LEFT JOIN nook_access a ON a.user=o.id LEFT JOIN nook_profiles p ON p.user=o.id`, [JSON.stringify(candidates)]);
  const byId = new Map<string, Match[]>();
  for (const row of state) {
    const rows = byId.get(row.wantedId) ?? [];
    rows.push(row);
    byId.set(row.wantedId, rows);
  }
  const pending: typeof candidates = [];
  const rows = candidates.map(person => {
    const [existing, other] = byId.get(person.id)!;
    const rejected = (reason: string) => ({ sourceId: person.sourceId, reason });
    if (emailCount.get(person.email)! > 1) return rejected('duplicate-source-email');
    if (existing.erased) return rejected('previously-erased');
    if (other || existing.invited) return rejected('destination-account-conflict');
    if (existing.id) {
      if (existing.id !== c.uid && existing.id !== person.id) return rejected('destination-account-conflict');
      if (existing.email !== person.email || existing.active !== 1 || existing.status !== 'active' || existing.mode !== person.mode)
        return rejected('destination-account-changed');
    } else pending.push(person);
    return { sourceId: person.sourceId, id: existing.id ?? person.id, mode: person.mode,
      ...(existing.id && existing.name !== person.name ? {preservedName:true} : {}),
      ...(existing.id && person.zone && (existing.zone !== person.zone || !existing.zoneChosen) ? {preservedZone:true} : {}) };
  });
  const fingerprint = importDigest([c.uid, namespace, people, rows]);
  if (input.approval === undefined) return { fingerprint, rows };
  if (input.approval !== fingerprint) fail(409, 'Slack people plan changed; review it again');
  if (!pending.length) return { fingerprint, rows, created: 0 };

  // Use a single transaction with a current owner session and check the same
  // destination claims at write time. No invitation, token or delivery exists.
  const json = JSON.stringify(pending), now = Date.now();
  await c.batch([
    c.sql(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
      SELECT json_extract(value,'$.id'),json_extract(value,'$.email'),json_extract(value,'$.name'),'member','active',? FROM json_each(?)`, now, json),
    c.sql(`INSERT INTO nook_access(user,mode,active,generation)
      SELECT json_extract(value,'$.id'),json_extract(value,'$.mode'),1,1 FROM json_each(?)`, json),
    c.sql(`INSERT INTO nook_profiles(user,zone,zone_chosen,updated)
      SELECT json_extract(value,'$.id'),json_extract(value,'$.zone'),1,? FROM json_each(?)
      WHERE json_type(value,'$.zone')='text'`, now, json),
    c.sql(`INSERT INTO nook_audit VALUES(?,?,'slack-people',?,'membership.imported','workspace',1,'Active Slack people imported','confirmed',?)`,
      crypto.randomUUID(), c.uid, now, pending.length),
  ], undefined, `EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active' AND role='owner')
    AND NOT EXISTS(SELECT 1 FROM json_each(?) p WHERE
      EXISTS(SELECT 1 FROM oa_operators WHERE id=json_extract(p.value,'$.id') OR email=json_extract(p.value,'$.email'))
      OR EXISTS(SELECT 1 FROM nook_erased_actors WHERE id=json_extract(p.value,'$.id'))
      OR EXISTS(SELECT 1 FROM nook_invite_plans WHERE email=json_extract(p.value,'$.email') AND state='prepared'))`, [c.uid, json]);
  return { fingerprint, rows, created: pending.length };
}
