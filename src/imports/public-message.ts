import {publicMattermostRecord} from './mattermost-public';

// Personal stars and file shares in other conversations belong to Slack's
// custodian copy. A Nook member sees only metadata for this conversation.
function slackFile(file: any, channel: string) {
    const {is_starred, shares, pinned_info, ...visible} = file;
    for (const field of ['channels', 'groups', 'ims', 'pinned_to']) {
        if (field in visible) visible[field] = Array.isArray(visible[field]) ? visible[field].filter(id => id === channel) : [];
    }
    if (pinned_info && Object.hasOwn(pinned_info, channel)) visible.pinned_info = {[channel]: pinned_info[channel]};
    if (shares) {
        visible.shares = {};
        for (const kind of ['public', 'private']) {
            if (shares[kind] && Object.hasOwn(shares[kind], channel)) visible.shares[kind] = {[channel]: shares[kind][channel]};
        }
    }
    return visible;
}

export function publicMessageRecord(record: any, job: string, key: string) {
    if (!job.startsWith('slack-') || !record) return publicMattermostRecord(record);
    const channel = key.split(':')[1];
    const {is_starred, ...visible} = record;
    if ('pinned_to' in visible) visible.pinned_to = Array.isArray(record.pinned_to) ? record.pinned_to.filter((id: string) => id === channel) : [];
    if (record.file) visible.file = slackFile(record.file, channel);
    if (Array.isArray(record.files)) visible.files = record.files.map((file: any) => slackFile(file, channel));
    return visible;
}
