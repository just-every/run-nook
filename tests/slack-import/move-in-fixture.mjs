// Synthetic Slack all-conversations JSON ZIP. The source shapes follow
// https://slack.com/intl/en-gb/help/articles/220556107-How-to-read-Slack-data-exports
// and the documented message_deleted and user/file objects. All people and
// workspace links are invented. The optional files/ entry is a Nook companion.
import { pathToFileURL } from 'node:url';
import { writeFile } from 'node:fs/promises';
import { zipFixture } from './fixture.mjs';

const team = 'T02810001';
const first = Date.UTC(2025, 10, 2, 5, 30) / 1000;
const day = '2025-11-02';
const uid = i => 'U' + String(41000000 + i);
const id = {general: 'C41000001', design: 'C41000002', support: 'C41000003', archive: 'C41000004',
  empty: 'C41000005', shared: 'C41000006', finance: 'G41000001', dm: 'D41000001', group: 'G41000002'};
const range = (from, to) => Array.from({length: to - from}, (_, i) => uid(i + from));
const zones = [['America/New_York', -18000], ['Europe/Lisbon', 0], ['Asia/Kolkata', 19800], ['Pacific/Auckland', 46800]];
const names = ['Elena Ruiz', 'Māia Te Rangi', 'Renée Clarke', 'Samir Patil', 'Lucía Costa', 'Noah Brooks', 'Annika Lind', 'Jun Park'];
const domain = 'auroraloom.example.com';
export const companionBytes = Buffer.from('Aurora Loom release notes\nQA: café · 測試 · 🧵\n');
export const sourceOwner = 'elena@' + domain;

