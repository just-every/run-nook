# Privacy and access

Nook checks the current sign-in session and current conversation membership for private reads and writes.

In **You → Active sessions**, you can see your browser sessions and sign out any other browser, or all of them at once. Signing out a browser ends its access and removes its Web Push registration. The session list shows browser and OS labels, region and country when available, and the last time the browser loaded workspace data. Backup archives omit active sessions and their browser details.

## Who can see a conversation

People can read a channel only while they are members. Direct conversations have fixed participants, and owner or admin status does not let someone read another person's direct messages. The Team screen shows workspace identities and channel access to authorized owners and admins.

## Administrative audit history

Owners and admins can read, filter and download the audit log in **Team**; the owner alone reads it when there is no admin. Members and guests cannot read or edit it. It records who or which service changed access, policies or other administrative state, when, the scope/version and whether the action is confirmed, failed or uncertain. It never contains message bodies, another person’s DM content, credentials or integration token values. Direct conversations are labeled “a direct conversation”; erasure removes actor attribution while keeping the action facts. An interrupted export remains uncertain until an actual complete job is committed. This is access-control history; [Porthole](https://github.com/just-every/run-porthole) is the RunEditRun product for observability.

## Where the data goes

Messages and product records are stored in D1; file bytes are stored in the private R2 bucket. A person who can read the installation's local storage or hosted D1 and R2 data can access that stored information. Application roles do not override that storage authority.

Nook has no AI feature. Sign-in, invitation and opted-in notification email uses the provider configured by the workspace owner. Local development sends and stores no email and has no mail viewer; local sign-in uses the checkout's private development session. Notification emails contain sender and conversation names and links, never message bodies, file names, urgent reasons or commitment wording.

When browser huddles are enabled, the workspace owner’s LiveKit server processes live microphone, camera and screen-share tracks, participant display names and connection metadata. The server’s location and log retention are set by the workspace owner. Nook does not record or transcribe huddles or include their media in backups. A copied huddle link carries the conversation ID and requires a current membership check before entry.

For link previews, your installation asks Cloudflare’s public DNS resolver for the link's hostname and requests the page from a validated public address. The destination receives the address path and query and the installation's network address. The request carries no Nook credentials, account details or other message text. Current conversation members get the preview text from Nook.

## Push notifications

Push is off until you enable it in **You**. Your installation sends encrypted Web Push directly to your browser's Apple, Google or Mozilla push service. No RER relay is used. The encrypted payload includes opaque recipient and delivery IDs, a link to the authenticated conversation or message, a notification tag and a badge count. The full preview adds the sender, conversation and up to 160 characters of the latest message text. The sender-and-conversation preview omits the text, and the generic preview says “New message in Nook.” New subscriptions default to full. Previously registered browsers keep text-free previews until you change the setting in **You**. Owners can limit previews for DMs and private channels. Commitment wording, separate urgent reasons, attachment names and file contents are excluded. Your device settings determine whether previews appear on the lock screen.

The push service sees your subscription endpoint, timing, encrypted packet size, delivery TTL and priority, the installation's VAPID public key, and signed audience, expiry and owner contact URI. It cannot decrypt the payload using those fields. The installation stores the endpoint, browser public encryption key and subscription authentication secret in private D1, together with the owning account/session and registration times. Its VAPID private key is encrypted at rest using the instance session secret. An operator with D1 access can read subscription endpoints and browser keys, including the subscription authentication secret. Decrypting the separately sealed VAPID private key additionally requires the instance SESSION_SECRET.

Visible-page heartbeats contain only an opaque page/device ID, account/session and short expiry. Expired presence is removed by the delivery alarm. Devices are removed on sign-out/revocation, manual removal, session expiry or a push service's expired-subscription response. Delivery metadata contains opaque references and status, not message content; terminal rows are removed after thirty days, and problems are displayed for seven days. An inactive installation performs cleanup when its alarm next runs. Held, released and canceled Web Push routing records (device, alert and hold reasons, outcome and times, no content) are kept without a time limit like the administrative audit, appear only in your own readable export and travel in backups. Member, message and outcome erasure removes associated delivery records: the queue rows and routing records of every alert the erased person, message or commitment caused, and all of an erased person's own devices, delivery rows and routing records.

Archives exclude device subscriptions, presence, VAPID keys and delivery queues; retained routing records are included. A restored installation sends no old notifications and requires fresh device registration. Existing downloaded backups, push-service retention and already displayed notifications cannot be erased remotely by deleting a live database row.

Nook's service worker caches no private pages, messages or attachments. Each background push displays an alert; Nook never sends silent badge or notification-clear pushes. Opening Nook synchronizes read notifications and badges. A sleeping device can retain an old alert or badge until it next opens; native background clearing is not available.

### Notification app audience access

An owner or admin explicitly approves each channel an app can use. Its channel token can read that channel's current privacy, sharing state and roster with verified mailbox when known, guest and bot flags. Treat that approval as disclosure of those audience facts to the named app. An unknown fact is not an assurance. Cross-organization federation is unavailable. The token is shown once and stored as an installation-keyed hash; operational and readable exports omit both token and hash. Restores need reissue. Native confirmation records the exact verified email for audience reads; changing an address clears this proof. Mailbox proof is erased with its member and omitted from backup. App posts retain app identity, and approval/audit records anonymize the erased approving member.

## AI search provider

AI search is off by default. An owner can enable Anthropic Messages-compatible AI search in Team settings, choose the model and provider base URL, supply a sealed key and set a daily call cap. Anthropic is the default subprocessor; an alternative provider chosen by the owner receives the same data. Each request sends the member’s question and up to 8 authorized message or file-excerpt passages (32 KiB total), with no tools or remote company-context retrieval. The provider can retain data according to its own terms; source erasure cannot recall external copies already sent. Nook keeps no answers or embeddings. Member corrections are stored separately and follow author/source erasure. Keys are never shown again, logged, or included in readable exports or archives; restores disable AI search and require reissue. Daily call counters are cost controls, not observability. Organization labels and AI policy inherit NOOK-040; connected context inherits NOOK-029.
