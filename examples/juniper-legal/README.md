# Juniper Legal on Nook

Juniper Legal is a fictional 25-lawyer employment-law firm in Toronto. Its team
uses private channels named with internal matter numbers. The matter type is a
short practice-area label. Use synthetic records such as `MAT-2026-014` when
trying the example.

## Apply the profile

In a disposable checkout, follow the [local setup instructions](../../README.md#working-in-an-existing-checkout).
Stop dev if it is running, then run these commands from the root.

```sh
cp examples/juniper-legal/workspace-profile.json src/brand/workspace-profile.json
rer dev
```

Open the private `RER_OPEN` link in the same environment. If this is the first
visit, confirm the local owner on **Finish setup**. The sign-in and setup
surfaces use Juniper Legal and its green accent. Open **Channels** before
creating any conversations to see the practice-team welcome.

## Set the channel creation policy

As the owner, choose **Create channel** in the sidebar’s **Channels** group.
On a phone, find the control under **Channels** in the bottom navigation. Name
the private channel `MAT-2026-014`, select **Workplace investigation** under
**Matter type** and submit.
Open **Details → Workspace policy**. Set public creation to **Owners and admins**,
private creation to **All full members**, and archive to **Owners and admins**.
The form requires an explicit archive choice when saving for the first time.
Save once. This is Juniper's policy for creating and archiving channels. The
separate **Make public** action still uses its own history-disclosure checks.

In the same browser, go to `/auth/dev/enter?as=member`. Try creating a new public
channel and check that the form explains the workspace policy refusal. Switch
the visibility to **Private channel** and submit again.
The member may not see `MAT-2026-014` until an existing manager adds them.

## Verify the matter type

1. Return via `/auth/dev/enter?as=owner`. **Channels** lists the matter type
   next to `MAT-2026-014`. Open **Jump to…** (Ctrl+K or Cmd+K) and enter
   `workplace investigation` to find the channel without knowing its name.
2. From the channel's **Details**, choose a readable export for that
   conversation. Download JSON or HTML and check that the category is
   `Workplace investigation`. The export uses the stable key `category`.
3. Before the member is added, repeat the search as the member. The private
   channel is absent. After adding the member in **Details**, repeat it and
   confirm the channel is now visible.

The profile is source configuration. The workspace policy and matter
categories are installation data. A stopped `rer export` preserves that data.
Keep the profile with your source when moving the workspace.
