import { open, readFile, stat } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { importDigest } from '../src/family/team-chat/import-capture.mjs';
import { captureSlackArchive, inspectSlackArchive } from '../src/imports/slack.mjs';
import { actorLabel, slackAudienceLimit, sourceFileRefs, systemSubtypes } from '../src/imports/slack-records.mjs';
import { slackZone } from '../src/imports/slack-zone.ts';
import { slackExportEvents } from '../src/imports/slack-export-events.mjs';
import { jsonEntry, ZIP_LIMITS } from '../src/imports/zip.mjs';
import { effectInputs, nativeId } from '../src/imports/ids.mjs';
import { localPacket } from '../src/imports/browser-runtime/packet.ts';
import { uploadPacket } from '../src/imports/upload-packet.ts';
import { normalizeEmail } from '../src/base/modules/operator-auth/policy.mjs';
import { displayName } from '../src/base/modules/operator-auth/accounts/admin.mjs';

const registries = ['channels.json', 'groups.json', 'dms.json', 'mpims.json'];
const isReply = row => typeof row.thread_ts === 'string' && row.thread_ts !== row.ts;

function roster(inspected, namespace) {
  const people = [], missing = new Map();
  const users = jsonEntry(inspected.archive.files, 'users.json');
  const teams = new Set(users.map(user => user.team_id).filter(Boolean));
  // Older imports used an alias as the namespace. It identifies a workspace
  // unambiguously only in a single-team export.
  const team = /^T[A-Z0-9]+$/.test(namespace) ? namespace : teams.size === 1 ? [...teams][0] : null;
  if (!team && teams.size > 1) throw Error('Mixed Slack teams: supply the exporting Slack workspace ID as --namespace');
  for (const user of users) {
    if (inspected.automationIds.has(user.id) || user.id === 'USLACKBOT') {
      missing.set(user.id, 'automation-identity-only');
    } else if (['deleted', 'is_stranger', 'is_invited_user', 'is_restricted', 'is_ultra_restricted', 'is_email_confirmed']
      .some(flag => user[flag] !== undefined && typeof user[flag] !== 'boolean')) {
      missing.set(user.id, 'invalid-slack-account-status');
    } else if (user.is_stranger || (teams.size && user.team_id !== team
      && !(Array.isArray(user.enterprise_user?.teams) && user.enterprise_user.teams.includes(team)))) {
      missing.set(user.id, 'outside-exporting-workspace');
    } else if (user.is_invited_user || user.is_email_confirmed === false) {
      missing.set(user.id, 'slack-invitation-or-email-unconfirmed');
    } else if ([user.profile?.guest_expiration_ts, user.guest_expiration_ts]
      .some(value => value != null && value !== 0 && value !== '0' && value !== '')) {
      missing.set(user.id, 'guest-expiry-not-supported');
    } else if (user.deleted === true) {
      missing.set(user.id, 'deactivated-in-slack');
    } else {
      let email, name;
      try { email = normalizeEmail(user.profile?.email); }
      catch { missing.set(user.id, 'missing-or-invalid-email'); continue; }
      try { name = displayName(actorLabel(user)); }
      catch { missing.set(user.id, 'invalid-display-name'); continue; }
      people.push({sourceId: user.id, email, name, mode: user.is_restricted === true || user.is_ultra_restricted === true ? 'guest' : 'member', zone: slackZone(user.tz)});
    }
  }
  return { people, missing };
}

