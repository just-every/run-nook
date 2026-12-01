# Fernleaf Field Services

Fernleaf is a fictional 40-person landscaping and grounds-maintenance company in
Portland, Oregon. Three crews handle west-side commercial routes, east-side
parks and irrigation callouts. Dispatch coordinates the morning start and
weather holds across all three.

## Start the example

Use a fresh checkout or a disposable worktree and the tools from
[Start an existing checkout](../../README.md#start-an-existing-checkout).
From the repository root, create and enter a worktree for Fernleaf.

```sh
git worktree add --detach ../nook-fernleaf HEAD
cd ../nook-fernleaf
```

Run these commands from that worktree's root, before first launch.

```sh
cp examples/fernleaf-field-services/workspace-copy.json src/brand/workspace-copy.json
rer install &&
nook_answers="$(mktemp .seed/fernleaf-answers.XXXXXX)" &&
install -m 0600 examples/fernleaf-field-services/setup.json "$nook_answers" &&
rer setup --owner-email dispatch@fernleaf.example --answers "$nook_answers" --non-interactive &&
rm "$nook_answers" &&
rer dev
```

Open the private `RER_OPEN` link on the same computer and confirm **Finish
setup**. The app shows the company name and fern green accent. Open
**Channels** to see the dispatch guidance and create these channels.

| Channel | Visibility | Crew / site reference |
| --- | --- | --- |
| dispatch | Public | DISPATCH · All crews |
| commercial-routes | Private | WEST-01 · West-side commercial routes |
| parks-maintenance | Private | EAST-02 · East-side parks |
| irrigation-callouts | Private | WATER-03 · Irrigation callouts |

Use a crew or site code that teammates can safely see within the channel's
audience. For instance, use an internal site code for a private worksite and
keep access instructions out of a public channel description.

## Configure onboarding and check the result

1. As owner, open **You → Team**, scroll to **Default channels**, select
   **#dispatch**, check **Mandatory**, and save. New full members join dispatch
   on their first workspace visit. Grant each private crew channel through the
   invitation or that channel's **Members and details** dialog. Existing members
   keep their current channels, so add those who also need dispatch manually.
2. Before opening the local member persona for the first time, post a sample
   weather hold in dispatch. Open `/auth/dev/enter?as=member` in the admitted
   browser. It should see **#dispatch** and the hold, and its channel details
   should prevent leaving. It should have none of the private crew channels
   until the owner gives it access.
3. As owner, open **Channels** to see **WEST-01** beneath **commercial-routes**.
   Use the quick switcher (Ctrl+K or Command+K) and search for **WEST-01** to
   find the channel. A teammate outside that channel should get no such match.
4. In that channel's **Members and details → Readable export**, confirm private
   custody and prepare the conversation. The offline HTML includes **Crew /
   site reference** above the history. JSON includes the same value under
   `description` on the conversation record. A stopped `rer export` archive
   also preserves the value for restore.

The example uses installer answers for the name and colour, source copy for
the two labels, and the existing default-channel policy for onboarding.
[Adapting Nook for your team](../../docs/adapting.md) describes which files and
settings to carry forward in your own edition.
