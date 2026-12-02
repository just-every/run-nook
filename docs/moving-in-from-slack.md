# Moving in from Slack

The owner can bring a supported Slack export into Nook through the `/imports` wizard. The import is reviewed before it changes the workspace.

## Move in with an agent

**Candidate on hold.** Two first imports can each activate their people before
one wins the history plan. A rejected ZIP can leave people with active workspace
access. The command also records those admissions under the configured owner's
session. The Business import grant does not cover roster admission.

Use the original Slack JSON export ZIP and the Slack workspace ID as the stable
namespace. Start Nook, finish its owner setup, and provide the configured
owner's session Cookie header value through a file with mode `0600`. Run the
command from the checkout with the Node version in `.node-version`.

```sh
node scripts/slack-move-in.mjs --origin http://127.0.0.1:8787 \
  --namespace SLACK_WORKSPACE_ID --file export.zip --owner-session-file PATH
```

The command prints a read-only JSON preview with a fingerprint, counts, and
an ID and reason for each omission. Review the counts and take a [Nook backup](backups.md)
before applying. Run the same command with `--approve PREVIEW_FINGERPRINT`
to approve the exact preview. The agent reads the ZIP locally, sends the reviewed
capture to Nook's ordinary import API, and returns the retained plan, job, and
destination IDs. An identical rerun reuses the completed job. Use the reviewed
catch-up workflow for a newer snapshot in the same namespace.

Active Slack people with unique usable addresses join as active Nook members
or guests. They use the workspace's ordinary sign-in method when they open
Nook. The import sends no mail and creates no invitations or sign-in
credentials. The configured owner keeps their existing account. Any other
Slack administrator joins as a member pending a separate role decision.
A duplicate address, unavailable identity, or existing account conflict is
listed for the owner. The command also lists people from other workspaces,
pending Slack invitees, and guests whose access would lose its expiry.
Slack time zones populate new people's profiles. People
are admitted before history is published, so a retry can resume a failed
history stage with the same accounts. History Undo removes the reviewed
history; people are managed from Team.

The agent selects up to 50 eligible conversations in export registry order and
lists additional conversations and their contents as omissions. The roster
preview accepts up to 1,000 eligible people. The agent uses exact active private rosters. Each channel can have up to 1,000 mapped members, and each DM can have up to 50 participants. A source DM with a guest is listed as an omission because Nook guests only enter scoped channels. Public history stays restricted to
the mapped roster and requires the configured owner to belong to that Slack
roster. Archived channels arrive read-only. Identical duplicate rows and
confirmed deletion artifacts are counted, and conflicting duplicates or
ambiguous changes block the selection. Missing file bytes and unsupported
metadata, directories, and integrations are named in the receipt. The tool
does not contact Slack or fetch any links.

## Review and apply in the browser

Upload the export ZIP, review the channel and person associations, choose the audience for each selected channel, and resolve every blocking diagnostic. Apply the reviewed selection. The import is resumable if the process stops, and the owner can inspect the result in channel history and search.

The importer accepts public channels and private channels, DMs, and group DMs with an exact active mapping of the supplied roster. Slack Connect shared channels and private conversations without an exact mapping are listed as exclusions. Imported messages remain attributed to their source identities and do not create native unread activity, attention or accepted commitments.

The review also prepares your cutover invitations from the export's member list. Each active member and guest gets one row with the Slack ID, name, address and a proposed Nook role: full members are proposed as members, guests stay guests limited to the channels you mapped, and Slack Workspace Owners and Admins are flagged so you can choose admin. Nobody is proposed as an admin or owner, and a member with no address in the export is listed as needing one, never guessed. Deactivated people and bots get no invitation, though their history still imports under the identity you reviewed. Only you can save these choices on an applied or pending pass. Saving sends nothing and creates no account or access; the choices stay with that pass, appear in your readable export and archive, and are withdrawn if you undo the pass or erase its authors. Sending invitations is a separate step.

## Files and historical details

Slack ZIP exports usually contain file links, not the actual bytes. The review lists each missing filename, source channel, message key and size, plus the number of missing references and their total known size. Run this on your computer to prepare the companion files:

```sh
node scripts/slack-files.mjs export.zip supplied-files
```

This command only lists unique references with their names, sizes and link hosts; it makes no download. Valid files already embedded in the ZIP are marked `supplied` and are not fetched or copied into a competing output path. Supply the remaining files under `supplied-files/files/FILE_ID-name`, or explicitly request fetching with your own token environment-variable name:

```sh
node scripts/slack-files.mjs export.zip supplied-files --fetch --token-env MY_SLACK_DOWNLOAD_TOKEN
```

Use your secret tooling to populate the variable you choose; do not put the token value in the command. Both flags are required. Fetching allows only HTTPS `files.slack.com` on the default port and checks every redirect before sending credentials. It uses the importer's archive and file limits, including 1 MiB per file and five combined file references per message. The [Slack import guide](../SLACK-IMPORT.md) lists the full bounds.

After interruption, rerun the same command. Completed downloads are verified against their saved digests and skipped; the interrupted file restarts from the beginning. Keep `.slack-files/` beside the downloaded `files/` directory for verification, but do not add it to your ZIP. The helper leaves the original ZIP unchanged. If companion files were produced, add only `files/` to a copy of your export and upload the copy:

```sh
cp export.zip export-with-files.zip
(cd supplied-files && zip -r ../export-with-files.zip files)
```

If all files were already supplied, upload the original ZIP without this step. Alternatively, choose **Import without these missing files** and preview again. Every affected message remains visible with `file not supplied: <name>`. This choice is part of the exact reviewed plan. The wizard never fetches Slack links.

Bot and app posts keep their source names and remain external, including when an account association was submitted. Replies and thread broadcasts retain their root, source user mentions show imported names, reactions remain read-only counts, reminder descriptions stay quiet historical text, and current edited text is marked **edited in Slack**. Membership, topic, purpose, rename and pin/unpin system notices are skipped and counted by kind. Unknown types or subtypes name the affected channel and prevent applying that selection. An empty source channel can become an empty private destination.

## Undo

The owner can undo an import while the original channel audience and imported history have not changed in ways that block reversal. Undo removes only the import's own records, files and conversations. It does not delete later native work.

For the exact supported export files, file limits, diagnostics and undo rules, read the [Slack import guide](../SLACK-IMPORT.md).