function selectedChannels(inspected, associations, users, ownerId) {
  const skipped = new Map(inspected.omissions.filter(o => o.kind === 'channel').map(o => [o.key, o.reason]));
  const guests = new Set(users.filter(person => person.mode === 'guest').map(person => person.id));
  const channels = [];
  for (const channel of inspected.channels) {
    const source = channel.members;
    const members = Array.isArray(source) ? source.map(id => associations[id]).filter(Boolean) : [];
    const exact = Array.isArray(source) && members.length === source.length && new Set(members).size === members.length;
    const direct = ['dm', 'group-dm'].includes(channel.visibility);
    const reason = channel.visibility && !exact ? 'private-audience-could-not-be-mapped'
      : direct && members.some(id => guests.has(id)) ? 'nook-guest-accounts-do-not-enter-dms'
      : channel.visibility && members.every(id => guests.has(id)) ? 'no-full-member-can-manage-private-channel'
      : !channel.visibility && !members.includes(ownerId) ? 'public-roster-missing-current-owner'
      : members.length > slackAudienceLimit(channel.visibility) ? 'reviewed-audience-exceeds-destination-capacity' : null;
    if (reason) skipped.set(channel.id, reason);
    else if (channels.length === 50) skipped.set(channel.id, 'reviewed-selection-limit');
    else channels.push({sourceId: channel.id, name: channel.name, members: [...new Set(members)].sort()});
  }
  return { channels, skipped };
}

function census(inspected, capture, associations, peopleOmissions, skipped, ownerId, preservedZones) {
  const files = inspected.archive.files, messages = new Map(capture.messages.map(row => [row.key, row]));
  const channels = new Map(capture.channels.map(row => [row.sourceId, row]));
  const actors = new Set(capture.actors.map(row => row.sourceId));
  const publicIds = new Set(jsonEntry(files, 'channels.json').map(channel => channel.id));
  const source = registries.flatMap(path => files.has(path) ? jsonEntry(files, path) : []);
  const known = new Set();
  const counts = Object.fromEntries(['people', 'personTimeZones', 'historicalIdentities', 'channels', 'memberships', 'messageRows', 'threadReplies', 'fileReferences', 'reactions', 'pins', 'saves', 'channelMetadata', 'integrations', 'exportEntries'].map(kind =>
    [kind, { in: 0, carried: 0, reportedNotCarried: 0 }]));
  const omissions = [];
  const record = (kind, id, reason) => {
    counts[kind].in++;
    if (reason) {
      counts[kind].reportedNotCarried++;
      omissions.push({kind, id, reason});
    } else counts[kind].carried++;
  };
  for (const user of jsonEntry(files, 'users.json')) {
    const reason = peopleOmissions.get(user.id) ?? (associations[user.id] ? null : 'no-active-account');
    record('people', user.id, reason);
    if (user.tz) record('personTimeZones', user.id, reason ?? (!slackZone(user.tz) ? 'invalid-iana-time-zone'
      : associations[user.id] === ownerId ? 'existing-owner-profile-preserved' : preservedZones.has(user.id) ? 'existing-profile-zone-preserved' : null));
  }
  for (const user of inspected.users) record('historicalIdentities', user.id, actors.has(user.id) ? null : 'no-admitted-history-reference');
  const recordRows = (rows, sourceId, reason) => {
    const artifacts = slackExportEvents(rows), counted = new Set();
    for (const [index, row] of rows.entries()) {
      const key = `${capture.namespace}:${sourceId}:${row.ts}`;
      const id = `${sourceId}:${typeof row.ts === 'string' && /^[0-9.]+$/.test(row.ts) ? row.ts : 'unknown'}:row-${index + 1}`;
      const admitted = messages.get(key);
      const missing = reason ?? artifacts[index] ?? (row.type === 'message' && systemSubtypes.has(row.subtype)
        ? `historical-${row.subtype}-notice` : !admitted ? 'message-not-admitted' : counted.has(key) ? 'conflicting-duplicate-source-message' : null);
      if (!missing) counted.add(key);
      record('messageRows', id, missing);
      if (isReply(row)) record('threadReplies', id, missing);
      for (const file of sourceFileRefs(row)) record('fileReferences', `${id}:${file.id}`,
        missing ?? (admitted?.files.some(item => item.sourceId === file.id) ? null : 'bytes-absent-from-zip'));
      for (const [i] of (Array.isArray(row.reactions) ? row.reactions : []).entries()) record('reactions', `${id}:${i + 1}`, missing);
      for (const pin of Array.isArray(row.pinned_to) ? row.pinned_to : []) record('pins', `${id}:${pin}`, missing ?? (pin === sourceId ? null : 'pin-references-another-conversation'));
      if (row.is_starred === true) record('saves', id, missing ?? 'slack-export-omits-save-owner');
      for (const [i] of (Array.isArray(row.attachments) ? row.attachments : []).entries())
        record('fileReferences', `${id}:attachment-${i + 1}`, missing ?? 'legacy-attachment-kept-as-source-metadata-only');
    }
  };
  for (const channel of source) {
    const target = channels.get(channel.id), reason = target ? null : skipped.get(channel.id) ?? 'channel-not-admitted';
    record('channels', channel.id, reason);
    for (const user of Array.isArray(channel.members) ? channel.members : []) record('memberships', `${channel.id}:${user}`,
      reason ?? (target.members.includes(associations[user]) ? null : peopleOmissions.get(user) ?? 'no-active-account'));
    if (publicIds.has(channel.id))
      record('channelMetadata', `${channel.id}:public`, reason ?? 'history-restricted-to-reviewed-slack-roster');
    if (channel.is_archived === true) record('channelMetadata', `${channel.id}:archived`, reason ?? (target.sourceRecord.nookMoveInArchived ? null : 'archive-state-kept-as-source-metadata-only'));
    for (const field of ['topic', 'purpose', 'previous_names']) {
      if (channel[field]?.value || channel[field]?.length) record('channelMetadata', `${channel.id}:${field}`, reason ?? `${field}-kept-as-source-metadata-only`);
    }
    const paths = [...files.keys()].filter(path => path.startsWith(`${channel.name ?? channel.id}/`) && /\/\d{4}-\d{2}-\d{2}\.json$/.test(path)).sort();
    paths.forEach(path => known.add(path));
    recordRows(paths.flatMap(path => jsonEntry(files, path)), channel.id, reason);
  }
  for (const path of files.keys()) {
    if (known.has(path) || [...registries, 'users.json', 'integration_logs.json'].includes(path) || path.startsWith('files/')) continue;
    const id = importDigest(path);
    record('exportEntries', id, 'unsupported-export-entry');
    if (/\/\d{4}-\d{2}-\d{2}\.json$/.test(path)) recordRows(jsonEntry(files, path), id, 'unlisted-conversation');
  }
  for (const omission of capture.omissions.filter(o => o.kind === 'file')) record('exportEntries', omission.key, omission.reason);
  for (const item of inspected.integrations) record('integrations', item.id, 'integration-inventory-only');
  return {counts, omissions};
}

