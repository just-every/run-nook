import {graphGuid,teamsMessageId} from './teams-pages.mjs';

export function archiveTeamsMessageId(message, channel) {
  // Earlier preview builds used room-wide reply IDs. Their retained channel
  // records predate explicit source managers.
  const threaded = Object.hasOwn(JSON.parse(channel.source_record).teams,'manager');
  return teamsMessageId(message.id,threaded ? message.replyToId : null);
}

export async function validateTeamsMoveIns(read, manifest, importedChannels, bindings) {
  const currentJobs = new Set(importedChannels.filter(c => c.job.startsWith('teams-') &&
    Object.hasOwn(JSON.parse(c.source_record).teams ?? {},'manager')).map(c => c.job));
  const plans = bindings.filter(p => p.source_type === 'teams');
  const included = manifest?.tables?.some(t => t.name === 'nook_teams_move_in');
  if (!included && !currentJobs.size) return;
  const approvals = new Map();
  for (const row of await read('nook_teams_move_in')) {
    if (!graphGuid(row.tenant) || approvals.has(row.tenant) ||
        ![row.archive_digest,row.capture_digest,row.roster_digest].every(v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v))) {
      throw Error('invalid_teams_move_in_approval');
    }
    approvals.set(row.tenant,row);
  }
  for (const plan of plans) {
    const approval = approvals.get(plan.namespace);
    if (!approval && !currentJobs.has(plan.domain_job)) continue;
    if (approval?.archive_digest !== plan.archive_digest || approval?.capture_digest !== plan.capture_digest) {
      throw Error('teams_move_in_approval_changed');
    }
  }
}
