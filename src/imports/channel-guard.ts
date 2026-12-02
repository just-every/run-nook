/** Attachment origin survives imported-message erasure through its structural
 * message row. Native uploads never bind directly to immutable imported rows. */
export function importedAttachment(attachment: string) {
    return `EXISTS(SELECT 1 FROM nook_import_files f WHERE f.attachment=${attachment}.id AND f.message=${attachment}.message) OR EXISTS(SELECT 1 FROM nook_erased_import_messages m WHERE m.id=${attachment}.message AND m.conversation=${attachment}.conversation)`;
}

// A Teams import can own the original read-only state and topic. Changes made
// after publication leave channel actions, and a changed settings row also
// counts as native state for guarded reversal.
const teamsChannelSettings = `(s.manager,s.topic,s.archived) IS
    (baseline.owner,json_extract(ch.source_record,'$.teams.description'),json_extract(ch.source_record,'$.teams.archived'))`;

/** Logical erasure preserves native work and any explicitly retained body.
 * Anonymous event labels alone cannot prove that an import owns the channel. */
export function retainedChannelHistory(conversation: string) {
    const checks = [
        `EXISTS(SELECT 1 FROM nook_conversations baseline LEFT JOIN nook_channel_settings s ON s.conversation=baseline.id LEFT JOIN nook_import_channels ch ON ch.conversation=baseline.id WHERE baseline.id=${conversation} AND CASE WHEN substr(ch.job,1,6)='teams-' AND json_extract(ch.source_record,'$.nookSource')='teams' THEN baseline.kind='private' AND NOT (${teamsChannelSettings}) ELSE s.conversation IS NOT NULL END)`,
        `EXISTS(SELECT 1 FROM nook_channel_actions a WHERE a.conversation=${conversation})`,
        `EXISTS(SELECT 1 FROM nook_message_history m WHERE m.conversation=${conversation})`,
        `EXISTS(SELECT 1 FROM nook_outcome_history o WHERE o.conversation=${conversation})`,
        `EXISTS(SELECT 1 FROM nook_attachment_history a WHERE a.conversation=${conversation} AND NOT (${importedAttachment('a')}))`,
        `EXISTS(SELECT 1 FROM nook_retained_import_bodies b JOIN nook_erased_import_messages m ON m.id=b.id WHERE m.conversation=${conversation})`
    ];
    // Keep the shared SQLite expression shallow when the import kit nests it
    // in a full native-set verification predicate.
    return `${checks[0]} OR ((${checks.slice(1,3).join(' OR ')}) OR (${checks.slice(3).join(' OR ')}))`;
}
