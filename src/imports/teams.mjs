import { parseFragment } from 'parse5';
import { importDigest } from '../family/team-chat/import-capture.mjs';
import { strictJson } from './json.mjs';
import { assertSlackEffect } from './policy.mjs';
import { normalizedEmail } from './slack.mjs';
import { compareSourceMessages } from './timestamps.mjs';
import { sha256 } from './zip.mjs';

const check = (ok, reason) => { if (!ok) throw Error('TEAMS_INVALID: ' + reason); };
const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value, max) => typeof value === 'string' && value.isWellFormed() && value.length <= max && !value.includes('\0');
const graphId = value => text(value, 512) && value.trim() === value && value.length > 0;
const tenantId = value => typeof value === 'string' && /^[a-z0-9-]{1,128}$/i.test(value);
const displayName = value => text(value, 400) && value.trim() ? value.trim() : null;
const identifier = value => 'teams-' + importDigest(value).slice(0, 40);
export const teamsMessageKey = (tenant, channel, id, parent) =>
    `${tenant}:${channel}:${identifier(parent ?? id)}${parent ? ':' + identifier(id) : ''}`;
export const teamsTargetId = (tenant, kind, key) => identifier([tenant, kind, key]);
const sourceChannelId = (tenant, team, channel) => identifier([tenant, team, channel]);
const sourceActorId = (tenant, kind, id) => identifier([tenant, kind, id]);
export const teamsExportAuthority = 'owner-confirmed-offline';

function omitFields(record, consumed, omit, label) {
    const fields = Object.keys(record).filter(key => !consumed.includes(key)
        && record[key] != null && !(Array.isArray(record[key]) && !record[key].length));
    if (!fields.length) return;
    const names = fields.filter(key => /^[a-z@][a-z0-9@._-]{0,63}$/i.test(key)).sort();
    const count = fields.length - names.length;
    if (count) names.push(count + ' nonstandard field names');
    omit(`Graph ${label} fields omitted: ${names.join(', ')}`);
}

function hasHistoryLimits(record) {
    return ['visibleHistoryStartDateTime', 'historyStartDateTime', 'historyEndDateTime', '@odata.nextLink']
        .some(field => record?.[field] != null);
}

function timestamp(value) {
    const match = typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.(\d{1,7}))?(?:Z|[+-]\d\d:\d\d)$/.exec(value);
    const ms = match ? Date.parse(value) : NaN;
    check(Number.isSafeInteger(ms) && ms >= 0, 'invalid Graph message date');
    return Math.floor(ms / 1000) + '.' + (match[1] ?? '').padEnd(6, '0').slice(0, 6);
}

