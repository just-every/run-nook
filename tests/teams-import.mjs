import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { browserEmailSignIn } from './auth-support.mjs';
import { clickMessageAction } from './conversation-details.mjs';
import { keyed } from './dev-key.mjs';
import { importDoorClient, importUsers } from './import-door-support.mjs';

const primary = 'Teams pilot history';
const rootText = 'Teams launch & readiness';
const replyText = 'Teams saved reply';

function graphExport(tenantId, { extra = false } = {}) {
    const time = '2025-01-06T09:00:00.1234567Z';
    const ari = { id: 'graph-ari', displayName: 'Ari Teams', tenantId };
    const sam = { id: 'graph-sam', displayName: 'Sam Teams', tenantId };
    const message = (id, content, user, fields = {}) => ({
        id, messageType: 'message', createdDateTime: time, from: { user },
        body: { contentType: 'text', content }, ...fields,
    });
    const root = message('1740000000000', rootText, ari, {
        body: { contentType: 'html', content: '<p>Teams launch &amp; <strong>readiness</strong></p>' },
        replies: [message('1740000000000', replyText, sam, { replyToId: '1740000000000', lastEditedDateTime: '2025-01-06T09:01:00Z' })],
    });
    const members = [ari, sam].map(user => ({ userId: user.id, displayName: user.displayName, tenantId, roles: ['owner'] }));
    const channel = { teamId: 'source-team', id: '19:launch@thread.tacv2', displayName: primary, membershipType: 'standard',
        audience: { complete: true, members }, messages: { value: [root] } };
    const unknown = { ...channel, id: '19:unknown@thread.tacv2', displayName: 'Unknown Teams audience',
        audience: { members }, messages: { value: [message('unknown-root', 'Unpublished Teams marker', ari, { replies: [] })] } };
    const channels = [channel, unknown];
    if (extra) {
        root.subject = 'Graph announcement metadata';
        root.webUrl = 'https://teams.microsoft.test/launch';
        root.lastModifiedDateTime = '2025-01-06T09:03:00Z';
        root.replies[0].from.user = { ...sam, displayName: 'Sam at export' };
        root.attachments = [{ id: 'deck' }, { id: 'notes' }];
        root.reactions = [{ reactionType: 'like' }];
        channel.messages.value.push(message('deleted-root', 'Deleted Teams marker', ari, { deletedDateTime: '2025-01-06T09:02:00Z', replies: [] }));
        channels.push(
            { ...channel, id: '19:incomplete@thread.tacv2', displayName: 'Incomplete Teams archive',
                messages: { value: [root], '@odata.nextLink': 'https://graph.microsoft.test/remaining' } },
            { ...channel, id: '19:private@thread.tacv2', displayName: 'Teams member-only history', membershipType: 'private',
                audience: { complete: true, members: [members[1]] }, messages: { value: [message('private-root', 'Member-only Teams post', sam, { replies: [] })] } },
        );
    }
    return Buffer.from(JSON.stringify({ tenantId, channels }));
}