export async function moveSlack({ bytes, namespace, request, approve, onPreview = () => {} }) {
  const started = performance.now();
  const owner = await request('/api/me');
  if (owner.role !== 'owner') throw Error('Use a session belonging to the configured workspace owner');
  const door = (action, body) => request('/api/operator/import/' + action, body);
  const inspected = inspectSlackArchive(bytes);
  const { people, missing } = roster(inspected, namespace);
  const overCapacity = people.length > 1000;
  if (overCapacity) for (const person of people) missing.set(person.sourceId, 'roster-exceeds-1000-person-limit');
  const peoplePlan = overCapacity ? {rows:[], fingerprint:null} : await door('slack-people', {people});
  for (const row of peoplePlan.rows) if (row.reason) missing.set(row.sourceId, row.reason);
  const users = peoplePlan.rows.filter(row => row.id).map(row => ({...row, active: true}));
  if (!users.some(row => row.id === owner.id)) users.push({id: owner.id, mode: 'member', active: true});
  const actors = Object.fromEntries(inspected.actors.map(a => [a.sourceId, null]));
  for (const user of users) if (user.sourceId) actors[user.sourceId] = user.id;
  const { channels, skipped } = selectedChannels(inspected, actors, users, owner.id);
  const review = { namespace, channels, actors, acceptedOmissions: [], importWithoutMissingFiles: true, reconcileExportArtifacts: true };
  let capture = captureSlackArchive(inspected, review, owner.id, users);
  if (capture.omissions.length) {
    review.acceptedOmissions = [capture.omissionDigest];
    capture = captureSlackArchive(inspected, review, owner.id, users);
  }
  const preservedZones = new Set(users.filter(row => row.preservedZone).map(row => row.sourceId));
  const receipt = census(inspected, capture, actors, missing, skipped, owner.id, preservedZones);
  const roleDifferences = inspected.users.filter(user => actors[user.id] && actors[user.id] !== owner.id && (user.is_owner || user.is_primary_owner || user.is_admin))
    .map(user => ({kind: 'people', id: user.id, reason: 'slack-admin-role-requires-separate-nook-authorization'}));
  const changes = [...roleDifferences, ...users.filter(row => row.preservedName)
    .map(row => ({kind:'people', id:row.sourceId, reason:'existing-display-name-preserved'}))];
  const fingerprint = importDigest([owner.id, namespace, capture.digest, peoplePlan.fingerprint, receipt, changes]);
  const expected = capture.counts.channels + capture.counts.actors + capture.counts.messages;
  const blockers = overCapacity ? [{kind:'people',key:'roster',reason:'roster-exceeds-1000-person-limit'}, ...capture.blockers] : capture.blockers;
  const preview = {state: blockers.length ? 'blocked' : 'preview', fingerprint, source: inspected.archive.archiveDigest, ...receipt, changes, blockers};
  if (blockers.length) return {...preview, counts: undefined, plannedCounts: preview.counts};
  effectInputs(capture, owner.id, 'agent-preview', 'agent-preview');
  const packet = localPacket('slack', capture, review);
  if (approve === undefined) return preview;
  if (approve !== fingerprint) throw Error('Slack move-in approval does not match the current preview');
  onPreview(preview);

  const { jobs } = await door('history?source=slack');
  const closed = new Set(['undone', 'rolled_back', 'cancelled', 'discarded']);
  const retained = jobs.filter(job => !closed.has(job.state));
  const history = retained.filter(job => job.namespace === 'slack:' + namespace);
  const prior = history.find(job => job.summary?.captureDigest === capture.digest
    && ['completed', 'applying', 'reviewed', 'running', 'pending'].includes(job.state));
  if (retained.some(job => job.legacy && (job.sourceNamespace === namespace || job.summary?.archiveDigest === inspected.archive.archiveDigest)))
    throw Error('An earlier Slack import already holds this source; review its history before moving people');
  if (!prior && history.length)
    throw Error('A different or interrupted Slack import exists in this namespace; review the retained plan before moving people');
  const verifyCompletion = result => {
    const destinations = new Map(result.destinations.map(row => [row.sourceId, row.id]));
    if (result.job?.state !== 'completed' || result.job.total !== expected || result.job.checkpoint !== expected
      || !result.published || destinations.size !== capture.channels.length
      || capture.channels.some(c => destinations.get(c.sourceId) !== nativeId(namespace, 'channel', c.sourceId)))
      throw Error('Completed Slack history does not reconcile with the source');
  };
  if (prior?.state === 'completed') {
    let status = await door('status', {planId: prior.planId});
    if (!status.published) status = await door('apply', {planId: prior.planId, reviewedFingerprint: prior.fingerprint});
    verifyCompletion(status);
    return {...preview, state: 'already-imported', planId: prior.planId, jobId: status.job.id, destinations: status.destinations, elapsedMs: Math.round(performance.now() - started)};
  }
  const provisioned = await door('slack-people', {people, approval: peoplePlan.fingerprint});
  const plan = prior ?? await door('plan', {uploadId: await uploadPacket('slack', packet, body => door('uploads', body), {uploadId: 'slack-move-' + fingerprint})});
  if (plan.rejected?.length || plan.differences?.conflicts?.length)
    throw Error('Slack history plan refused effects: ' + JSON.stringify(plan.rejected?.length ? plan.rejected : plan.differences.conflicts));
  if (!prior && (plan.counts.input !== expected || plan.counts.effects !== expected))
    throw Error('Slack history plan does not account for every admitted record');
  let previous = '';
  for (;;) {
    const result = await door('apply', {planId: plan.planId, reviewedFingerprint: plan.fingerprint});
    if (result.job?.state === 'completed') {
      verifyCompletion(result);
      return {...preview, state: 'completed', peopleCreated: provisioned.created, planId: plan.planId, jobId: result.job.id, destinations: result.destinations, elapsedMs: Math.round(performance.now() - started)};
    }
    const progress = JSON.stringify([result.job?.state, result.job?.checkpoint, result.files?.staged]);
    if (result.job?.error || ['failed', 'undone', 'rolled_back'].includes(result.job?.state) || progress === previous) throw Error('Slack history did not complete; inspect the retained import plan');
    previous = progress;
  }
}

