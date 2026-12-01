import { importDigest } from '../family/team-chat/import-capture.mjs';
import { notionCsv } from './notion-csv.mjs';
import { notionAttachment, notionReject, readNotionZip, referencedAssets } from './notion-files.mjs';
import { assertSlackCaptureAdmitted } from './policy.mjs';

const pageName = /(?:^|\/)([^/]+) ([a-f0-9]{32})\.md$/i;
const databaseName = /(?:^|\/)([^/]+) ([a-f0-9]{32})(_all)?\.csv$/i;
const channelName = 'Notion history';
const channelId = 'notion-history';
const actor = 'notion-export';
const original = { id: actor, name: 'Notion export' };
const recordLimit = 10000;
const bodyLimit = 8000;
const sourceLimits = [
    { kind: 'Author and timestamps', key: 'Markdown and CSV metadata', reason: 'Original authors and source dates are unavailable as history metadata. CSV people and date properties stay as text.' },
    { kind: 'Workspace structure', key: 'Notion hierarchy, views and access', reason: 'Page paths and links are kept as text. Database views, linked relations, comments, revision history, sharing rules and workspace roles do not become Nook records.' },
    { kind: 'Page formatting', key: 'Markdown, checklists, embeds and callouts', reason: 'Markup and checklist syntax stay as text, including exported HTML callouts. Links and embeds are never fetched and checklists do not create work.' },
];
const utf8 = new TextDecoder('utf-8', { fatal: true });
function readText(bytes, path) {
    let text;
    try { text = utf8.decode(bytes); } catch { notionReject(`invalid UTF-8 in ${path}`); }
    if (text.includes('\0')) notionReject(`invalid text in ${path}`);
    return text;
}

function splitBody(text) {
    const chunks = [];
    while (text.length > bodyLimit) {
        const newline = text.lastIndexOf('\n', bodyLimit - 1);
        const boundary = newline >= bodyLimit / 2 ? newline + 1 :
            /[\uD800-\uDBFF]/.test(text[bodyLimit - 1]) ? bodyLimit - 1 : bodyLimit;
        chunks.push(text.slice(0, boundary));
        text = text.slice(boundary);
    }
    chunks.push(text);
    return chunks;
}

export function inspectNotionArchive(bytes) {
    const archive = readNotionZip(bytes);
    const paths = [...archive.files.keys()].sort();
    const entries = paths.filter(path => pageName.test(path) || databaseName.test(path));
    if (!entries.length) notionReject('expected Notion page or database filenames in a Markdown & CSV ZIP');
    const used = new Set(entries), identities = new Set(), records = [], omissions = [...sourceLimits];
    const counts = { pages: 0, databases: 0, rows: 0, files: 0 };
    function omit(kind, key, reason) {
        if (omissions.length >= recordLimit) notionReject('too many omitted entries; export fewer pages');
        omissions.push({ kind, key, reason });
    }
    function add(id, body, path, files = []) {
        if (identities.has(id)) notionReject(`duplicate Notion page or database in ${path}`);
        identities.add(id);
        const chunks = splitBody(body);
        if (records.length + chunks.length > recordLimit) notionReject('too many history entries; export fewer pages');
        chunks.forEach((part, index) => records.push({ id: `${id}-${index}`, path, body: part, files: index === 0 ? files : [], parent: index === 0 ? null : `${id}-0` }));
    }
    function supplied(path, text) {
        const files = [];
        for (const target of referencedAssets(text, path)) {
            if (pageName.test(target) || databaseName.test(target)) {
                if (!used.has(target)) omit('Page link', target, 'Linked page or database is outside this export; link kept as text.');
                continue;
            }
            const data = archive.files.get(target);
            if (!data) {
                omit('File reference', target, 'No file bytes at this path in the ZIP; reference kept as text.');
                continue;
            }
            used.add(target);
            const file = notionAttachment(target, data);
            if (file && files.length < 5) files.push(file);
            else omit('File', target, 'Attachment exceeds the importer limits for size, filename or files per entry.');
        }
        counts.files += files.length;
        return files;
    }
    for (const path of entries) {
        const text = readText(archive.files.get(path), path);
        const page = path.match(pageName);
        if (page) {
            counts.pages++;
            const title = page[1];
            const firstLine = text.split(/\r?\n/, 1)[0];
            add('page-' + page[2].toLowerCase(), firstLine === '# ' + title ? text : title + '\n\n' + text, path, supplied(path, text));
            continue;
        }
        const [, title, id, all] = path.match(databaseName);
        const table = 'db-' + id.toLowerCase() + (all ? '-all' : '');
        if (identities.has(table)) notionReject(`duplicate database view in ${path}`);
        identities.add(table);
        counts.databases++;
        const rows = notionCsv(text, path);
        const headers = rows.next().value;
        if (!headers || headers.some(header => !header.trim())) notionReject(`missing CSV property names in ${path}`);
        const occurrences = new Map();
        for (const row of rows) {
            counts.rows++;
            const hash = importDigest([headers, row]);
            const occurrence = occurrences.get(hash) ?? 0;
            occurrences.set(hash, occurrence + 1);
            add(`${table}-${hash}-${occurrence}`, title + '\n\n' + headers.map((header, index) => `${header}: ${row[index]}`).join('\n'), path, supplied(path, row.join('\n')));
        }
        if (!occurrences.size) add(table + '-empty', title + '\n\n' + headers.join('\n'), path);
    }
    for (const path of paths) if (!used.has(path)) {
        if (/(?:^|\/)index\.html$/i.test(path)) omit('Navigation', path, 'Archive index is omitted; the page and database entries carry their own paths.');
        else omit('Archive entry', path, 'No supported page, database or attachment relationship for this entry.');
    }
    return { sourceType: 'notion', archiveDigest: archive.archiveDigest, records, counts, actors: [], omissions };
}

