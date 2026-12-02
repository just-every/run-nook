import {createHash} from 'node:crypto';
import {normalizeEmail} from '../base/modules/operator-auth/policy.mjs';
import {importDigest} from '../family/team-chat/import-capture.mjs';
import {graphGuid, graphId, graphList, graphTime, teamsCheck, teamsId, teamsMessageId, teamsPages} from './teams-pages.mjs';
import {compareSourceTimestamps} from './timestamps.mjs';
import {readChats} from './teams-chats.mjs';
import {htmlText,teamsMessage} from './teams-message.mjs';

const displayName = value => typeof value === 'string' && value.trim() && value === value.trim() && value.length <= 160 && value.isWellFormed() && !/[\x00-\x1f\x7f]/u.test(value);
const canonicalGuid = value => graphGuid(value) && value === value.toLowerCase();
const fields = ['user', 'team', 'teamMembership', 'channel', 'chat', 'membership', 'message', 'attachment', 'reaction', 'mention', 'link', 'editHistory', 'messageHistory', 'messageFormatting', 'channelDescription', 'channelOwner'];

export function teamsReceipt(entries) {
  const counts = Object.fromEntries(fields.map(kind => [kind, {in:0, carried:0, omitted:0}]));
  const omissions = [];
  for (const entry of entries) {
    const count = counts[entry.kind];
    count.in++;
    if (entry.reason) {
      count.omitted++;
      omissions.push(entry);
    } else count.carried++;
  }
  omissions.sort((a,b) => importDigest(a).localeCompare(importDigest(b)));
  return {counts, omissions};
}

function unique(rows, identify, duplicate) {
  const map = new Map();
  for (const row of rows) {
    const id = identify(row);
    teamsCheck(graphId(id), 'invalid Graph record id');
    if (!map.has(id)) map.set(id, row);
    else {
      teamsCheck(importDigest(map.get(id)) === importDigest(row), 'conflicting Graph records for ' + id);
      duplicate(id,row);
    }
  }
  return map;
}

export function teamsPeople(rows, tenantId) {
  teamsCheck(canonicalGuid(tenantId) && Array.isArray(rows) && rows.length <= 1000, 'invalid tenant or people limit (1,000)');
  const ids = new Set(), mailboxes = new Set();
  return rows.map(row => {
    teamsCheck(canonicalGuid(row?.id) && !ids.has(row.id) && displayName(row.name) && typeof row.email === 'string', 'invalid Teams person');
    const email = normalizeEmail(row.email);
    teamsCheck(email === row.email && !mailboxes.has(email), 'ambiguous Teams mailbox');
    ids.add(row.id);
    mailboxes.add(email);
    return {sourceId:row.id, name:row.name, email, id:'teams-person-' + importDigest([tenantId,row.id]).slice(0,40)};
  });
}

/** Read the saved collection snapshots locally. The code never follows links
 * on the network and refuses incomplete pagination before any admission. */
