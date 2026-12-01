# Move Microsoft Teams channel history into Nook

As the workspace owner, open **Import Slack history**, then **Import Microsoft Teams history**. Choose a saved Graph channel export JSON file up to 32 MiB. Nook reads it on your computer and uploads the reviewed history when you create a dry run.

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

A roster marked `complete` must describe who can read all of the exported history. Use the Graph `userId` in each member entry. If historical access is uncertain, leave the roster unmarked. Nook lists channels with unknown audiences, shared channels, and channels with unfinished message or reply pages as omissions. A reply has its own `id` and names the root's `id` in `replyToId`.

Graph HTML is imported as plain text. The preview lists omitted attachment references, embedded content, link targets, mentions and reactions. An exported deletion is shown as a tombstone and its body is discarded. This offline flow covers standard and private channels and makes no Microsoft requests. Chats, meeting chats and protected file bytes require a separate migration path.

## Review and apply

Select the channels and map each historical audience member to a distinct active full Nook member. Use **Keep as external historical identity** for authors you want to attribute without an account association. Nook creates new private channels with the mapped roster. The importing owner has access only if they map to a person on that roster.

Preview the selected history, review the omissions and create a dry run. Apply adds read-only messages and replies. Source IDs and the export tenant identify retries, and imported records create no unread activity or notifications.

To reverse an import, use **Undo** in its job row. Undo removes unchanged imported history. If later Nook activity or an audience change makes reversal unsafe, Nook refuses the undo and preserves that activity.