export function moveInFixture({ownerEmail = sourceOwner, companion = false, conflictingDuplicate = false} = {}) {
  const users = Array.from({length: 64}, (_, i) => {
    const real_name = names[i % names.length] + (i >= names.length ? ' ' + Math.floor(i / names.length + 1) : '');
    const [tz, tz_offset] = zones[i % zones.length];
    const email = i === 0 ? ownerEmail : i === 57 || i === 58 ? 'duplicate@' + domain : i === 59 || i === 63 ? undefined : 'person-' + i + '@' + domain;
    return {id: uid(i), team_id: team, name: 'aurora-' + i, real_name, deleted: i >= 60 && i <= 62,
      is_admin: i === 0 || i === 4, is_owner: i === 0, is_primary_owner: i === 0,
      is_restricted: i === 56, is_ultra_restricted: false, is_bot: i === 63, tz, tz_offset,
      profile: {real_name, display_name: real_name, ...(email ? {email} : {})}};
  });
  const channel = (key, name, members, flags = {}) => ({
    id: id[key], name, created: first - 86400, creator: uid(0), is_archived: false,
    members, ...flags, topic: {value: 'Aurora Loom ' + name, creator: uid(0), last_set: first - 60},
    purpose: {value: 'Company discussion', creator: uid(0), last_set: first - 80},
  });
  const channels = [
    channel('general', 'general', range(0, 56), {is_general:true}),
    channel('design', 'design', [uid(0), ...range(25, 57)]),
    channel('support', 'support', [uid(0), ...range(38, 63)]),
    channel('archive', 'old-launch', range(0, 10), {is_archived: true, previous_names: ['launch-2024']}),
    channel('empty', 'empty', range(0, 3)),
    channel('shared', 'supplier-connect', range(0, 3), {is_shared: true, is_ext_shared: true}),
  ];
  const groups = [channel('finance', 'finance', [uid(1), uid(2), uid(3)], {is_private: true})];
  const dms = [{id: id.dm, created: first - 3600, members: [uid(1), uid(2)]}];
  const mpims = [{id: id.group, created: first - 3600, members: [uid(0), uid(1), uid(3)]}];
  const msg = (i, account, text, extra = {}) => ({
    type: 'message', user: uid(account), ts: `${first + i * 60}.${String(i + 7).padStart(6, '0')}`, text, ...extra,
  });
  const general = Array.from({length: 240}, (_, i) => msg(i, i % 38,
    `Aurora Loom general update ${i}. Review batch ${(i * 29) % 113} before dispatch.`));
  const anchor = general[0];
  anchor.text = '  Cafe\u0301 · 日本語 · 👩🏽‍💻\nHandoff at 01:30.';
  anchor.thread_ts = anchor.ts;
  anchor.reply_count = 1;
  anchor.reactions = [{name: 'thumbsup', users: [uid(1), uid(2)], count: 3}];
  anchor.pinned_to = [id.general];
  anchor.is_starred = true;
  Object.assign(general[60], {text: 'Second 01:30 in New York. Done ✅', thread_ts: anchor.ts, parent_user_id: uid(0),
    edited: {user: general[60].user, ts: general[61].ts}});
  general[61].text = Array.from({length: 1000}, (_, i) => `QA note ${String(i).padStart(4, '0')} · café · 検品 · batch ${(i * 29) % 113}\n`).join('');
  general[62].text = 'Read <https://handbook.example.com/releases|the handbook> before signing off.';
  const file = (fileId, name, size) => ({id: fileId, name, title: name, mimetype: 'text/plain', filetype: 'text', size,
    user: uid(1), mode: 'hosted', is_external: false, url_private: `https://files.auroraloom.example.com/${fileId}/${name}`});
  general[70].files = [file('F41000001', 'release-notes.txt', companionBytes.length), file('F41000002', 'missing-notes.txt', 1234)];
  general[71].attachments = [{id: 1, fallback: 'Legacy release card', title: 'Release card', title_link: 'https://cards.example.com/release'}];
  general.push(structuredClone(general[5]));
  if (conflictingDuplicate) general.push({...general[5], text: 'Conflicting duplicate'});
  general.push(msg(241, 1, 'never present deleted content'), {
    type: 'message', subtype: 'message_deleted', hidden: true, ts: msg(242, 1, '').ts, deleted_ts: msg(241, 1, '').ts,
  });
  general.push(msg(243, 3, '<@U41000003> joined', {subtype: 'channel_join'}));
  const design = Array.from({length: 240}, (_, i) => msg(i, 25 + i % 32, `Design review ${i} · pattern ${(i * 19) % 103}`));
  const support = Array.from({length: 240}, (_, i) => msg(i, 38 + i % 25, `Support update ${i} · order ${(i * 31) % 107}`));
  const archive = Array.from({length: 50}, (_, i) => msg(i, i % 10, `Archive shipment ${i}`));
  archive.push(msg(51, 0, 'Channel archived', {subtype: 'channel_archive'}));
  const finance = [msg(3, 1, 'Restricted forecast · ¥17,000'), msg(4, 3, 'Forecast unchanged')];
  const direct = [msg(5, 2, 'Direct note · keep to participants')];
  const directGroup = [msg(6, 0, 'Group handoff · three participants')];
  const entries = [
    ['users.json', users], ['channels.json', channels], ['groups.json', groups], ['dms.json', dms], ['mpims.json', mpims],
    ['integration_logs.json', [{service_id: 'A41000001', service_type: 'incoming-webhook', service_name: 'Release feed'}]],
    [`general/${day}.json`, general], [`design/${day}.json`, design], [`support/${day}.json`, support],
    [`old-launch/${day}.json`, archive], [`finance/${day}.json`, finance], [`${id.dm}/${day}.json`, direct],
    [`${id.group}/${day}.json`, directGroup], [`supplier-connect/${day}.json`, [msg(9, 1, 'Slack Connect partner thread')]],
    ['canvases.json', [{id: 'F41000003', url: 'https://canvas.example.com/f/launch'}]],
    ...(companion ? [['files/F41000001/release-notes.txt', companionBytes]] : []),
  ];
  return {bytes: zipFixture(entries), users, channels, groups, dms, mpims, general, finance, direct, directGroup, id};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error('Pass an output ZIP path');
  await writeFile(process.argv[2], moveInFixture({companion: process.argv.includes('--with-companion')}).bytes, {flag: 'wx', mode: 0o600});
}
