import { importDigest } from '../family/team-chat/import-capture.mjs';

const timestamp = value => typeof value === 'string' && /^\d{1,12}\.\d{6}$/.test(value);
const archiveEvents = new Set(['channel_archive', 'channel_unarchive', 'group_archive', 'group_unarchive']);

/** Reconcile only artifacts whose meaning the export establishes. Edits without
 * an ordinary final snapshot and conflicting copies still block the channel. */
export function slackExportEvents(rows) {
    const deleted = new Set(), seen = new Map();
    const reasons = rows.map(row => {
        if (row.type !== 'message') return null;
        if (archiveEvents.has(row.subtype)) return 'historical-archive-notice';
        if (row.subtype !== 'message_deleted' || !timestamp(row.deleted_ts)) return null;
        if (row.message !== undefined || row.previous_message !== undefined && row.previous_message?.ts !== row.deleted_ts) return null;
        deleted.add(row.deleted_ts);
        return 'slack-deletion-event';
    });
    return rows.map((row, index) => {
        if (reasons[index]) return reasons[index];
        if (row.type !== 'message' || row.subtype === 'message_changed' || row.subtype === 'message_deleted' || !timestamp(row.ts)) return null;
        if (deleted.has(row.ts)) return 'deleted-in-slack';
        const digest = importDigest(row), prior = seen.get(row.ts);
        if (prior === digest) return 'identical-source-row';
        if (!prior) seen.set(row.ts, digest);
        return null;
    });
}
