# Adapting Nook for your team

Start with a clean checkout and run the generic workspace once. Follow
[Start an existing checkout](../README.md#start-an-existing-checkout) for the
launcher and pinned toolchain. Keep a separate checkout for each example or
edition so each gets its own database and owner.

## Workspace name, colour and wording

Before first dev launch, run `rer install` and pass the installer a private
mode-0600 JSON file with the workspace name and a six-digit hex colour.
Place the file inside the checkout, for example under `.seed/` after install.
The checkout's installer refuses paths outside it. Use this JSON shape.

```json
{
  "WORKSPACE_NAME": "Your workspace",
  "PRIMARY_COLOR": "#355b8c"
}
```

Run `rer setup --owner-email you@example.com --answers PATH --non-interactive`
with the file’s checkout-relative path, then `rer dev`. Setup writes `src/branding.json`. The
workspace name appears in the signed-in sidebar and tab title, setup and
authentication, and the installed Lobby's tab title. The selected colour
sets the app accent. The Nook run site still describes the open-source seed.

Edit `src/brand/workspace-copy.json` for wording carried by your edition.
`channelsIntro` is an optional line above the joined Channels list.
`channelDescriptionLabel` names the field in the create and details forms and
the offline HTML export. Restart dev or rebuild to apply source changes.

For a maintained edition, review and commit your changes to
`src/branding.json` and `src/brand/workspace-copy.json`. Refresh the source
lock with `node scripts/edition-authoring/cli.mjs lock` before committing.
Keep the non-secret branding answers with the edition and pass them again
when setting up a fresh local installation. Keep the private settings and
database local to the checkout.

## A searchable channel field

Use the channel description for a short site code, department or crew reference.
Enter it when creating a channel or update it as the channel manager in
**Members and details**. The value appears in the joined Channels list, and
the quick switcher (Ctrl+K or Command+K) searches it for channels you can see.
**Browse public channels** searches the names and descriptions of public
channels you have yet to join. Keep private details in private channels.

A conversation's readable JSON and JSONL exports carry the stable
`description` key. Offline HTML puts the description near the channel name
using your edition's label. Full Nook backup archives also carry the description.
Using this existing field requires no migration. A genuinely separate field
would also need a schema migration, current-access projections, search and
portability support.

## A new-member default

Use **You → Team → Default channels** as the owner to set public channels
new full members join on their first workspace visit. The **Mandatory** option
keeps members in an all-team channel. Defaults preserve full history and never
grant private channel access. Existing members retain their current grants.
Configure the policy before the first visit by a new teammate you are using
to test it. To exercise local admission, see
[Local installation](../OPERATIONS.md#local-installation).

The [Fernleaf example](../examples/fernleaf-field-services/README.md) includes
sample branding, channel copy, crew references and a dispatch onboarding recipe.