export function captureNotionArchive(inspected, review, owner) {
    const { namespace } = review;
    if (typeof namespace !== 'string' || !/^[A-Za-z0-9_.-]{1,128}$/.test(namespace)) notionReject('enter a stable source workspace namespace');
    const { archiveDigest, omissions } = inspected;
    const omissionDigest = importDigest(omissions);
    const channels = [{ sourceId: channelId, name: channelName, members: [owner], guestMembers: [], sourceRecord: { id: channelId, nookSource: 'notion' } }];
    const actors = [{ sourceId: actor, association: null, sourceRecord: original }];
    const key = id => `${namespace}:${channelId}:${id}`;
    const timestamps = new Map();
    const messages = inspected.records.map((record, index) => {
        // The native history engine orders decimal seconds. Use sequence-only
        // values here; projection uses the import date instead of a source date.
        const ts = '0.' + String(index + 1).padStart(6, '0');
        timestamps.set(record.id, ts);
        const files = record.files;
        return {
            key: key(record.id), channel: channelId, sourceActor: actor, sourceTimestamp: ts,
            threadRoot: record.parent ? key(record.parent) : null, body: record.body, files,
            sourceRecord: { type: 'message', user: actor, ts, text: record.body, nookSource: 'notion',
                notion: { id: record.id, path: record.path },
                ...(record.parent ? { thread_ts: timestamps.get(record.parent) } : {}),
                files: files.map(file => ({ id: file.sourceId, name: file.name, mimetype: file.mime, size: file.size, sha256: file.sha256 })) },
        };
    });
    const capture = {
        sourceType: 'notion', namespace, archiveDigest, channels, actors, messages, omissions, omissionDigest,
        omissionsAccepted: review.acceptedOmissions?.includes(omissionDigest) === true,
        blocked: false, blockers: [], counts: { ...inspected.counts, messages: messages.length, channels: channels.length },
    };
    return { ...capture, digest: importDigest(notionDigestInput(capture)) };
}

function notionDigestInput(capture) {
    const { digest: _digest, messages, ...fields } = capture;
    return { ...fields, messages: messages.map(message => ({ ...message, files: message.files.map(({ bytes: _bytes, ...file }) => file) })) };
}

export function assertNotionCapture(capture, owner) {
    assertSlackCaptureAdmitted(capture);
    const [channel] = capture.channels, [author] = capture.actors;
    if (capture.channels.length !== 1 || channel.sourceId !== channelId || channel.name !== channelName
      || channel.members.length !== 1 || channel.members[0] !== owner || channel.guestMembers.length
      || importDigest(channel.sourceRecord) !== importDigest({ id: channelId, nookSource: 'notion' })
      || capture.actors.length !== 1 || author.sourceId !== actor || author.association !== null
      || importDigest(author.sourceRecord) !== importDigest(original) || capture.delta !== undefined
      || capture.digest !== importDigest(notionDigestInput(capture)) || capture.omissionDigest !== importDigest(capture.omissions)
      || !capture.messages.length || capture.messages.length > recordLimit) notionReject('reviewed owner-only capture changed');
    const prefix = `${capture.namespace}:${channelId}:`, roots = new Map(), messageKeys = new Set();
    for (const [index, message] of capture.messages.entries()) {
        const source = message.sourceRecord, id = source?.notion?.id;
        if (message.channel !== channelId || message.sourceActor !== actor || source?.nookSource !== 'notion'
          || typeof id !== 'string' || !/^(?:page|db)-[a-f0-9-]+(?:-all)?[a-z0-9-]*$/.test(id)
          || message.key !== prefix + id || messageKeys.has(message.key)
          || message.sourceTimestamp !== '0.' + String(index + 1).padStart(6, '0')
          || typeof message.body !== 'string' || message.body.length > bodyLimit
          || !(pageName.test(source.notion.path) || databaseName.test(source.notion.path))
          || (message.threadRoot ? !roots.has(message.threadRoot) || source.thread_ts !== roots.get(message.threadRoot) : source.thread_ts !== undefined)) notionReject('invalid historical entry');
        messageKeys.add(message.key);
        if (!message.threadRoot) roots.set(message.key, message.sourceTimestamp);
    }
}
