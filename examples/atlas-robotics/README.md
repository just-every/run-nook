# Atlas Robotics

Atlas Robotics is a fictional 120-person Berlin startup that ships autonomous
warehouse robots. Field service and commissioning share a private handoff for
the Berlin rotation. Prototype cost and supplier discussions have a separate
audience.

## Set up an Atlas workspace

Use a fresh checkout or worktree. From the checkout root, install the pinned
dependencies and pass the example's non-secret answers to the local installer:

```sh
rer install
rer setup --answers examples/atlas-robotics/answers.json --non-interactive --owner-name "Mara Voss"
rer dev
```

Open the private launch link and finish setup. The answers set the browser
title and installation name to **Atlas Robotics** and use Atlas teal for the
brand accent. Existing Nook product marks can still appear in the interface.
The installer writes the applied brand to `src/branding.json`. Keep the tracked
example answers for rebuilding or restoring the branded installation.

## Set up the Berlin handoff

1. Create private channels **Berlin shift handoff** and **Prototype cost review**.
   In **Berlin shift handoff**, add a topic or a first message such as “Berlin
   night shift checklist. Confirm dock staging and attach the signed handoff
   checklist before the 22:00 CET rotation.” Attach a small synthetic checklist.
2. In **Berlin shift handoff → Details → Posting permissions**, set
   **Who can post messages?** to **Channel manager** and
   **Who can reply in threads?** to **Everyone**. Save. Shift leads open the
   handoff and the incoming crew replies in that handoff's thread.
3. As owner, open **You → Team → Profile fields → Add profile field**. Set ID
   `response-rotation`, label **Response rotation**, type **Text** and visibility
   **People sharing a conversation**. Save. Use values like **Berlin Field Service**,
   **Commissioning** or **Depot Support** so teammates can find the right rotation
   in **Search → People**. This field and its values are in the owner backup.
4. Use a second browser context, open the private local launch link and enter
   `/auth/dev/enter?as=member`. From the still-signed-in owner context, grant
   **Dev member** access to **Berlin shift handoff** only, through **Details**.
   As the member, use **You → Profile details** to set **Response rotation** to
   **Berlin Field Service**. Verify that the owner can list and find that
   value in **Search → People**. The member can read the handoff and download its
   file, and can reply in the thread. Verify that starting a new top-level
   message is refused and that **Prototype cost review** stays inaccessible.

## Rehearse a move or upgrade

Follow [Backups and export](../../docs/backups.md) in a fresh worktree of the
exact source revision. Keep the archive and journal with your source revision
and the example answers. Compare a stopped reexport before identity recovery and
setup. After reviewing and applying the recovered identity mapping, run the Atlas
setup command above and open a new private launch link. Use the same local member
persona to check the field, file bytes, search results and posting/membership
rules again.

Follow [Upgrade a company adaptation](../../docs/updating.md#upgrade-a-company-adaptation)
for a release merge. Keep Atlas answers in this directory and reapply them when
setting up the recovered installation. The topic, profile field, posting policy
and audience live in the workspace and travel in the operational archive.

In the source rehearsal from Nook 0.6.1 to 0.6.2, the Atlas answers and an
Atlas addition to the team guide merged without manual edits. Git merged the
source lock too, but the lock check failed until it was regenerated. After
backing up a populated 0.6.1 workspace, we fast-forwarded it to the reviewed
merge and ran setup. The brand, profile search, attachment bytes and member
access checks passed again. These releases share the same migration set.
