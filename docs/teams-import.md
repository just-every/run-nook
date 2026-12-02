# Move Microsoft Teams into Nook

Your company agent can preview and import Microsoft Graph v1.0 JSON from Teams. Use a Nook workspace-owner session and a read-only export your company has authorized. The import makes no requests to Microsoft. It creates eligible people as active workspace members, with their exported names and mailboxes. People use Nook's normal sign-in when they need it. The import sends no invitation, confirmation, notification or other mail and creates no credential.

## Save the Graph responses

Teams' business export APIs return Graph JSON. Save the successful response bodies, unchanged, in one local JSON file. This file uses a Nook envelope to keep each Graph response with its request URL. Include every page, including empty collections, and preserve each `@odata.nextLink` and its matching request URL. Use the full Microsoft Graph v1.0 URL without request headers. Set `tenantId` to the exporting organization's Microsoft Entra tenant ID.

```json
{
  "tenantId": "00000000-0000-4000-8000-000000000001",
  "pages": [
    {
      "url": "https://graph.microsoft.com/v1.0/teams",
      "response": {
        "@odata.context": "https://graph.microsoft.com/v1.0/$metadata#teams",
        "value": []
      }
    }
  ]
}
```

| Microsoft Graph request | Export data |
| --- | --- |
| `GET /users?$select=id,displayName,mail,accountEnabled,userType` | Use the directory state to admit people who appear in the exported rosters |
| `GET /teams` and `GET /teams/{id}` | List the selected teams and then read each team's archive state |
| `GET /teams/{id}/members` and `GET /teams/{id}/channels` | Get team rosters and channel identities, types and archive states |
| `GET /teams/{id}/channels/{channel-id}/members` | Get the private or shared channel roster. Standard channels use the team roster |
| `GET /teams/{id}/channels/getAllMessages` | Get channel posts and replies together. Keep every page |
| `GET /users/{id}/chats` | List chats for the selected users. Overlapping listings are expected |
| `GET /chats/{id}/members` | Get the exact chat roster and each member's history start |
| `GET /users/{id}/chats/getAllMessages` or `GET /chats/{id}/messages` | Save chat history from the Teams Export API for the selected users, or list each chat's messages directly. Include the chat listings and rosters with either form |

Use unfiltered membership collections. Keep the first page and every continuation, including Graph's quoted OData key URLs. Use separate collections for related records. Expanded collections stop the preview. Overlapping user exports are deduplicated within the chat or reply thread. Saved mailbox copies of channel messages and messages without matching chat metadata receive omission reasons. A saved collection with a missing continuation or a conflicting duplicate stops the preview. Keep the original file for auditing. Nook uses the file hash and stable Graph IDs to bind the review to the source, but it cannot prove which permissions produced the file or discover records outside it. [Export Teams content](https://learn.microsoft.com/en-us/microsoftteams/export-teams-content), [List teams](https://learn.microsoft.com/en-us/graph/api/teams-list?view=graph-rest-1.0), [Chat messages](https://learn.microsoft.com/en-us/graph/api/resources/chatmessage?view=graph-rest-1.0), [Conversation membership and history](https://learn.microsoft.com/en-us/graph/api/resources/conversationmember?view=graph-rest-1.0)

## Review, apply and reconcile

From the Nook checkout, run the agent command against your Nook origin. Use an owner session already authorized for that origin, supplied as a Cookie header value in a private mode-0600 file. The local receipt contains mailbox mappings, destination member IDs, channel rosters and managers alongside the counts and omission reasons. Store it with the private export. The source message bodies stay out of the terminal output.

```sh
node scripts/import-teams.mjs --origin "$NOOK_ORIGIN" --export teams-graph.json --session-file "$NOOK_SESSION_FILE"
```

Review the receipt, including the omitted records and proposed active members. If Nook already holds data, take a [restore point](backups.md) before applying. Use the same invocation with `--approve FINGERPRINT` from the preview to approve those exact people, audiences, records and omissions. The agent admits the eligible roster, takes the history through Nook's reviewed plan and reports completion only after reconciling the published history. A later interruption can leave the admitted roster in place. Re-run with the same approval and file to resume or retrieve the completed receipt without adding duplicates. The workspace owner can also check progress and use guarded history Undo at **Import Microsoft Teams history**. Undo leaves the active roster in place. Approval binds one source file and roster per tenant. A different export requires a separate migration review. A changed source cannot replace that tenant's existing history through this command.

Nook carries current eligible internal rosters, standard and private channel history, and supported one-to-one and group chats. Each conversation keeps its mapped audience. Nook opens no private chat to an owner outside that audience. Chat messages before the latest participant's visible history start stay unpublished, with reasons in the receipt. Archived channels remain read-only. The current message body, author, original times, existing reply relationships, deletion tombstones and current reactions remain historical. Safe web links from HTML are rendered as text. The receipt explains unsupported formatting, attachment references without bytes, old edit bodies absent from Graph, mentions, event history, shared channels, meeting chats, ineligible users and duplicate records. Teams containers and team-level memberships have no direct Nook equivalent. Standard-channel access is derived from the team roster and counted separately. All new workspace accounts have the member role. Each imported channel has one manager selected from its source owners by stable source ID. The receipt identifies additional owners and channels with no verifiable owner. Messages subject to a source policy restriction and their dependent replies stay unpublished. An existing active mailbox can be reused after review; pending, inactive, conflicting, erased and ambiguous identities stay untouched.

The reader admits a local file up to 32 MiB and at most 1,000 eligible people per export, subject to Nook's bounded import-plan limits. The maintained proof uses synthetic Graph responses. It covers a 120-person destination roster, owner and teammate history, an exact replay and zero import mail. Real tenant authorization, Graph collection coverage, permitted file-byte migration and changed-export catch-up remain outside this proof.
