#!/usr/bin/env node
import {createHash} from 'node:crypto';
import {readFile,stat} from 'node:fs/promises';
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';
import {assertLocalCredentials} from '../src/imports/browser-runtime/credentials.ts';
import {inspectTeamsExport,prepareTeamsCapture} from '../src/imports/teams.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const chunkSize = 65536;

/** The agent uses the ordinary owner session, pinned to one HTTPS origin (or
 * an HTTP loopback in development). Redirects never receive that session. */
export async function moveTeams({origin,cookie,bytes,approved,onStage = () => {},signal = AbortSignal.timeout(600_000)}) {
  const url = new URL(origin);
  if (url.href !== url.origin + '/' || url.username || url.password ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname)))) {
    throw Error('Choose a Nook HTTPS origin or loopback development origin');
  }
  const source = inspectTeamsExport(bytes);
  const {tenantId:namespace,people} = source;
  async function request(action,body) {
    const response = await fetch(url.origin + '/api/operator/import/' + action,{
      method:'POST',redirect:'error',signal,headers:{Cookie:cookie,Origin:url.origin,
        'Content-Type':'application/json','X-Import-Source':'teams','X-Import-Namespace':namespace},body:JSON.stringify(body),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw Error(`Teams ${action} refused (HTTP ${response.status})${typeof error?.error === 'string' ? ': '+error.error : ''}`);
    }
    return response.json();
  }

  const rosterInput = {people,archiveDigest:source.archiveDigest};
  const roster = await request('teams-people',rosterInput);
  const capture = prepareTeamsCapture(source,roster.results);
  assertLocalCredentials(capture);
  const fingerprint = hash(JSON.stringify([roster.fingerprint,capture.digest]));
  const mapped = new Map(roster.results.map(r => [r.sourceId,r]));
  const actors = new Map(capture.actors.map(a => [a.sourceId,a.association]));
  const mappings = {
    people:people.map(p => ({name:p.name,email:p.email,...mapped.get(p.id)})),
    channels:capture.channels.map(c => ({name:c.name,sourceId:c.sourceRecord.teams.id,teamId:c.sourceRecord.teams.teamId,
      members:c.members,manager:actors.get(c.sourceRecord.teams.manager) ?? null})),
  };
  const preview = {mappings,state:'preview',namespace,fingerprint,proposedPeople:roster.proposed,
    blockers:capture.blockers,...capture.reconciliation};
  if (approved === undefined) return preview;
  if (approved !== fingerprint) throw Error('Teams reviewed fingerprint changed. Preview the export again.');
  if (capture.blocked) throw Error('Teams preview has no conversations with a publishable audience');

  onStage('admit roster');
  const admission = await request('teams-people',{...rosterInput,reviewedFingerprint:roster.fingerprint,captureDigest:capture.digest});
  const packet = {version:1,sourceType:'teams',namespace,archiveDigest:capture.archiveDigest,review:{namespace,fingerprint},capture};
  const bundle = Buffer.from(JSON.stringify(packet)), bundleSha256 = hash(bundle);
  const uploadId = 'teams-' + bundleSha256;
  const totalChunks = Math.ceil(bundle.length / chunkSize);
  onStage('upload');
  for (let index = 0; index < totalChunks; index++) {
    const chunk = bundle.subarray(index * chunkSize, (index+1) * chunkSize);
    await request('uploads',{uploadId,name:'teams-reviewed-history.json',bundleSha256,totalBytes:bundle.length,totalChunks,
      index,chunkSha256:hash(chunk),base64:chunk.toString('base64')});
  }
  onStage('plan');
  const plan = await request('plan',{uploadId});
  if (plan.rejected.length || plan.differences.conflicts.length) throw Error('Teams history plan did not admit all reviewed records');
  const args = {planId:plan.planId,reviewedFingerprint:plan.fingerprint};
  onStage('apply');
  // Replay the final apply too. Kit completion and Nook publication are
  // separate commits, so a status read alone cannot finish an interrupted job.
  let previous, result;
  while (true) {
    result = await request('apply',args);
    const job = result.job;
    if (job?.state === 'completed') break;
    if (!job || !['queued','applying'].includes(job.state) || job.error) throw Error('Teams apply stopped before publication');
    const progress = job.checkpoint + ':' + job.fence;
    if (progress === previous) throw Error('Teams apply stopped advancing');
    previous = progress;
  }
  onStage('reconcile');
  const report = await request('reconcile',{planId:plan.planId});
  if (!report.ok || report.counts.present !== capture.channels.length + capture.actors.length + capture.messages.length) {
    throw Error('Teams published records did not reconcile with the reviewed plan');
  }
  return {...preview,state:'completed',createdPeople:admission.created,planId:plan.planId,jobId:result.job.id,
    replay:!plan.created,verified:report.counts.byKind,destinations:result.destinations};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const {values} = parseArgs({options:{origin:{type:'string'},export:{type:'string'},'session-file':{type:'string'},approve:{type:'string'}}});
    if (!values.origin || !values.export || !values['session-file']) throw Error('Usage: node scripts/import-teams.mjs --origin URL --export FILE --session-file FILE [--approve FINGERPRINT]');
    const session = await stat(values['session-file']);
    if (!session.isFile() || session.mode & 0o077) throw Error('The owner session file must be private (mode 0600)');
    const cookie = (await readFile(values['session-file'],'utf8')).trim();
    const receipt = await moveTeams({origin:values.origin,cookie,bytes:await readFile(values.export),approved:values.approve,
      onStage:stage => console.error('Teams import ' + stage)});
    console.log(JSON.stringify(receipt,null,2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