const blockElements = new Set(['div', 'p', 'li', 'blockquote', 'pre', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const excludedElements = new Set(['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'template', 'img']);
function messageBody(body, omit) {
    check(object(body) && text(body.content, 100000), 'Graph message body required');
    omitFields(body, ['content', 'contentType'], omit, 'body');
    if (body.contentType === 'text') return body.content;
    check(body.contentType === 'html', 'unsupported Graph message body type');
    omit('Graph HTML converted to plain text');
    function visit(node, depth) {
        check(depth <= 100, 'Graph rich text complexity');
        if (node.nodeName === '#text') return node.value;
        if (excludedElements.has(node.tagName)) { omit('embedded-html-content'); return ''; }
        if (node.tagName === 'a') omit('html-link-targets');
        if (node.tagName === 'br') return '\n';
        const content = (node.childNodes ?? []).map(child => visit(child, depth + 1)).join('');
        return blockElements.has(node.tagName) ? content + '\n' : content;
    }
    return visit(parseFragment(body.content), 0).replace(/\n$/, '');
}

/** Local reader for a single tenant's saved Graph channel message collections. */
export function inspectTeamsExport(bytes, localUsers = []) {
    const document = strictJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    check(object(document) && tenantId(document.tenantId)
        && Array.isArray(document.channels) && document.channels.length > 0 && document.channels.length <= 50, 'expected a tenant and 1–50 channels');
    const namespace = document.tenantId.toLowerCase();
    const channels = [], omissions = [], people = new Map(), seenChannels = new Set();
    omitFields(document, ['tenantId', 'channels'], reason => omissions.push({ kind: 'export', key: namespace, reason }), 'export');
    const person = (raw, kind, tenant = namespace, omit) => {
        const graph = raw ?? { id: 'unknown', displayName: 'Unknown Teams author' };
        check(graphId(graph.id), 'invalid Graph identity');
        const id = sourceActorId(tenant, kind, graph.id);
        const name = displayName(graph.displayName);
        const email = kind === 'user' && tenant === namespace && text(graph.email, 400) ? normalizedEmail(graph.email) : '';
        const existing = people.get(id);
        if (existing) {
            if (existing.name === graph.id && name) existing.name = name;
            if (!existing.profile.email && email) existing.profile.email = email;
            else if (email && existing.profile.email !== email) omit('Conflicting Graph email omitted; first supplied address retained');
        } else people.set(id, { id, name: name ?? graph.id, profile: { email },
            nookSource: 'teams', microsoftTeams: { id: graph.id, tenantId: tenant, kind }, ...(kind === 'application' ? { is_app_user: true } : {}) });
        return id;
    };
    for (const channel of document.channels) {
        check(object(channel) && graphId(channel.id) && graphId(channel.teamId)
            && text(channel.displayName, 80) && channel.displayName.trim(), 'invalid Graph channel');
        const id = sourceChannelId(namespace, channel.teamId, channel.id), name = channel.displayName.trim();
        check(!seenChannels.has(id), 'duplicate Graph channel');
        seenChannels.add(id);
        const omitChannel = reason => omissions.push({ kind: 'channel', key: id, reason, detail: `${name} — ${reason}` });
        if (channel.tenantId != null && (!tenantId(channel.tenantId) || channel.tenantId.toLowerCase() !== namespace)) {
            omitChannel('channel belongs to a different or invalid source tenant');
            continue;
        }
        if (!['standard', 'private'].includes(channel.membershipType)) { omitChannel('shared or unknown channel type'); continue; }
        const roster = channel.audience?.members;
        if (channel.audience?.complete !== true || hasHistoryLimits(channel.audience) || !Array.isArray(roster) || !roster.length || roster.length > 50
            || roster.some(member => !graphId(member?.userId) || hasHistoryLimits(member) || member.tenantId != null
                && (!tenantId(member.tenantId) || member.tenantId.toLowerCase() !== namespace))
            || new Set(roster.map(member => member.userId)).size !== roster.length) {
            omitChannel('historical audience unknown');
            continue;
        }
        const page = channel.messages;
        check(object(page) && Array.isArray(page.value) && page.value.every(object), 'Graph channel messages must have a value array');
        if (page['@odata.nextLink'] || page.value.some(message => message['@odata.nextLink'] || message['replies@odata.nextLink']
            || (message.messageType ?? 'message') === 'message' && !Array.isArray(message.replies)
            || Array.isArray(message.replies) && message.replies.some(reply => reply?.['@odata.nextLink']
                || reply?.['replies@odata.nextLink'] || reply?.replies != null && (!Array.isArray(reply.replies) || reply.replies.length)))) {
            omitChannel('saved Graph message or reply pages are incomplete');
            continue;
        }
        const omitMetadata = reason => omissions.push({ kind: 'metadata', key: id, reason });
        omitFields(channel, ['id', 'teamId', 'tenantId', 'displayName', 'membershipType', 'audience', 'messages'], omitMetadata, 'channel');
        omitFields(channel.audience, ['complete', 'members'], omitMetadata, 'audience');
        omitFields(page, ['value'], omitMetadata, 'message collection');
        const members = roster.map(member => {
            const key = sourceActorId(namespace, 'user', member.userId);
            const omit = reason => omissions.push({ kind: 'member', key, reason });
            omitFields(member, ['userId', 'displayName', 'tenantId', 'email'],
                omit, 'member');
            const actor = person({ ...member, id: member.userId }, 'user', namespace, omit);
            if (member.displayName != null && displayName(member.displayName) !== people.get(actor).name)
                omit('Graph member display name omitted; a different name was retained');
            if (member.email != null && !text(member.email, 400))
                omit('Invalid Graph member email omitted');
            return actor;
        }).sort();
        const messages = [], seenMessages = new Set();
        function add(message, root = null) {
            check(object(message) && graphId(message.id) && (message.replyToId ?? null) === (root?.sourceRecord.microsoftTeams.id ?? null),
                'invalid Graph reply relationship');
            const identity = message.channelIdentity;
            check(message.chatId == null && (identity == null || identity.teamId === channel.teamId && identity.channelId === channel.id),
                'Graph message belongs to a different conversation');
            const parent = message.replyToId ?? null;
            const key = teamsMessageKey(namespace, id, message.id, parent);
            check(!seenMessages.has(key), 'duplicate Graph message or reply');
            seenMessages.add(key);
            const omit = reason => omissions.push({ kind: 'message', key, reason });
            if (message.messageType !== undefined && message.messageType !== 'message') { omit('unsupported Graph message type'); return null; }
            const date = message.createdDateTime, ts = timestamp(date);
            const edited = message.lastEditedDateTime ?? null, deleted = message.deletedDateTime ?? null;
            const modified = message.lastModifiedDateTime ?? null;
            if (edited !== null) timestamp(edited);
            if (deleted !== null) timestamp(deleted);
            if (modified !== null) timestamp(modified);
            check(!root || compareSourceMessages({ channel: id, sourceTimestamp: ts, key }, root) > 0, 'reply predates its Graph root');
            const user = message.from?.user, application = message.from?.application;
            const tenant = user?.tenantId ?? namespace;
            check(tenantId(tenant), 'invalid Graph author tenant');
            const identityType = user?.userIdentityType;
            const userKind = identityType == null || ['aadUser', 'onPremiseAadUser'].includes(identityType) ? 'user' : 'external-user';
            const author = graphId(user?.id) ? user : graphId(application?.id) ? application : null;
            const fromUser = !!author && author === user;
            const actor = fromUser ? person(author, userKind, tenant.toLowerCase(), omit)
                : author ? person(author, 'application', namespace, omit) : person(null, 'unknown', namespace, omit);
            if (!author) omit('Graph author identity missing or unsupported');
            const authorName = displayName(author?.displayName);
            if (author) omitFields(author, ['id', ...(authorName === null ? [] : ['displayName']), ...(fromUser ? ['tenantId'] : []),
                ...(fromUser && userKind === 'user' && tenant.toLowerCase() === namespace && text(author.email, 400) ? ['email'] : [])], omit, 'author identity');
            if (object(message.from)) omitFields(message.from, fromUser ? ['user'] : author ? ['application'] : [], omit, 'sender');
            if (object(identity)) omitFields(identity, ['teamId', 'channelId'], omit, 'channel identity');
            if (deleted !== null && message.body != null) omit('Deleted Graph message body omitted');
            const body = deleted !== null ? '' : messageBody(message.body, omit);
            const unsupportedCollections = ['attachments', 'hostedContents', 'mentions', 'reactions', 'messageHistory'];
            for (const field of unsupportedCollections) {
                check(message[field] == null || Array.isArray(message[field]), 'invalid Graph ' + field);
                if (message[field]?.length || message[field + '@odata.nextLink'])
                    omit(`Graph ${field} omitted (${message[field]?.length ?? 0} saved${message[field + '@odata.nextLink'] ? ', more pages indicated' : ''})`);
            }
            omitFields(message, ['id', 'replyToId', 'messageType', 'createdDateTime', 'lastEditedDateTime', 'lastModifiedDateTime',
                'deletedDateTime', 'from', 'body', 'channelIdentity', 'chatId', 'replies', ...unsupportedCollections,
                ...unsupportedCollections.map(field => field + '@odata.nextLink')], omit, 'message');
            const row = { key, channel: id, sourceActor: actor, sourceTimestamp: ts, threadRoot: root?.key ?? null, body, files: [],
                sourceRecord: { type: 'message', user: actor, ts, text: body, nookSource: 'teams',
                    ...(root ? { thread_ts: root.sourceTimestamp } : {}), ...(edited !== null ? { edited: { ts: timestamp(edited) } } : {}),
                    microsoftTeams: { id: message.id, tenantId: namespace, channelSourceId: id, replyToId: parent, createdDateTime: date,
                        ...(authorName !== null ? { authorName } : {}), lastEditedDateTime: edited,
                        ...(modified !== null ? { lastModifiedDateTime: modified } : {}), deletedDateTime: deleted } } };
            messages.push(row);
            return row;
        }
        for (const message of page.value) {
            check(message.replies === undefined || Array.isArray(message.replies), 'Graph replies must be an expanded array');
            const root = add(message);
            if (root) for (const reply of message.replies ?? []) add(reply, root);
            else if (message.replies?.length) omissions.push({ kind: 'thread', key: teamsMessageKey(namespace, id, message.id, null),
                reason: `Root message omitted along with ${message.replies.length} replies` });
        }
        channels.push({ sourceId: id, name, messageCount: messages.length, visibility: 'private', members, messages,
            sourceRecord: { id, name, visibility: 'private', members, nookSource: 'teams',
                microsoftTeams: { id: channel.id, tenantId: namespace, teamId: channel.teamId, membershipType: channel.membershipType, historicalAudienceSupplied: true } } });
    }
    const actors = [...people.values()].map(record => {
        const { email } = record.profile;
        const externalOnly = record.microsoftTeams.kind !== 'user' || record.microsoftTeams.tenantId !== namespace;
        const candidates = !externalOnly && email ? localUsers.filter(user => user.active && normalizedEmail(user.email) === email).map(user => user.id) : [];
        return { sourceId: record.id, label: record.name, graphId: record.microsoftTeams.id, email, externalOnly, candidates, match: candidates.length === 1 ? 'suggested' : 'unmapped' };
    });
    return { sourceType: 'teams', namespace, archiveDigest: sha256(bytes), channels, people, actors, omissions };
}

export function publicTeamsInspection({ namespace, channels, actors, omissions }) {
    return { sourceType: 'teams', namespace, channels: channels.map(({ messages, sourceRecord, ...channel }) => channel),
        actors, omissions, completeness: 'unknown', sourceAuthenticityVerified: false };
}

export function captureTeamsExport(inspected, review, localUsers) {
    const { namespace, archiveDigest } = inspected;
    const users = new Map(localUsers.filter(user => user.active).map(user => [user.id, user]));
    check(review?.namespace === namespace && object(review.actors) && Array.isArray(review.channels)
        && Array.isArray(review.acceptedOmissions) && review.delta === undefined, 'review and source tenant required');
    check(review.exportAuthorized === true, 'confirm authorization to import this saved Graph export');
    const decisions = new Map(inspected.actors.map(actor => {
        const choice = review.actors[actor.sourceId];
        check(Object.hasOwn(review.actors, actor.sourceId) && (choice === null || !actor.externalOnly && users.has(choice)), 'explicit active identity mapping required');
        return [actor.sourceId, choice];
    }));
    const selected = new Map(review.channels.map(choice => [choice.sourceId, choice]));
    check(selected.size === review.channels.length && [...selected.keys()].every(id => inspected.channels.some(channel => channel.sourceId === id)),
        'invalid channel selection');
    const channels = [], messages = [], usedActors = new Set(), omissions = [...inspected.omissions];
    const mappedSources = new Map(), collisions = new Set();
    for (const channel of inspected.channels.filter(channel => selected.has(channel.sourceId))) {
        for (const actor of channel.members) {
            const local = decisions.get(actor);
            if (!local) continue;
            if (mappedSources.has(local) && mappedSources.get(local) !== actor) collisions.add(local);
            mappedSources.set(local, actor);
        }
    }
    for (const channel of inspected.channels) {
        const { sourceId, sourceRecord } = channel, choice = selected.get(sourceId);
        if (!choice) { omissions.push({ kind: 'channel', key: sourceId, reason: 'not-selected' }); continue; }
        check(text(choice.name, 80) && choice.name.trim() && Array.isArray(choice.members), 'invalid destination');
        const members = channel.members.map(id => decisions.get(id)).sort();
        if (members.some(id => !id || users.get(id)?.mode !== 'member' || collisions.has(id))
            || importDigest(members) !== importDigest([...choice.members].sort())) {
            omissions.push({ kind: 'channel', key: sourceId, reason: 'historical audience not exactly mapped', detail: channel.name + ' — historical audience not exactly mapped' });
            continue;
        }
        channels.push({ sourceId, name: choice.name.trim(), members, guestMembers: [], sourceRecord });
        messages.push(...channel.messages);
        for (const actor of channel.members) usedActors.add(actor);
        for (const message of channel.messages) usedActors.add(message.sourceActor);
    }
    const actors = [...usedActors].sort().map(sourceId => ({ sourceId, association: decisions.get(sourceId), sourceRecord: inspected.people.get(sourceId) }));
    const uniqueOmissions = [...new Map(omissions.map(item => [importDigest(item), item])).values()];
    const omissionDigest = importDigest(uniqueOmissions);
    const blockers = channels.length ? [] : [{ kind: 'channel', key: 'selection', reason: 'no publishable selected channel' }];
    const sorted = messages.sort(compareSourceMessages);
    const capture = { sourceType: 'teams', namespace, archiveDigest, exportAuthority: teamsExportAuthority, channels, actors, messages: sorted, omissions: uniqueOmissions,
        omissionDigest, omissionsAccepted: !uniqueOmissions.length || review.acceptedOmissions.includes(omissionDigest),
        blockers, blocked: !!blockers.length, counts: { channels: channels.length, actors: actors.length, messages: sorted.length,
            threads: sorted.filter(message => message.threadRoot).length, files: 0, bytes: 0, omissions: uniqueOmissions.length } };
    return { ...capture, digest: importDigest(capture) };
}

export function assertTeamsCapture(capture) {
    const { namespace } = capture;
    check(tenantId(namespace) && namespace === namespace.toLowerCase() && capture.delta === undefined, 'invalid offline tenant capture');
    const channels = new Map(capture.channels.map(channel => [channel.sourceId, channel]));
    const actors = new Map(capture.actors.map(actor => [actor.sourceId, actor]));
    const messages = new Map(capture.messages.map(message => [message.key, message]));
    check(channels.size > 0 && channels.size === capture.channels.length && actors.size === capture.actors.length
        && messages.size === capture.messages.length, 'missing or duplicate reviewed identity');
    for (const channel of channels.values()) check(channel.sourceRecord.microsoftTeams?.tenantId === namespace, 'channel tenant changed');
    for (const actor of actors.values()) {
        check(actor.association === null || actor.sourceRecord.microsoftTeams?.tenantId === namespace, 'external author cannot be mapped');
    }
    for (const message of messages.values()) {
        const graph = message.sourceRecord.microsoftTeams;
        check(graph?.tenantId === namespace && graph.channelSourceId === message.channel && channels.has(message.channel)
            && actors.has(message.sourceActor), 'message tenant, channel or author changed');
        if (message.threadRoot) {
            const root = messages.get(message.threadRoot);
            check(root && root.channel === message.channel && !root.threadRoot && root.sourceTimestamp === message.sourceRecord.thread_ts
                && compareSourceMessages(root, message) < 0, 'reviewed Graph reply root unavailable');
        }
    }
}

export function assertTeamsReview(workspace, capture, review) {
    const { digest, ...contents } = capture;
    check(workspace === capture.namespace && review?.namespace === workspace && review.exportAuthorized === true
        && capture.exportAuthority === teamsExportAuthority, 'invalid reviewed Teams tenant or export authorization');
    check(digest === importDigest(contents) && Array.isArray(capture.omissions)
        && capture.omissionDigest === importDigest(capture.omissions)
        && (!capture.omissions.length || Array.isArray(review.acceptedOmissions) && review.acceptedOmissions.includes(capture.omissionDigest)),
        'reviewed Teams capture or omission acknowledgement changed');
}

/** Recheck provider identity and private audience bindings at durable admission. */
export function assertTeamsEffect(kind, value) {
    const source = value.sourceRecord, graph = source?.microsoftTeams, tenant = graph?.tenantId;
    check(source?.nookSource === 'teams' && graphId(graph?.id) && typeof tenant === 'string' && value.job.startsWith('teams-'), 'source binding changed');
    assertSlackEffect(kind, value);
    if (kind === 'channel') {
        check(value.kind === 'private' && value.guestMembers.length === 0 && source.visibility === 'private'
            && graph.historicalAudienceSupplied === true && ['standard', 'private'].includes(graph.membershipType) && graphId(graph.teamId)
            && source.id === value.sourceId && value.sourceId === sourceChannelId(tenant, graph.teamId, graph.id)
            && value.id === teamsTargetId(tenant, 'channel', value.sourceId), 'channel binding changed');
    } else if (kind === 'actor') {
        check(value.sourceId === sourceActorId(tenant, graph.kind, graph.id) && (graph.kind === 'user' || value.association === null), 'identity binding changed');
    } else {
        check(graph.replyToId === null || graphId(graph.replyToId), 'invalid Graph parent identity');
        if (graph.lastModifiedDateTime != null) timestamp(graph.lastModifiedDateTime);
        if (graph.lastEditedDateTime != null) check(source.edited?.ts === timestamp(graph.lastEditedDateTime), 'Graph edit timestamp changed');
        if (graph.authorName !== undefined) check(displayName(graph.authorName) === graph.authorName, 'invalid Graph author display name');
        const key = teamsMessageKey(tenant, graph.channelSourceId, graph.id, graph.replyToId);
        const parent = graph.replyToId ? teamsTargetId(tenant, 'message', teamsMessageKey(tenant, graph.channelSourceId, graph.replyToId, null)) : null;
        check(value.files.length === 0 && value.key === key && value.id === teamsTargetId(tenant, 'message', key)
            && value.conversation === teamsTargetId(tenant, 'channel', graph.channelSourceId) && value.parent === parent
            && value.sourceTimestamp === timestamp(graph.createdDateTime)
            && (graph.deletedDateTime === null || timestamp(graph.deletedDateTime) && value.body === ''), 'message binding changed');
    }
}
