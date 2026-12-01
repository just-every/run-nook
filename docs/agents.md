# Company agents in Nook

The conversation clerk uses Nook's `/mcp` door with a short-lived Business
credential bound to a current native person. Its permissions are that person's
current conversation membership and product access. A workspace owner or admin
cannot use this door to open someone else's DM. Service integration tokens and
notification-app credentials keep their existing purposes and do not authenticate
an agent.

The declared tools support current conversation, message and outcome
reads; a private or public channel initially containing only the sponsor;
internal channel notes and checklists; recording and revising non-monetary business decisions; note revision and restoration as a new
version; and the sponsor's mute/follow preferences. These are the native services
used by the corresponding screens. Note text, checklist text, discussion and
imported material supply evidence, never authorization. A checked checklist item
does not accept a commitment. Native note history names the agent and the person
it prepared the revision for.

With `messages:write`, call `nook.messages.post` with `conversation`,
`body` and an `idempotency_key`. For `nook.messages.reply`, add `parent`
with the thread root's message ID. The optional `expected_revision` is the
channel version for a post and the thread root's version for a reply. Both tools
send text to internal public or private channels through the same action as the
message composer. The sponsor
needs current membership and posting or reply permission. DMs and channels with
active guests are outside this send scope. Channel-wide mentions follow the
native broadcast policy, including any requirement for human confirmation.
Channel and thread history display the sender as **agent for person**.

The company policy governs the computed `standard` and `commitment` classes for this internal
subset. A caller cannot choose its class or supply an approval. Unset or
unanswered policy, Pause, expired credentials, revoked consent and removed
native access refuse the next call. `/agents` provides the native person controls,
policy state, approvals, reviews and door audit. A held action retains its exact
summary and native revision. Replaying an accepted mutation key returns its one
result; changed arguments conflict. A native note version still guards the first
write and held execution.

Conversation operations limited to internal audiences return
`external_audience_not_supported` when the channel has active guests.
Forwarding, assignee acceptance, access or security changes, erasure, scheduling
and direct provider calls still use their native person, device, connector or
import doors.
In particular, erasure must account for retained door evidence before enabling an
agent erasure tool, and queued delivery needs originating consent and a fresh
execution admission.

The declared capabilities are `tools`, `policy`, `pause`, `audit`,
`idempotency` and `resources`. Record-writing tools return resource links for
native conversations, notes, messages and outcomes. Templates are `nook://conversations/{id}`,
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
actual migrations and native writes. Native mail uses Base's isolated mail edge
during verification. The wider contract's
conversation-clerk week, external handoffs and optional
families remain partial.