export async function teamsJourney({ origin, owner, member, outsider, sql, restart, request, validateArchive, check, withoutBrowser }) {
    await check('NOOK-042 Teams public import door: reviewed audiences, immutable history, retry and guarded undo', async () => {
        const door = importDoorClient({ origin, owner, source: 'teams', users: () => importUsers(sql) });
        const tenant = 'teams-synthetic-api', fixture = graphExport(tenant, { extra: true });
        await door.history({ actor: member, status: 403 });
        const mismatched = JSON.parse(fixture);
        mismatched.channels[0].messages.value[0].channelIdentity = { teamId: 'source-team', channelId: 'another-channel' };
        await assert.rejects(door.inspect(JSON.stringify(mismatched)), /belongs to a different conversation/);
        const foreign = JSON.parse(fixture);
        foreign.channels[0].tenantId = 'different-tenant';
        const foreignInspection = await door.inspect(JSON.stringify(foreign));
        assert.ok(!foreignInspection.channels.some(channel => channel.name === primary));
        assert.ok(foreignInspection.omissions.some(item => item.reason === 'channel belongs to a different or invalid source tenant'));
        const incomplete = JSON.parse(fixture);
        incomplete.channels[0].messages.value[0].replies[0]['replies@odata.nextLink'] = 'https://graph.microsoft.test/more';
        const incompleteInspection = await door.inspect(JSON.stringify(incomplete));
        assert.ok(!incompleteInspection.channels.some(channel => channel.name === primary));
        assert.equal(incompleteInspection.omissions.filter(item => item.reason === 'saved Graph message or reply pages are incomplete').length, 2);
        const limited = JSON.parse(fixture);
        limited.channels[0].audience.members[0].visibleHistoryStartDateTime = '2025-01-07T09:00:00Z';
        const limitedInspection = await door.inspect(JSON.stringify(limited));
        assert.ok(!limitedInspection.channels.some(channel => channel.name === primary));
        assert.ok(limitedInspection.omissions.some(item => item.detail === primary + ' — historical audience unknown'));
        const conflicting = JSON.parse(fixture);
        conflicting.channels[0].audience.members[0].email = 'roster@example.test';
        conflicting.channels[0].messages.value[0].from.user.email = 'historic@example.test';
        conflicting.channels[0].messages.value[1].body = { contentType: 'text', content: '', locale: 'en-US' };
        const conflictingInspection = await door.inspect(JSON.stringify(conflicting));
        assert.equal(conflictingInspection.actors.find(actor => actor.graphId === 'graph-ari').email, 'roster@example.test');
        assert.ok(conflictingInspection.omissions.some(item => item.reason === 'Conflicting Graph email omitted; first supplied address retained'));
        assert.ok(conflictingInspection.omissions.some(item => item.reason === 'Deleted Graph message body omitted'));
        const source = await door.inspect(fixture);
        assert.deepEqual(source.channels.map(c => c.name), [primary, 'Teams member-only history']);
        assert.deepEqual(source.omissions.filter(item => item.kind === 'channel').map(item => item.reason),
            ['historical audience unknown', 'saved Graph message or reply pages are incomplete']);
        assert.doesNotMatch(JSON.stringify(source), /Teams launch|Unpublished Teams marker|Deleted Teams marker/);
        const actors = Object.fromEntries(source.actors.map(actor => [actor.sourceId, actor.label === 'Ari Teams' ? owner.user.id : member.user.id]));
        const review = { namespace: tenant, actors, acceptedOmissions: [], exportAuthorized: true,
            channels: source.channels.map(channel => ({ sourceId: channel.sourceId, name: channel.name, members: channel.members.map(id => actors[id]) })) };
        await assert.rejects(door.prepare(source, { ...review, exportAuthorized: false }), /confirm authorization/);
        const widened = structuredClone(review);
        widened.channels[1].members.push(owner.user.id);
        const rejected = await door.prepare(source, widened);
        assert.equal(rejected.summary.counts.channels, 1);
        assert.ok(rejected.summary.omissions.some(item => item.reason === 'historical audience not exactly mapped'));
        const preview = await door.plan(source, review);
        assert.equal(preview.needsOmissionReview, true);
        assert.deepEqual(preview.counts, { channels: 2, actors: 2, messages: 4, threads: 1, files: 0, bytes: 0, omissions: 9 });
        for (const reason of ['Graph member fields omitted: roles', 'Graph HTML converted to plain text',
            'Deleted Graph message body omitted', 'Graph attachments omitted (2 saved)',
            'Graph reactions omitted (1 saved)', 'Graph message fields omitted: subject, webUrl']) {
            assert.ok(preview.omissions.some(item => item.reason === reason), reason);
        }
        assert.equal(preview.exportAuthority, 'owner-confirmed-offline');
        review.acceptedOmissions = [preview.omissionDigest];
        const prepared = await door.prepare(source, review);
        assert.doesNotMatch(JSON.stringify(prepared.packet), /Unpublished Teams marker|Deleted Teams marker|Graph announcement metadata|(?:graph|teams)\.microsoft\.test/);
        const unacknowledged = structuredClone(prepared.packet);
        unacknowledged.review.acceptedOmissions = [];
        await assert.rejects(door.upload(unacknowledged), /omission acknowledgement changed/);
        const plan = await door.plan(source, review);
        const retry = await door.plan(source, review);
        assert.equal(retry.planId, plan.planId);
        const get = async (path, actor = owner, status = 200) => (await request(path, { cookie: actor.cookie, status })).data;
        const attention = async () => {
            const { items, heldItems } = await get('/api/attention', member);
            return { items, heldItems };
        };
        const beforeAttention = await attention();
        assert.ok(!(await get('/api/conversations', member)).some(room => room.name === primary));
        await door.apply(plan);
        await restart();
        await door.finish(plan);
        const rooms = (await get('/api/conversations', member)).filter(room => room.id.startsWith('teams-'));
        assert.deepEqual(rooms.map(room => room.name).sort(), [primary, 'Teams member-only history'].sort());
        assert.ok(rooms.every(room => room.kind === 'private' && room.unread === 0));
        const room = rooms.find(room => room.name === primary), history = '/api/conversations/' + room.id + '/messages';
        const memberOnly = rooms.find(room => room.name === 'Teams member-only history');
        await get('/api/conversations/' + memberOnly.id + '/messages', owner, 403);
        await get(history, outsider, 403);
        assert.deepEqual((await get('/api/search?q=Unpublished%20Teams%20marker')).items, []);
        assert.deepEqual((await get('/api/unreads?conversation=' + room.id, member)).items, []);
        assert.deepEqual(await attention(), beforeAttention);
        const rows = await get(history, member);
        assert.equal(rows.length, 3);
        const root = rows.find(row => row.body === rootText), reply = rows.find(row => row.body === replyText);
        assert.equal(reply.parent, root.id);
        assert.notEqual(reply.id, root.id, 'Graph IDs are scoped to their thread and record type');
        assert.equal(root.created, '2025-01-06T09:00:00.123Z');
        assert.equal(root.provenance.sourceRecord.microsoftTeams.createdDateTime, '2025-01-06T09:00:00.1234567Z');
        assert.equal(root.provenance.sourceRecord.microsoftTeams.lastModifiedDateTime, '2025-01-06T09:03:00Z');
        assert.equal(root.authorName, 'Ari Teams');
        assert.equal(reply.authorName, 'Sam at export');
        assert.equal(reply.slack.edited, true);
        assert.equal(rows.filter(row => row.deleted && row.body === '').length, 1);
        assert.ok(rows.every(row => row.immutable && row.author === null));
        await validateArchive();
        await door.finish(retry);
        assert.deepEqual((await get(history, member)).map(row => row.id), rows.map(row => row.id));
        const compare = await door.request('plan', { uploadId: plan.uploadId, catchup: true }, { namespace: tenant, status: 409 });
        assert.match(compare.error, /only be applied as an initial import/);
        const native = (await request(history, { method: 'POST', cookie: owner.cookie,
            body: { parent: root.id, body: 'Later native Nook reply', intent: crypto.randomUUID() } })).data;
        const conflict = await door.request('undo', { planId: plan.planId }, { status: 409 });
        assert.match(conflict.error, /native_edit_conflict/);
        assert.equal((await get('/api/messages/' + native.id, member)).body, 'Later native Nook reply');
        assert.equal((await get(history, member)).length, rows.length + 1);
    });
    if (!withoutBrowser) await check('NOOK-042 Teams wizard uploads, reviews, applies, displays and undoes at both widths', async () => {
        const browser = await keyed(chromium).launch({ headless: true });
        try {
            for (const width of [1440, 390]) {
                const context = await browser.newContext({ viewport: { width, height: 900 } });
                try {
                    const page = await context.newPage();
                    await browserEmailSignIn(page, origin, 'nativeowner@example.test');
                    await page.goto(origin + '/imports');
                    await page.getByRole('link', { name: 'Import Microsoft Teams history' }).click();
                    await expect(page.getByRole('heading', { name: 'Bring your Microsoft Teams history into Nook' })).toBeVisible();
                    const file = page.getByLabel('Microsoft Teams export JSON');
                    await expect(file).toBeEnabled();
                    await file.setInputFiles({ name: 'channel-history.json', mimeType: 'application/json', buffer: graphExport('teams-browser-' + width) });
                    await expect(page.getByText('Unknown Teams audience — historical audience unknown')).toBeVisible();
                    await page.getByLabel(/Ari Teams/).selectOption(owner.user.id);
                    await page.getByLabel(/Sam Teams/).selectOption(member.user.id);
                    await page.getByRole('checkbox', { name: /Teams pilot history/ }).check();
                    await page.getByLabel('New channel name').fill('Browser Teams ' + width);
                    const preview = page.getByRole('button', { name: 'Preview exact import' });
                    await expect(preview).toBeDisabled();
                    await page.getByLabel('I am authorized to import this export for the reviewed audiences').check();
                    await preview.click();
                    await expect(page.getByRole('heading', { name: 'Named omissions' })).toBeVisible();
                    await expect(page.getByText('Graph HTML converted to plain text', { exact: false })).toBeVisible();
                    await expect(page.getByLabel('Compare with the previous import from this workspace')).toHaveCount(0);
                    const dryRun = page.getByRole('button', { name: 'Create dry run' });
                    await expect(dryRun).toBeDisabled();
                    await page.getByLabel('I reviewed and accept these exact omissions').check();
                    await dryRun.click();
                    await page.getByRole('button', { name: 'Apply reviewed plan' }).click();
                    await expect(page.getByRole('status').filter({ hasText: 'Historical import completed.' })).toBeVisible();
                    const rooms = await (await context.request.get(origin + '/api/conversations')).json();
                    const imported = rooms.find(room => room.name === 'Browser Teams ' + width);
                    assert.ok(imported);
                    await page.goto(origin + '/app?conversation=' + imported.id);
                    await expect(page.getByText(rootText, { exact: true })).toBeVisible();
                    await expect(page.getByText('Imported · read only', { exact: true })).toBeVisible();
                    await clickMessageAction(page.getByRole('button', { name: 'Open thread', exact: true }).first());
                    await expect(page.locator('.thread-log').getByText(replyText, { exact: true })).toBeVisible();
                    await page.goto(origin + '/imports?source=teams');
                    const job = page.locator('.import-job').filter({ has: page.getByRole('heading', { name: 'Browser Teams ' + width }) });
                    await job.getByRole('button', { name: 'Undo this import' }).click();
                    await expect(page.getByRole('status').filter({ hasText: 'Import undone:' })).toBeVisible();
                    const after = await (await context.request.get(origin + '/api/conversations')).json();
                    assert.ok(!after.some(room => room.id === imported.id));
                } finally { await context.close(); }
            }
        } finally { await browser.close(); }
    });
}