export function inspectTeamsExport(bytes) {
  const {tenantId, read, paths, assertConsumed} = teamsPages(bytes);
  const entries = [], rooms = [], actors = new Map(), rosterUsers = new Set();
  const mark = (kind, key, reason = null) => entries.push({kind, key:String(key), reason});
  const duplicates = (kind, scope) => {
    let i = 0;
    return id => mark(kind, scope + ':' + id + ':duplicate:' + ++i, 'duplicate-graph-record');
  };
  const directory = unique(read('/users'), row => row.id, duplicates('user', 'users'));
  for (const id of directory.keys()) teamsCheck(canonicalGuid(id), 'invalid directory user id');

  function actor(identity) {
    const person = identity?.user, app = identity?.application ?? identity?.device;
    const source = person ?? app;
    if (!source || !graphId(source.id)) return null;
    const origin = person?.tenantId ?? tenantId;
    const row = person && origin === tenantId ? directory.get(person.id) : null;
    const id = teamsId(person ? 'user' : 'app', person ? origin : tenantId, source.id);
    if (!actors.has(id)) actors.set(id, {id, name: row?.displayName || source.displayName || 'Former Teams participant',
      teams:{userId:person && origin === tenantId ? person.id : null}});
    return id;
  }

  function roster(path, roomId, kind) {
    const members = read(path, false);
    if (!members) return {members:[], reason:'graph-membership-not-supplied'};
    const records = unique(members, m => m.id, duplicates(kind, roomId));
    const users = new Set(), list = [];
    for (const [id, member] of records) {
      const key = roomId + ':' + id;
      const valid = member['@odata.type'] === '#microsoft.graph.aadUserConversationMember' &&
        canonicalGuid(member.userId) && member.tenantId === tenantId && !users.has(member.userId) &&
        Array.isArray(member.roles) && member.roles.every(role => role === 'owner' || role === 'member');
      if (valid) { users.add(member.userId); rosterUsers.add(member.userId); }
      list.push({key, userId:member.userId, valid, owner:valid && member.roles.includes('owner'), history:member.visibleHistoryStartDateTime ?? null});
    }
    return {members:list, reason:list.length && list.every(m => m.valid) ? null : 'graph-membership-incomplete-or-external'};
  }

  const teams = unique(read('/teams'), row => row.id, duplicates('team','teams'));
  for (const teamId of teams.keys()) {
    teamsCheck(canonicalGuid(teamId), 'invalid team id');
    const [team] = read('/teams/' + teamId);
    teamsCheck(team.id === teamId, 'Get team response ID mismatch');
    mark('team', teamId, 'nook-has-no-teams-container');
    const members = roster('/teams/' + teamId + '/members', teamId, 'teamMembership');
    for (const member of members.members) mark('teamMembership', member.key, 'nook-has-no-team-level-membership');
    const duplicateChannel = duplicates('channel',teamId);
    const duplicateDescription = duplicates('channelDescription',teamId);
    const channels = unique(read('/teams/' + teamId + '/channels'), row => row.id, (id, row) => {
      duplicateChannel(id);
      if (row.description) duplicateDescription(id);
    });
    const messages = new Map();
    for (const row of read('/teams/' + teamId + '/channels/getAllMessages')) {
      teamsCheck(row.channelIdentity?.teamId === teamId && graphId(row.channelIdentity?.channelId), 'Graph channel message has no matching team/channel identity');
      const id = row.channelIdentity.channelId;
      if (!messages.has(id)) messages.set(id, []);
      messages.get(id).push(row);
    }
    for (const [id, channel] of channels) {
      const scope = teamId + ':' + id;
      const channelRoster = channel.membershipType === 'standard' ?
        {...members, members:members.members.map(member => ({...member,key:scope + ':' + member.userId}))} :
        roster('/teams/' + teamId + '/channels/' + id + '/members', scope, 'membership');
      rooms.push({kind:'channel', scope, id:teamsId('channel',teamId,id), name:channel.displayName,
        teamId, graphId:id, category:channel.membershipType, archived:team.isArchived === true || channel.isArchived === true,
        topic:channel.description ?? '', ...channelRoster, rows:messages.get(id) ?? [],
        unsupported:!['standard','private'].includes(channel.membershipType) ? 'shared-or-unknown-channel-audience' :
          typeof team.isArchived !== 'boolean' || typeof channel.isArchived !== 'boolean' ? 'graph-archive-state-not-supplied' : null});
      messages.delete(id);
    }
    for (const [id, rows] of messages) rooms.push({kind:'channel', scope:teamId + ':' + id, members:[], rows,
      unsupported:'graph-channel-metadata-not-supplied', missing:true});
  }

  for (const room of readChats({paths,read,directory,tenantId,roster,unique,duplicates})) rooms.push(room);
  assertConsumed();

  const candidates = [];
  for (const [id, row] of directory) {
    if (!rosterUsers.has(id)) {mark('user', id, 'outside-exported-teams-and-chats'); continue;}
    if (row.accountEnabled !== true || row.userType !== 'Member') {mark('user', id, 'directory-user-disabled-external-or-unverified'); continue;}
    let email;
    try { email = normalizeEmail(row.mail); } catch { mark('user', id, 'directory-mailbox-unavailable'); continue; }
    if (!displayName(row.displayName)) {mark('user', id, 'directory-display-name-unavailable'); continue;}
    candidates.push({id, name:row.displayName, email});
  }
  const mailboxCount = new Map();
  for (const row of candidates) mailboxCount.set(row.email, (mailboxCount.get(row.email) ?? 0) + 1);
  const people = candidates.filter(row => {
    if (mailboxCount.get(row.email) === 1) return true;
    mark('user',row.id,'ambiguous-source-mailbox');
    return false;
  }).sort((a,b) => a.id.localeCompare(b.id));
  teamsPeople(people, tenantId);
  return {tenantId, archiveDigest:createHash('sha256').update(bytes).digest('hex'), people, rooms, entries, actors, actor};
}

