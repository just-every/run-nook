<p align="center">
  <a href="https://run-nook.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.webp">
      <source media="(prefers-color-scheme: light)" srcset=".github/assets/banner-light.webp">
      <img src=".github/assets/banner-light.webp" width="100%" alt="Nook: Talk it through. Get it done. 100% free, open source alternative to Slack and Microsoft Teams.">
    </picture>
  </a>
</p>

<p align="center"><a href="https://run-nook.com">run-nook.com</a> · <a href="https://justevery.com">Part of Just Every</a> · <a href="LICENSE">MIT licensed</a></p>

<p align="center">
  <a href="https://justevery.com/#vol-nook"><img src=".github/assets/media/preview.gif" width="800" alt="Nook: Priya asks Sam to book the room inside the thread, and Sam accepts the request from his Attention page"></a>
</p>
<p align="center"><a href="https://justevery.com/#vol-nook"><b>Watch the full demo</b></a> · 49 seconds</p>

<p align="center">
  <img src=".github/assets/media/flow.webp" width="800" alt="A request moving from Awaiting agreement to Accepted, then a decision recorded in the channel">
</p>

<p align="center">
  <img src=".github/assets/media/screen-1.webp" width="800" alt="The #launch channel in Nook: a request for Sam Rivera marked Accepted under Priya's question, and Marco's message recorded as a decision with reactions"><br>
  <sub>Requests and decisions live in the thread, where everyone can see them.</sub>
</p>

<p align="center">
  <img src=".github/assets/media/screen-2.webp" width="800" alt="Sam's Attention page during quiet time: three saved for later, and Priya's urgent request coming through"><br>
  <sub>Quiet time saves the rest for later; an urgent request still reaches you.</sub>
</p>

# Nook

