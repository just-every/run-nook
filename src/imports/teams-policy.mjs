import {importDigest} from '../family/team-chat/import-capture.mjs';
import {normalizedEmail} from './slack.mjs';
import {graphGuid, graphId, graphTime, teamsCheck, teamsId, teamsMessageId} from './teams-pages.mjs';

export function assertTeamsCapture(capture, users) {
  const {digest,...value} = capture;
  teamsCheck(capture.sourceType === 'teams' && graphGuid(capture.namespace) && importDigest(value) === digest &&
    !capture.delta && capture.omissionsAccepted === true && importDigest(capture.omissions) === capture.omissionDigest,
    'reviewed Teams capture changed');
  const people = new Map(users.map(user => [user.id,user]));
  const actors = new Map(capture.actors.map(actor => [actor.sourceId,actor]));
  teamsCheck(actors.size === capture.actors.length,'duplicate Teams actor');
  for (const actor of actors.values()) {
    if (actor.association === null) continue;
    const person = people.get(actor.association);
    teamsCheck(actor.sourceId === teamsId('user',capture.namespace,actor.sourceRecord?.teams?.userId) &&
      person?.active && person.mode === 'member' && normalizedEmail(person.email) === normalizedEmail(actor.sourceRecord.profile?.email),
      'Teams identity no longer matches the reviewed mailbox');
  }
  const channels = new Map(capture.channels.map(channel => [channel.sourceId,channel]));
  for (const channel of channels.values()) {
    const record = channel.sourceRecord, teams = record?.teams;
    teamsCheck(record?.nookSource === 'teams' && record.id === channel.sourceId && teams?.tenantId === capture.namespace &&
      typeof teams.archived === 'boolean' && typeof teams.description === 'string' && teams.description.length <= 500 &&
      graphId(teams.id) && !channel.guestMembers.length && channel.members.length > 0 && channel.members.length <= 1000 &&
      record.members.every(id => actors.get(id)?.association),
      'invalid Teams conversation or audience');
    const expected = teams.teamId === null ? teamsId('chat',teams.id) : teamsId('channel',teams.teamId,teams.id);
    const category = teams.teamId === null ? ['oneOnOne','group'] : ['standard','private'];
    const visibility = teams.category === 'oneOnOne' ? 'dm' : teams.category === 'group' ? 'group-dm' : 'private';
    teamsCheck(expected === channel.sourceId && category.includes(teams.category) && record.visibility === visibility &&
      (teams.teamId === null ? teams.manager === null : record.members.includes(teams.manager)) &&
      (teams.category !== 'oneOnOne' || channel.members.length === 2) && (teams.category !== 'group' || channel.members.length >= 2),
      'invalid Teams conversation binding');
  }
  const messages = new Map(capture.messages.map(message => [message.key,message]));
  teamsCheck(channels.size === capture.channels.length && messages.size === capture.messages.length,'duplicate Teams conversation or message');
  for (const message of messages.values()) {
    const record = message.sourceRecord, teams = record?.teams, parent = messages.get(message.threadRoot);
    teamsCheck(channels.has(message.channel) && actors.has(message.sourceActor) && record?.nookSource === 'teams' &&
      graphId(teams?.id) && message.key === capture.namespace+':'+message.channel+':'+teamsMessageId(teams.id,teams.replyToId) &&
      record.ts === graphTime(teams.createdDateTime) && message.sourceTimestamp === record.ts &&
      (!teams.deletedDateTime || record.text === '' && !record.edited && !record.reactions.length) &&
      !message.files.length && !message.missingFiles &&
      (message.threadRoot === null ? teams.replyToId === null && record.thread_ts === undefined :
        parent && parent.channel === message.channel && !parent.threadRoot && teams.replyToId === parent.sourceRecord.teams.id && record.thread_ts === parent.sourceTimestamp),
      'invalid Teams message provenance or thread');
  }
}
