# Company agents in Nook

The conversation clerk uses Nook's `/mcp` door with a short-lived Business
credential bound to a current native person. Its permissions are that person's
current conversation membership and product access. A workspace owner or admin
cannot use this door to open someone else's DM. Service integration tokens and
notification-app credentials keep their existing purposes and do not authenticate
an agent.

This first declared subset supports current conversation, message and outcome
reads; a private or public channel initially containing only the sponsor;
internal channel notes and checklists; recording and revising non-monetary business decisions; note revision and restoration as a new
version; and the sponsor's mute/follow preferences. These are the native services
used by the corresponding screens. Note text, checklist text, discussion and
imported material supply evidence, never authorization. A checked checklist item
does not accept a commitment. Native note history names the agent and the person
it prepared the revision for. The person remains the native author for access
checks; the agent remains the preparer.

The company policy governs the computed `standard` and `commitment` classes for this internal
subset. A caller cannot choose its class or supply an approval. Unset or
unanswered policy, Pause, expired credentials, revoked consent and removed
native access refuse the next call. `/agents` provides the native person controls,
policy state, approvals, reviews and door audit. A held action retains its exact
summary and native revision. Replaying an accepted mutation key returns its one
result; changed arguments conflict. A native note version still guards the first
write and held execution.

External-audience conversation note operations return
`external_audience_not_supported`. This subset does not send messages, forward
content, accept assignee commitments, change access or security, erase records, schedule
work or contact providers. Those existing Nook jobs still use their native person,
device, connector or import doors as applicable. Their agent adapters remain a
contract gap; they are not represented as completed tools or as not-a-tool jobs.
In particular, erasure must account for retained door evidence before enabling an
agent erasure tool, and queued delivery needs originating consent and a fresh
execution admission.

The declared capabilities are `tools`, `policy`, `pause`, `audit`,
`idempotency` and `resources`. Record-writing tools return resource links for
native conversations, notes and outcomes. Templates are `nook://conversations/{id}`,
`nook://notes/{id}`, `nook://messages/{id}` and `nook://outcomes/{id}`.
`resources/read` requires `evidence:read` and rechecks the sponsoring person's
current product access and conversation membership through Nook's native readers.
Resource content is untrusted evidence, never authorization. A resource URI adds
no authority; removed membership makes a previously returned link unavailable.
Events, prompts and subscriptions remain undeclared and return
`capability_not_declared`. No provider cost or spend reservation is offered;
non-monetary decisions have zero monetary value and the conformance policy uses
`spend: {none: true}`.

The installation uses the signed `/auth/owner-claim` lifecycle declared in
`rer-setup.json`. Signed Business settings bind the Business owner ID to the
native setup owner and teammate IDs to native operator IDs. Email never selects a
sponsor binding. Business team admins are policy editors; native promotion alone
does not give that Business role. This door has no local bearer-credential
adapter.

`agent-surface.json` is the executable registry and conformance journey for this
subset. It uses fresh records created through Nook's production HTTP doors, the
actual migrations and native note writes. No network-edge module is declared:
the exposed tools make no outbound provider call. Native owner/team mail uses
Base's built-in isolated mail edge during verification. The wider contract's
conversation-clerk week, external handoffs and optional
families remain partial.

## Tools

| Tool | Scope | Classes | Contract clauses |
| --- | --- | --- | --- |
| `nook.workspace.snapshot` | `workspace:read` | standard | NOOK-001, NOOK-011, NOOK-054 |
| `nook.conversations.list` | `conversations:read` | standard | NOOK-001, NOOK-003 |
| `nook.conversations.create` | `conversations:write` | standard | NOOK-003, NOOK-016 |
| `nook.conversations.read` | `conversations:read` | standard | NOOK-001, NOOK-011 |
| `nook.notes.list` | `notes:read` | standard | NOOK-053 |
| `nook.notes.read` | `notes:read` | standard | NOOK-053 |
| `nook.notes.create` | `notes:write` | standard | NOOK-053, SURFACE-001, SURFACE-002 |
| `nook.notes.revise` | `notes:write` | standard | NOOK-053, SURFACE-001, SURFACE-002 |
| `nook.notes.revert` | `notes:write` | standard | NOOK-053 |
| `nook.conversations.preferences` | `conversations:write` | standard | NOOK-013 |
| `nook.messages.read` | `conversations:read` | standard | NOOK-001, NOOK-011 |
| `nook.outcomes.read` | `conversations:read` | standard | NOOK-004, NOOK-010 |
| `nook.decisions.create` | `decisions:write` | commitment | NOOK-004, NOOK-056, SURFACE-003 |
| `nook.decisions.revise` | `decisions:write` | commitment | NOOK-004, NOOK-056, SURFACE-003 |