The current release is **0.6.2**. See the [release notes](CHANGELOG.md#062--2026-12-01)
and [updating guide](docs/updating.md) before upgrading an existing Nook.

Nook is a team workspace with private channels, fixed-participant DMs, threads,
versioned decisions, commitments that only their assignee can accept, private
files and calm attention. It runs as one Cloudflare Worker: React/TanStack Start
documents, a Hono HTTP boundary, D1 storage and Base operator-auth sign-in.

## Run it on your computer

One line installs the `rer` command, clones the latest source from `main` into
`run-nook` and starts it. Git is required; rer brings Node and pnpm.

The [Nook install page](https://run-nook.com/run) has the public setup instructions.

Use `curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-nook`.

Already have Node 22 or later? This does the same:

```sh
npx -y @runeditrun/rer dev just-every/run-nook
```

The shell installer puts `rer` in `$HOME/.local/bin` without editing shell
profiles. In each new terminal, run this before the bare `rer` commands below:

```sh
export PATH="$HOME/.local/bin:$PATH"
```

To start it again later, run the same line from the same folder,
or `cd run-nook && rer dev`.

If you already cloned the source to work on it, use `rer dev` **inside that
checkout**. The `dev just-every/run-nook` form is for installing from GitHub.
See [working in an existing checkout](#working-in-an-existing-checkout) for
installing the launcher and recovering from a runtime download failure.

To run the **0.6.2 release** instead, clone it in place of the line above,
then run `rer dev` from the cloned folder:

```sh
git clone --branch v0.6.2 https://github.com/just-every/run-nook.git run-nook && cd run-nook
```

The release tag checks out a fixed version. The `git pull --ff-only` update
instructions below apply to a checkout of `main`; see the
[updating guide](docs/updating.md) for moving a release checkout forward.

`rer` manages this checkout's pinned Node and pnpm versions.
You do not need a separate pnpm installation.
`rer dev` prepares the local settings and database and creates a placeholder
owner, **Owner (owner@run-nook.test)**. Open the link it prints, then confirm that
account on **Finish setup** to enter the workspace. This is a local account for
trying Nook. To use your own email instead, stop the app with `rer dev --stop`, run
`rer setup --owner-email you@example.com`, then start it again with `rer dev`.

This keeps the same owner ID and your local data. You can also run setup before
the first dev launch to choose the local owner from the start.

### Enter the local workspace

`dev` starts the app with live reload and prints `RER_READY http://127.0.0.1:P`,
`RER_SIGNED_IN` with the development owner email and an `RER_OPEN` link. Open that link on this
computer and Nook opens signed in as the local owner through a local-only dev session. The
link carries this checkout's dev key in its fragment, so treat it like a
password and keep it on this computer. Your first visit lands on `/setup`:
confirm the owner account there once and Nook opens the workspace. Until you do,
every app page sends you back to `/setup`.

After the owner finishes setup, create a channel. To try a teammate, open
`/auth/dev/enter?as=member` in that same browser. This creates the independent
local account `member@dev.localhost`. Return through
`/auth/dev/enter?as=owner`, add the member from the channel's **Details** control,
then open `/auth/dev/enter?as=member` again to use that channel as the member.
The `admin` and `guest` personas are also available at the same entry route.
A fresh browser must open `RER_OPEN` before any local persona route works.
These local personas do not accept invitations to arbitrary email addresses.
Local development sends and stores no email and has no mail viewer; no mail
provider account is needed. `rer dev --login` uses the same automatic owner
entry as `rer dev`.

Use the [attachment scanner setup](OPERATIONS.md#attachment-scanning) to test
downloads and previews of new chat uploads. New uploads stay pending until
the installation's ClamAV scanner returns a verdict.

Stop this checkout's app with:

```sh
rer dev --stop
```

Run contributor verification in a clean checkout of your changes so the local
workspace you just created stays available. See [Tests](OPERATIONS.md#tests).

```sh
rer verify
```

On a hosted installation, only people the owner invites can join; a sign-in
request for an unknown mailbox creates nothing. Prefer a
browser wizard? `node scripts/install.mjs` opens the same setup as a guided
installer.

`rer preview` serves the production build with the same owner
and data, and `rer doctor` reports tool versions, missing
inputs and where your local state lives. `rer describe` lists
every command and flag. Each verb is also a package script, for example
`npm run dev -- --port 8790`.

### Move or reset your data

Stop the app first. Export writes one private archive; import restores it into
an empty installation.

```sh
rer export --output exports/nook.rer
rer reset --yes
rer import --input exports/nook.rer --yes
```

The archive holds every conversation, message, decision, commitment, file and
attention choice with integrity checks. It leaves out sessions, sign-in links,
push subscriptions/keys/presence, pending deliveries and generated settings. After import, recover the archived people
before setup using the offline procedure in
[Restoring a local archive](OPERATIONS.md#restoring-a-local-archive).
`reset` lists what it will remove and refuses without `--yes`; it keeps source,
dependencies, `exports/` and deploy receipts.

### RER Managed hosting

RER Managed sets up sign-in and notification email automatically. You do not
need a mail provider account or a key to type in. RER assigns
`MAIL_PROVIDER=rer`, `MAIL_FROM`, `MAIL_RELAY_URL` and a private `MAIL_API_KEY`
for the installation and environment. See the
[operator guide](OPERATIONS.md#managed-packaging-owner-claim-and-editor-authority).

Free and Assisted hosting keep their existing Cloudflare deployment and
SendGrid or Resend mail options, with your own provider credentials.

### Deploy to your own Cloudflare account

Stop this checkout's dev or preview app first. Deployment commands, including
the dry run, require exclusive local state and refuse an active app with exit 4.
Set `MAIL_PROVIDER=none` to run without a sender or mail key. Email sign-in,
invitations and notifications are unavailable in this mode. The owner uses
`rer signin` from the deployment checkout with its Cloudflare credentials.
For a deployment with SendGrid, supply `MAIL_FROM` and `SENDGRID_API_KEY` instead
(a SendGrid key given as `MAIL_API_KEY` also works).
With a sender from a Run Edit Run Business (`rer business call mail.sender`),
write its answer into your deploy env file as it is: `MAIL_PROVIDER=rer`,
`MAIL_FROM`, `MAIL_RELAY_URL` and the private `MAIL_API_KEY`, then pass
`--env-file`. Nook sends no texts, so the answer's `TEXT_RELAY_URL` may stay in
the file; rer leaves it unbound. Nothing in the checkout changes. To move an
existing Worker to the relay, run once
`rer deploy --env-file <file> --set-secret MAIL_PROVIDER,MAIL_FROM,MAIL_RELAY_URL,MAIL_API_KEY`:
a plain deploy keeps the Worker's held key and sender.
After `rer reset` and `rer import`, the local installer answers are gone. Append
`--owner-name "Your name"` to the dry run and real deploy commands below so the
hosted owner has your name; `OWNER_EMAIL` supplies the mailbox only.

```sh
MAIL_PROVIDER=none rer deploy --dry-run
OWNER_EMAIL=you@example.com \
  MAIL_PROVIDER=none \
  CLOUDFLARE_ACCOUNT_ID=… \
  CLOUDFLARE_API_TOKEN=… \
  rer deploy
```

Without `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`, the dry run is expected
to complete with exit 0 once the app is stopped and the local checks pass. It
builds and validates offline, then prints a deployment plan. It needs no
Cloudflare credentials, makes no provider request and deploys nothing; target
secret bindings and remote readiness are not checked.

A real deploy needs the Cloudflare credentials in your environment or an owned
0600 `--env-file`. It creates or reuses the D1 database and Worker
named after this project, applies pending migrations, uploads the build, checks
health and then claims the hosted owner from `OWNER_EMAIL`. Set it to your real
email address at deploy; the local development identity is for this computer.
The hosted front page shows **Sign in** as soon as the owner is claimed.
With a configured mail provider, open `/signin` at the address `rer deploy`
prints and sign in by email.

To sign in as the hosted owner without email, run this from the checkout that
deployed Nook, using the same Cloudflare credentials:

```sh
CLOUDFLARE_ACCOUNT_ID=… CLOUDFLARE_API_TOKEN=… rer signin
```

It prints a private link that works once for the recorded owner and expires
within 15 minutes. Open it immediately and keep it private. Use the same
`--environment NAME` if you deployed a named environment.

To update to newer source, run `git pull --ff-only`
and then `rer deploy` again; to remove the deployment, run
`rer deploy --remove --yes`. The commands are in
[Updating and deploying](docs/updating.md). `rer release --repo . --output DIR --dry-run`
runs the Base release checks, including the publication scan.

## Start an existing checkout

From the root of the branch you are adapting, use the checkout's own commands.
With Node 22 or later already on PATH, install the launcher once and run:

```sh
npx -y @runeditrun/rer cli install
export PATH="$HOME/.local/bin:$PATH"
rer dev
```

If rer cannot fetch its toolchain and npm can reach your registry, install
only the pinned tools whose downloads failed. These are the versions in this
checkout's `package.json`. The fallback installs into a user cache and puts
the tools first on PATH for this terminal.

```sh
mkdir -p "$HOME/.cache"
nook_toolchain="$(mktemp -d "$HOME/.cache/nook-toolchain.XXXXXX")"
npm install --prefix "$nook_toolchain" --no-save node@22.20.0 pnpm@10.12.4
export PATH="$nook_toolchain/node_modules/.bin:$HOME/.local/bin:$PATH"
rer dev
```

In a Linux container whose PID 1 does not reap children, setup can report
“Your application is running locally failed” after claiming the first owner.
Run rer with a child reaper such as Tini. It can finish the existing setup
without a reset. Keep dev in the foreground under the reaper.

```sh
tini -s -- rer dev --foreground
```

In that environment, also prefix standalone `rer setup` and `rer verify`
with `tini -s --`. Use the container's bundled Tini or install it with the
distribution's package manager.

`rer dev --foreground` stays attached for logs. The app binds to loopback,
including in a remote development container. Run browser checks in the same
environment, or use a local port forward. Keep the `RER_OPEN` link private in
either case. `rer verify` prepares the pinned Playwright Chromium automatically.
To run browser test scripts directly, install it once with
`node_modules/.bin/playwright install chromium` after dev has installed
dependencies. See [verification methods](docs/verify.md).

## Update a local Nook

Run these from your existing checkout:

```sh
rer dev --stop
git pull --ff-only
rer setup
rer dev
```

Setup applies pending migrations and keeps your owner and local data. If setup
is needed after an update, `rer dev` tells you to run `rer setup` before it can
start. Export first if you want a backup; see
[Updating and deploying](docs/updating.md).

Upgrading from **0.2.0** adds migrations `0024_import_redaction_steps.sql`
(resumable imported-reaction erasure) and `0025_owner_signin.sql` (one-time
hosted owner sign-in grants). Export before updating; `rer setup` applies them
locally and `rer deploy` applies them to the existing hosted database. Keep your
private settings and every previously applied migration; never reset populated
state to update.

## Adapt Nook for your team

Use [Juniper Legal](examples/juniper-legal/README.md) as a worked example of
branding, a channel category and a workspace rule. In your business checkout,
edit `src/brand/workspace-profile.json` and restart dev. Its fields are optional.
The seed starts with an empty profile.

| Profile field | What it controls |
| --- | --- |
| `brand` | `name`, six-digit hex `primaryColor` and one line of `welcome` copy on the empty Channels page. The profile takes precedence over installer branding on the workspace, setup and sign-in. The run site and seed attribution carry the Nook product identity. |
| `channelCategory` | A `label` and 1–30 case-insensitively distinct string `options` (up to 64 characters each). The optional selection is available on public and private channels. |

On desktop, use **Create channel** in the sidebar’s **Channels** group. On a
phone, open **Channels** in the bottom navigation to find that control. Pick a
category when creating the channel or change it in **Details**. The channel list
shows it next to the name. **Jump to…** (Ctrl+K or Cmd+K)
finds readable channels by category, including private channels the current user
can read. **Browse public channels** also searches by category. General message
search searches messages. Public category values are visible to workspace members
who can browse the channel. Use broad labels that can safely have that audience.

Readable JSON, JSONL and HTML exports carry the selected value in the
conversation record as `category`. Backups preserve the value. Keep the
source profile separately. Removing an option keeps existing selections
readable and exportable. Replacing a selected value requires a channel edit.

Set channel creation and archive rules through
[Workspace policy](docs/channel-policy.md#workspace-policy). Create a channel
and open **Details** to reach it. Saving for the first time requires an explicit
archive choice. To verify a restriction, switch to the local member persona and
try the same operation. The server enforces the saved policy.

Before committing a business variant, run `node scripts/edition-authoring/cli.mjs lock`
and `rer run test:base`. Apply the profile only to your business checkout when
starting from an example.

## Adapt Nook for your business

Use your own name, accent, channel terminology and onboarding policy. Follow
[Adapting Nook for your team](docs/adapting.md) or try the
[Fernleaf Field Services example](examples/fernleaf-field-services/README.md)
in a disposable worktree.

## Where things live

Local data is in `.wrangler/state`, private settings in `.dev.vars`, CLI
bookkeeping in `.rer/local` and installer drafts in `.seed/installer`. Setup and
build refuse ambiguous or aliased state instead of guessing; see
[OPERATIONS.md](OPERATIONS.md) for recovery.

Product records live in normalized D1 tables and every file's bytes in private
R2. A Durable Object pushes small "something changed" hints to open tabs; the
client then catches up through the authoritative replay API, which rechecks
membership on every read. Upgrading an installation that still holds the old
single workspace document is an explicit, resumable offline conversion in
[OPERATIONS.md](OPERATIONS.md).

Product rules live in `src/family/team-chat`, sign-in and D1 access in
`src/platform`, and routing in `src/server.ts`. The rer CLI, installer and command tooling come from the pinned
`@runeditrun/rer` package. Runtime copies of operator-auth, mail and portability
are recorded in `base-copies.json` and checked by
`node scripts/edition-authoring/cli.mjs verify-base`. Imported history from
other tools keeps its provenance without creating unread, attention or accepted
work; see [IMPORT-APPLY.md](IMPORT-APPLY.md). Managed RER installations add a signed owner claim, the
owner-scoped editor authority API and a pinned trusted-build workflow; see
[OPERATIONS.md](OPERATIONS.md). [CONTRACT.md](CONTRACT.md) states
the product guarantees and [ACCEPTANCE.md](ACCEPTANCE.md) what has been proven.

User guides live in `docs/` and are published at `/docs`.
Add a guide in `docs/site.json` with its Markdown source and navigation label; give every unpublished root Markdown file a reason under `githubOnly`.

## Local storage measurement

`node scripts/storage/measure.mjs --state=PRIVATE_SCALE_STATE --evidence=DIR --messages=1000000 --seconds=900`
runs the built Worker locally with 50 synthetic people signed in through the
ordinary auth routes and 50 live connections, bulk-loads a disclosed test-only
corpus of one million messages, then measures sends from 20 concurrent senders,
search, history, replay, edits, deletions and fanout. If seeding pauses (exit 2),
run the same command again to resume. The report is a measurement, not a
capacity promise.

Web Push and installation controls are in **You**. Push starts off, uses a separate channel from email, and sends visible encrypted alerts through the browser vendor. See [Attention](docs/attention.md), [Privacy](docs/privacy.md), and the operator guide below. Real-device receipt and sleeping-device background clearing remain separate evidence limits.
