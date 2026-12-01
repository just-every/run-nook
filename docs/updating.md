# Updating and deploying

Run these commands from your Nook checkout. You need npm and Git; `rer` manages the pinned Node and pnpm versions Nook needs.

## Choose release or latest source

For a new checkout, one line installs `rer`, clones the latest source from `main` and starts it:

```sh
curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-nook
```

Already have Node 22 or later? `npx -y @runeditrun/rer dev just-every/run-nook` does the same.

Or clone a published release instead (replace the tag below with the release you want):

```sh
git clone --branch v0.6.2 https://github.com/just-every/run-nook.git run-nook && cd run-nook
rer dev
```

Choose the one line or the release clone. The release tag leaves Git at a fixed version (a detached HEAD); `git pull --ff-only` below applies to `main`. To move a release checkout to the latest source, stop Nook, export first if you want a backup, then run `git fetch origin` and `git switch main` before following the local or hosted update steps below. Keep any local source changes safe before switching.

## Update a local Nook

Export first if you want a backup ([Backups and export](backups.md)), then run:

```sh
rer dev --stop
git pull --ff-only
rer setup
rer dev
```

To restore an archive you exported earlier, restore it into a checkout of the release it was exported from (that release tag's own clone), then run the update steps above. A fresh clone of newer `main` refuses an older archive with `schema_mismatch` ([Backups and export](backups.md) has the steps).

Setup applies pending migrations and keeps your owner, conversations, files and other local data. If setup is needed after an update, `rer dev` stops and tells you to run `rer setup`. `--ff-only` refuses rather than merging when your checkout has its own commits. Private settings, `.rer/` and `exports/` are not tracked and stay as they are.

## Upgrade a company adaptation

Keep company-owned files together (for example under `examples/`) and track your
adaptation in Git. Keep the exact source commit with each backup. For an adapted
installation, the matching upstream tag alone may omit company code or migrations.

Rehearse the merge in a separate worktree from the company branch. This example
assumes `origin` is your company's fork and applies the reviewed `v0.6.2` release.
If `origin` already points to the seed, use it in place of `upstream`.

```sh
git remote add upstream https://github.com/just-every/run-nook.git
git fetch upstream tag v0.6.2
git worktree add -b trial/v0.6.2 ../nook-upgrade HEAD
cd ../nook-upgrade
git merge --no-commit --no-ff v0.6.2
```

Inspect `git status` and the staged diff. Company files that the release did not
touch usually merge automatically. Reconcile edits to shared source by checking
each side's intent. Keep every applied migration byte-for-byte. If both sides
introduce different migrations with the same number, rehearse both an upgrade
from populated company state and a fresh install before advancing. Coordinate a
compatible migration history before proceeding. Renumbering an already-applied
file can replay it against live data.

Resolve `CONTRACT.md` first if it conflicts, then regenerate its views using
the commands in [AGENTS.md](../AGENTS.md#contract-regeneration). Regenerate
`sources.lock.json` after resolving source and migrations. For each generated
file in conflict, take one side as a starting point, run its generator, then
stage the new output. Regenerate the source lock even when Git reports a clean
merge. Use the merged tree's pinned tools to check the result:

```sh
rer install
rer run test:base
rer run build:app
rer run integration:check
```

Build before checking integration because that check reads generated Worker
configuration. Run the company's focused checks and `rer verify` before
committing the trial merge.
Use `git merge --abort` in the trial worktree if you need to start again.

For a data rehearsal, use a separate empty checkout at the backup's exact
source revision. [Restore the backup](backups.md#export-and-import) there, then
fast-forward that checkout to your reviewed merge and run `rer setup` and
`rer dev`. Check the company workflow and a teammate's allowed and denied
access. For the real update, stop the app, take a fresh backup, fast-forward
the company branch to the reviewed merge, then run setup and start the app.
If you need to roll back after applying new migrations, restore the pre-update
backup into a fresh checkout of its original revision.

## RER Managed hosting

RER Managed sets up sign-in and notification email automatically. You need no mail provider account or key to enter: RER assigns `MAIL_PROVIDER=rer`, `MAIL_FROM`, `MAIL_RELAY_URL` and a private `MAIL_API_KEY` for the installation and environment. Free and Assisted hosting keep their existing provider options; the owner-account Cloudflare deployment instructions follow.

## Check a deploy locally

Stop any local instance in this checkout, then run the dry run before a real deployment.

```sh
MAIL_PROVIDER=none rer deploy --dry-run
```

The dry run builds and validates the Worker, assets, migrations and deployment settings without contacting Cloudflare.

## Deploy to your Cloudflare account

**Or let Run Edit Run host it.** [Run Edit Run](https://app.runeditrun.com/?product=team-workspace&plan=assisted) can set Nook up on your own Cloudflare account and keep it updated; sign-ups are by request for now.

Supply your Cloudflare account ID and a scoped API token. Set `OWNER_EMAIL` to the email address that will own the hosted workspace. The local installer is optional.

```sh
OWNER_EMAIL=you@example.com \
  MAIL_PROVIDER=none \
  CLOUDFLARE_ACCOUNT_ID=… \
  CLOUDFLARE_API_TOKEN=… \
  rer deploy
```

The deploy command stages the Worker and migrations, creates or reuses the project's D1 database and Worker, applies pending migrations, uploads the build and checks health. It generates the production session secret. With `MAIL_PROVIDER=none`, email sign-in, invitations and notifications are unavailable. The owner can still sign in with `rer signin`. To enable SendGrid on a new deployment, leave out `MAIL_PROVIDER=none` and supply a verified `MAIL_FROM` and `SENDGRID_API_KEY`. To use a sender from a Run Edit Run Business, put its answer (`MAIL_PROVIDER=rer`, `MAIL_FROM`, `MAIL_RELAY_URL` and the private `MAIL_API_KEY`) in a private `--env-file` as it is; nothing in the checkout changes.

A dry run checks the build and settings only. It does not deploy anything, so run the real deploy before you tell your team the workspace is live.

## The owner is claimed for you

After the deploy is healthy, `rer deploy` claims the hosted owner from `OWNER_EMAIL` automatically. There is no manual setup-token step. With email enabled, open the address `rer deploy` printed, enter the owner email at `/signin` and follow the link Nook mails you. With email off, use the command below. The hosted front page shows **Sign in** as soon as the owner is claimed; the separate first-run confirmation follows sign-in.

If the owner already exists, the deploy keeps it. If the claim or the token's removal fails, the deploy says so and what to run; running the same `rer deploy` again finishes it.

## Sign in as the hosted owner without email

From the checkout that deployed Nook, use the same Cloudflare credentials:

```sh
CLOUDFLARE_ACCOUNT_ID=… CLOUDFLARE_API_TOKEN=… rer signin
```

Use the same `--environment NAME` if the deploy used one. You can also supply credentials with `--env-file FILE`. `rer signin` writes a single-use grant for the recorded owner into the hosted auth database and prints a private link once; it does not save the link. Open it immediately: it works once, expires within 15 minutes and records its use in the owner's audit log. Update and redeploy older Nook source first so its runtime has the owner-signin migration.

## Update to newer Nook source

Nook's source is public at https://github.com/just-every/run-nook. To move a deployed workspace to newer source, run these from the checkout that deployed it:

```sh
git pull --ff-only
CLOUDFLARE_ACCOUNT_ID=… CLOUDFLARE_API_TOKEN=… rer deploy
```

`--ff-only` refuses rather than merging when your checkout has its own commits; private settings, `.rer/` and `exports/` are not tracked and stay as they are. If the new source pins a different `rer`, `rer deploy` installs it first. Use the same Cloudflare account, and the same `--environment NAME` if the first deploy used one. Keep `MAIL_PROVIDER=none` in the environment when updating a mail-off deployment. For SendGrid, keep the existing mail configuration available when deploying. To update a workspace from Nook 0.3.0 or earlier with SendGrid enabled, supply `MAIL_FROM` and `SENDGRID_API_KEY` so rer can also bind the shared `MAIL_API_KEY`.

Migrations only add to the database, so the existing workspace keeps its data, sessions and settings. If the deploy fails, nothing is removed: fix the cause and run the same deploy again.

Export the hosted workspace first if you want a copy to return to ([Backups and export](backups.md) explains how). Source from before October 14, 2026 has no hosted export; for that first update, note the time instead, because Cloudflare's D1 Time Travel can return the database (not uploaded files) to it.

## Remove a deployment

```sh
CLOUDFLARE_ACCOUNT_ID=… CLOUDFLARE_API_TOKEN=… rer deploy --remove --yes
```

This removes the Worker and the D1 database, R2 bucket and any queue that `rer deploy` created for this environment, with their data. Export first if you want to keep your workspace. It refuses without `--yes`. Removal empties its R2 bucket, including uploaded files, before deleting it. Resources `rer deploy` did not create are never touched.
