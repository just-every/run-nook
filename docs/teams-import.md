# Move Microsoft Teams channel history into Nook

As the workspace owner, open **Import Slack history**, then **Import Microsoft Teams history**. Choose a saved Graph channel export JSON file up to 32 MiB with up to 50 channels. Nook reads it on your computer and uploads the reviewed history when you create a dry run.

## Prepare the export

Save the Graph results from an authorized extraction. Put the completed results in one JSON document like this one. The channel messages use Graph's `value` collection shape. Reassemble any saved pages into that array and include an expanded `replies` array on every message, even when empty.

```json
{
  "tenantId": "11111111-1111-1111-1111-111111111111",
  "channels": [
    {
      "teamId": "22222222-2222-2222-2222-222222222222",
      "id": "19:launch@thread.tacv2",
      "displayName": "Launch",
      "membershipType": "standard",
      "audience": {
        "complete": true,
        "members": [
          { "userId": "33333333-3333-3333-3333-333333333333", "displayName": "Ari", "email": "ari@example.test" }
        ]
      },
      "messages": {
        "value": [
          {
            "id": "1736154000000",
            "replyToId": null,
            "messageType": "message",
            "createdDateTime": "2025-01-06T09:00:00Z",
            "from": { "user": { "id": "33333333-3333-3333-3333-333333333333", "displayName": "Ari" } },
            "body": { "contentType": "text", "content": "Launch notes are ready." },
            "replies": []
          }
        ]
      }
    }
  ]
}
```

A roster marked `complete` must describe who can read all of the exported history. Use the Graph `userId` in each member entry. Leave the roster unmarked when historical access is uncertain. Nook lists shared channels, foreign-tenant channels, incomplete message or reply pages, and uncertain audiences as omissions. A roster with a supplied history access limit is treated as uncertain. A reply has its own `id` and names the root's `id` in `replyToId`.

Graph HTML is imported as plain text. The preview lists discarded fields, including announcement subjects, attachment references, embedded content, link targets, mentions, reactions and supplied edit history. It shows counts of saved references where Graph supplies collections. An exported deletion is shown as a tombstone. The preview records that its body was discarded. This offline flow covers standard and private channels and makes no Microsoft requests. Chats, meeting chats and protected file bytes require a separate migration path.

## Review and apply

Select the channels and map each historical audience member to a distinct active full Nook member. Use **Keep as external historical identity** for authors you want to attribute without an account association. Nook creates new private channels with the mapped roster. The importing owner has access only if they map to a person on that roster.

Confirm you are authorized to import the saved export for the reviewed audiences. Nook records the confirmation with the dry run. Preview the selected history, review the omissions and create a dry run. Apply adds read-only messages and replies. Source IDs and the export tenant identify retries, and imported records create no unread activity or notifications.

Prepare the channels for a tenant together. The offline wizard supports an initial import for each tenant and resumes that reviewed plan. For a replacement export, undo the existing import first if the Undo check allows it.

To reverse an import, use **Undo** in its job row. Undo removes unchanged imported history. If later Nook activity or an audience change makes reversal unsafe, Nook refuses the undo and preserves that activity.
