# Channel policy and history

Open a channel’s **Details** to edit its settings. Its current manager can save a description of up to 2,000 characters, distinct from the topic. The description also appears in Browse public channels and travels with readable exports and operational backups.

If your installation configures a channel category, choose it at creation or
change it in **Details** as a current channel manager, owner or admin with
access. Find it in the Channels list, **Jump to…** and the public directory
search. The **Make public** preview shows the selected value that will become
visible in the public directory. Readable exports and operational backups
preserve the selected value.

## Workspace policy

Owners see a Workspace policy section in Channel details. Admins can read it; members and guests do not see it. Only owners can save it while delegation is unavailable.

Choose separately who may create public channels, create private channels and archive channels: owners, owners and admins, or all full members. Guests are excluded. Before an owner first saves a policy, full members can create channels and the existing channel management rules govern archive. Saving changes later operations, leaving existing channels and memberships intact. A stale policy version must be reloaded before saving. Each change has one administrator audit entry. Backups preserve the exact policy.

## Make a private channel public

A native private channel’s current manager can preview conversion in Details. The preview shows the visible message, attached-file, and note counts, the earliest message date, and how many current full members can gain access by joining. Once the channel is public, full workspace members can join and read its entire history. People can keep copies of what they read. Read the preview and explicitly confirm the disclosure to proceed. New history or a membership change requires a fresh preview.

Conversion keeps current members, posts a visible system notice and records an administrator audit entry. The manager must be permitted to post the notice. Erased content stays erased and is excluded from the visible counts. Imported channels, channels moved from group DMs and channels with retained-erasure bodies cannot currently be converted; their custody stays private. Legal holds remain unbuilt under NOOK-039.

## Make a public channel private

Open **Details** → **Make channel private** → **Preview who keeps access**, then confirm. The current channel manager can make this change. The preview lists everyone who will keep access, including guests with access to the channel. They keep the full history and its files. Other teammates can no longer find the channel in **Browse public channels** or join on their own. If the member list changes before you confirm, review it again.

Restore an archived channel before changing its visibility. For a default channel, remove it from **Team** → **Default channels** before making it private. If a workspace owner designated the channel for @everyone, ask them to clear it in **Workspace broadcasts**. Imported channels keep their original visibility.

Delegated policy permissions, custom roles and groups, guest expiry, invitation/domain policy and links, message edit/delete windows, custom emoji, group defaults and organization notification defaults remain incomplete. Existing posting and broadcast settings retain their own controls.

## Message retention

An owner who can read a public or private channel can open **Details → Message retention**. Enter a window of 1–3,650 days, or leave the field blank to keep messages indefinitely. **Preview expiry** shows how many messages are already due and lists messages with their expiry times, oldest first. Select **Save message retention** to apply the window. If the history or number of messages due changes before you save, preview the window again.

The worker uses each message’s original posting time. When a message expires, it removes the message text, revisions, attached files and forwarded copies, including copies forwarded to other conversations. A newer reply remains readable in its thread. Imported history and direct conversations have no channel retention setting. Turning expiry off stops future deletions. Operational backups preserve the window. After restoring to a new installation, open the workspace to rearm the worker.