function client(origin, cookie, namespace) {
  return async (path, body) => {
    const send = () => fetch(origin + path, {
      method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(120_000),
      headers: {cookie, Origin: origin, Connection: 'close', 'X-Import-Source': 'slack', 'X-Import-Namespace': namespace,
        ...(body === undefined ? {} : {'Content-Type': 'application/json'})},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const wait of [0, 250, 1000]) {
      if (wait) await delay(wait);
      let response, result;
      try {
        response = await send();
        result = await response.json();
      } catch (error) {
        // The roster fingerprint, upload/chunk IDs and plan fingerprint let
        // the same requests recover if the local socket lost the reply.
        const code = error.cause?.code ?? error.code;
        if (wait < 1000 && ['ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'UND_ERR_SOCKET'].includes(code)) continue;
        throw Error(`${path} failed${response ? ' with HTTP ' + response.status : ''}: ${code ?? error.name}`);
      }
      if (!response.ok) throw Error(`${path} returned HTTP ${response.status} (${result.error ?? 'unknown error'})`);
      return result;
    }
  };
}

async function main() {
  const {values} = parseArgs({options: {
    origin: {type: 'string'}, namespace: {type: 'string'}, file: {type: 'string'},
    'owner-session-file': {type: 'string'}, approve: {type: 'string'},
  }});
  if (!values.origin || !values.file || !values['owner-session-file'] || !/^[A-Za-z0-9_.-]{1,128}$/.test(values.namespace ?? ''))
    throw Error('Usage: node scripts/slack-move-in.mjs --origin URL --namespace SLACK_WORKSPACE --file EXPORT.zip --owner-session-file PATH [--approve PREVIEW_FINGERPRINT]');
  const url = new URL(values.origin);
  if (url.origin !== values.origin || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))))
    throw Error('Use an HTTPS origin or a loopback HTTP origin');
  const sessionPath = values['owner-session-file'], session = await stat(sessionPath);
  if (!session.isFile() || (session.mode & 0o077) || session.size > 8192) throw Error('Use a private owner session file (mode 0600)');
  const cookie = (await readFile(sessionPath, 'utf8')).trim();
  if (!cookie || /[\r\n]/.test(cookie)) throw Error('Supply the owner Cookie header value in the session file');
  const archive = await open(values.file, 'r');
  let bytes;
  try {
    const info = await archive.stat();
    if (!info.isFile() || info.size > ZIP_LIMITS.archive) throw Error('Slack move-in requires a ZIP up to 32 MiB');
    bytes = Buffer.alloc(info.size + 1);
    let size = 0;
    while (size < bytes.length) {
      const {bytesRead} = await archive.read(bytes, size, bytes.length - size);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size !== info.size) throw Error('Slack ZIP changed while reading');
    bytes = bytes.subarray(0, size);
  } finally { await archive.close(); }
  const result = await moveSlack({bytes, namespace: values.namespace, request: client(url.origin, cookie, values.namespace),
    approve: values.approve, onPreview: preview => process.stderr.write(`Reviewed Slack preview ${preview.fingerprint}\n`)});
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  if (result.state === 'blocked') process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main().catch(error => { console.error(error.message); process.exitCode = 1; });
