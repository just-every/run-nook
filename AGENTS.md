# Nook: agent instructions

Nook is a Run Edit Run seed at just-every/run-nook with the run site run-nook.com.
Run commands from the seed root. Use the exact `@runeditrun/rer` version in
`package.json` for package-mode seeds. For example, run
`npx -y --cache .rer-home/npm @runeditrun/rer@PIN dev` with the recorded pin.

## Launch for review

Run `rer dev` for a local look. It sets up a fresh checkout on its own.
Share the ready address and keep `RER_OPEN`, a sign-in credential, private to
the owner. Stop with `rer dev --stop` before building or verifying.

## Set up for a company

Run `rer install`, then `rer setup --answers PATH --non-interactive` with
a private mode-0600 JSON file keyed by `rer-setup.json`. Use the company's
approved details and owner mailbox. Keep answers, credentials and sign-in
links out of Git and logs. Use `rer dev` to check setup and sign-in locally.
Follow [bring-it-up](https://github.com/runeditrun/agent-harness/blob/main/skills/bring-it-up/SKILL.md)
for handover and owner approvals.

## Change, deploy and prove

Read `CONTRACT.md` and the seed notes below. Change the UI, rules, schema or
infrastructure to meet the company’s requirements. Run typecheck, the affected
journeys and `rer build`. Use the owner-approved account and settings for
`rer deploy`. After an authorized deployment, run `rer smoke` against that
environment and check the declared job and its cleanup. Use synthetic records
and local mail sinks during development. The owner handles provider sign-in
and payments.

## Take an update

Follow [take-update](https://github.com/runeditrun/agent-harness/blob/main/skills/take-update/SKILL.md)
to merge the release tag and rehearse schema changes on restored data.
For a rer pin move, run `node /path/to/base/foundation/pin-move.mjs --to VERSION`
from the seed root. Review the reported migrations and run the door tests.
Regenerate the edition source lock after the last source or documentation change.

## Agent door and data

Keep the shared [agent door](https://github.com/runeditrun/base/blob/main/modules/agent-door/ADOPTING.md)
and its declared conformance journey current with the rer pin. Enforce live
authority, scoped grants and consent at the server. Require native human
approval when the door declares it. Preserve audit and erasure guarantees.

Keep applied migrations byte-for-byte and put schema changes in new numbered
files. Back up before destructive work and rehearse restore in an empty
destination. Use the product’s signed-in move-in flow to review and reconcile
incoming records. Keep exports private and follow
[backup-and-restore](https://github.com/runeditrun/agent-harness/blob/main/skills/backup-and-restore/SKILL.md).
List new Markdown in `docs/site.json` as a page or GitHub-only file.

<!-- The sections above are Base's, regenerated from Base's foundation/template/AGENTS.md. Everything below is this seed's own and is kept as it is. -->

## Work on Nook

Read [README.md](README.md), [CONTRACT.md](CONTRACT.md),
[OPERATIONS.md](OPERATIONS.md) and [ACCEPTANCE.md](ACCEPTANCE.md).
Nook is the `team-workspace` catalogue seed and the `nook` agent surface.
Use `OWNER_EMAIL` and the `company` object for setup. The public home uses
the company name and public links. Optional `about` and `offers` go into
the staff welcome in `#welcome`. Always confirm the owner at `/setup`.
Use an owned mode-0600 deploy env file for mail settings, as in OPERATIONS.md.

Keep product policy in `src/family/team-chat`, sign-in and D1 access in
`src/platform`, and HTTP routing in `src/server.ts`. Every private read
and write checks the current session and conversation membership. Owners
and admins have no special access to another person's DM. Decisions keep
version history and only the assignee can accept a commitment. Imported
history creates no unread work, Attention, or notifications.

Refresh the paths in `base-copies.json` from Base. Keep Nook's theme in
`public/rer-theme.css` and its fonts and icon in the existing `public/`
assets and `src/base/font-head.ts`. Dev identity lives in `src/server.dev.ts`
and `src/dev/`. Open the private `RER_OPEN` link before using the local
persona routes. Invite real addresses only on an authorized hosted install.

After contract changes regenerate the acceptance views, run
`node src/base/contract-docs.mjs check`, and then run
`node scripts/edition-authoring/cli.mjs lock` after staging source changes.
Regenerate the tool inventory in `docs/agents.md` with
`pnpm integration:generate` when `agent-surface.json` changes.
Use isolated synthetic workspaces for tests. Keep `.dev.vars`, `.rer/`,
`.seed/`, `.wrangler/`, archives and credentials private.

Lander-Regenerate: node src/base/contract-docs.mjs write