function accountBlockedMessage(row, omit, reason) {
  for (const [kind, values] of [['attachment',row.attachments],['reaction',row.reactions],['mention',row.mentions],['messageHistory',row.messageHistory]]) {
    for (const [index] of graphList(values ?? [],'invalid Graph '+kind+' list').entries()) omit(kind,index,reason);
  }
  if (row.body?.contentType === 'html' && typeof row.body.content === 'string') {
    let ordinal = 0;
    htmlText(row.body.content,kind => omit(kind,ordinal++,reason));
  }
  if (row.lastEditedDateTime != null) omit('editHistory',row.id,reason);
}

export function prepareTeamsCapture(source, admitted) {
  const {tenantId, archiveDigest, people, rooms} = source;
  const entries = [...source.entries], actors = new Map(), channels = [], messages = [];
  const associations = new Map(), directory = new Map(people.map(row => [row.id,row]));
  const mark = (kind, key, reason = null) => entries.push({kind, key:String(key), reason});
  for (const row of people) {
    const result = admitted.find(p => p.sourceId === row.id);
    teamsCheck(result && (typeof result.id === 'string' || typeof result.reason === 'string'), 'destination did not reconcile a person');
    if (result.id) associations.set(row.id, result.id);
    mark('user',row.id,result.reason);
  }
  const storeActor = id => {
    const record = source.actors.get(id), userId = record.teams.userId;
    const person = directory.get(userId);
    actors.set(id,{sourceId:id, association:associations.get(userId) ?? null, sourceRecord:{...record,
      ...(person ? {profile:{email:person.email}} : {})}});
  };
  for (const room of rooms) {
    const owners = room.members.filter(m => m.owner).map(m => m.userId).sort();
    const manager = room.kind === 'channel' && owners.length ? teamsId('user',tenantId,owners[0]) : null;
    const members = room.members.map(m => associations.get(m.userId)).filter(Boolean).sort();
    const history = room.kind === 'chat' ? room.members.map(m => m.history) : room.members.map(m => m.history).filter(Boolean);
    const cutoff = history.every(Boolean) ? history.map(time => /^0001-01-01T00:00:00(?:\.0{1,7})?(?:Z|\+00:00)$/.test(time) ? '0.0000000' : graphTime(time,7)).sort(compareSourceTimestamps).at(-1) : null;
    const reason = room.unsupported || room.reason || (members.length > (room.kind === 'chat' ? 50 : 1000) || members.length !== room.members.length || new Set(members).size !== members.length ? 'audience-not-exactly-admitted' : null) ||
      (room.kind === 'channel' && !manager ? 'source-channel-owner-unavailable' : null) ||
      (history.length && !cutoff ? 'chat-history-start-not-supplied' : null) ||
      (typeof room.name !== 'string' || !room.name.trim() || room.name.length > 80 || !room.name.isWellFormed() ? 'conversation-name-not-representable' : null);
    if (!room.missing) mark(room.kind,room.scope,reason);
    if (room.kind === 'channel') {
      for (const [i,id] of owners.entries()) mark('channelOwner',room.scope+':'+id,reason || (i ? 'nook-has-one-channel-manager' : null));
    }
    for (const member of room.members) mark('membership',member.key,reason);
    if (!reason) {
      const sourceMembers = room.members.map(m => teamsId('user',tenantId,m.userId));
      for (const member of room.members) storeActor(source.actor({user:{id:member.userId}}));
      const topic = typeof room.topic === 'string' && room.topic===room.topic.trim() && room.topic.isWellFormed() && room.topic.length <= 500 ? room.topic : null;
      if (room.topic) mark('channelDescription',room.scope,topic === null ? 'channel-description-not-representable' : null);
      channels.push({sourceId:room.id, name:room.name, members, guestMembers:[],
        sourceRecord:{id:room.id, visibility:room.kind === 'channel' ? 'private' : room.category === 'oneOnOne' ? 'dm' : 'group-dm', members:sourceMembers, nookSource:'teams',
          teams:{tenantId,manager,id:room.graphId,teamId:room.teamId ?? null,category:room.category,archived:room.archived,description:topic ?? ''}}});
    }
    if (reason && room.topic) mark('channelDescription',room.scope,reason);
    // Graph scopes reply IDs to the parent thread. A root with the same
    // opaque ID is a separate record. Never resolve a parent through a reply.
    const roots = new Map(), rows = new Map(), withheld = new Map();
    for (const row of room.rows) {
      teamsCheck(graphId(row.id) && (row.replyToId == null || graphId(row.replyToId)), 'invalid Graph message ID');
      teamsCheck(!('replies' in row || 'hostedContents' in row) && !Object.keys(row).some(k => k.endsWith('@odata.nextLink')),
        'expanded Graph message collections require separate inventory');
      const identity = teamsMessageId(row.id,row.replyToId);
      if (!rows.has(identity)) {
        rows.set(identity,row);
        if (row.replyToId == null) roots.set(row.id,row);
        continue;
      }
      teamsCheck(importDigest(rows.get(identity)) === importDigest(row),'conflicting Graph records for '+row.id);
      const key = room.scope + ':' + identity + ':duplicate:' + entries.length;
      mark('message',key,'duplicate-graph-record');
      accountBlockedMessage(row,(kind,part,why) => mark(kind,key+':'+part,why),'duplicate-graph-record');
    }
    for (const [id,row] of rows) {
      const unsupported = reason || (cutoff && compareSourceTimestamps(graphTime(row.createdDateTime,7),cutoff) < 0 ? 'before-common-chat-history-start' : null) ||
        (row.policyViolation != null ? 'graph-message-policy-restriction' : null) ||
        (row.messageType !== 'message' || row['@odata.type'] && row['@odata.type'] !== '#microsoft.graph.chatMessage' || row.visibleTo || row.recipient ? 'system-or-targeted-message' : null) ||
        (!source.actor(row.from) ? 'graph-message-author-unavailable' : null);
      if (unsupported) withheld.set(id,unsupported);
    }
    for (const [id,row] of rows) {
      const key = room.scope + ':' + (row.replyToId == null ? '' : row.replyToId + ':') + row.id, parent = roots.get(row.replyToId);
      const omit = (kind,part,why) => mark(kind,key+':'+part,why);
      let ordinal=0;
      const note = (kind,why) => mark(kind,key+':'+ordinal++,why);
      const why = withheld.get(id) || (row.replyToId != null && (!parent || withheld.has(teamsMessageId(row.replyToId))) ? 'thread-root-unavailable' : null);
      if (why) {
        mark('message',key,why);
        accountBlockedMessage(row,omit,why);
        continue;
      }
      const user = source.actor(row.from);
      const record = teamsMessage(row,source.actor,note,omit);
      record.user = user;
      if (parent) record.thread_ts = graphTime(parent.createdDateTime);
      mark('message',key);
      storeActor(user);
      for (const reaction of record.reactions) storeActor(reaction.users[0]);
      const prefix = tenantId+':'+room.id+':';
      messages.push({key:prefix+id,channel:room.id,sourceActor:user,sourceTimestamp:record.ts,
        threadRoot:parent ? prefix+teamsMessageId(parent.id) : null,body:record.text,sourceRecord:record,files:[]});
    }
  }
  const reconciliation = teamsReceipt(entries);
  const blockers = channels.length ? [] : [{kind:'channel',key:'selection',reason:'no-conversation-with-a-complete-audience'}];
  const capture = {sourceType:'teams',namespace:tenantId,archiveDigest,channels,actors:[...actors.values()],messages,blockers,blocked:!!blockers.length,
    omissions:reconciliation.omissions,omissionDigest:importDigest(reconciliation.omissions),omissionsAccepted:true,
    counts:{channels:channels.length,actors:actors.size,messages:messages.length,files:0,bytes:0,omissions:reconciliation.omissions.length},reconciliation};
  return {...capture,digest:importDigest(capture)};
}
