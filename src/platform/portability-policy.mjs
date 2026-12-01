import {normalizedPortability} from './storage/portability.mjs';
export const portabilityPolicy={
 product:'team-chat/team-workspace',replaceableTables:['schema_migrations','nook_storage'],
 // Restore stages both the row values and the encoded archive part in one D1
 // call. Leave room for both representations and JSON escaping below 32 MiB.
 partBytes:4*1024*1024,
 requiredConfiguration:['OWNER_EMAIL','SESSION_SECRET','SETUP_TOKEN','AUTH_ORIGIN','AUTH_LOCAL','MAIL_PROVIDER','MAIL_FROM'],
 ...normalizedPortability,
};
// Operator tables contain credentials and are excluded by Base. Product actors
// remain stable and are reconciled via the explicit offline identity command.
export async function productPolicy(db){
 if(await db.prepare('SELECT id FROM nook_upload_attempts LIMIT 1').first()||await db.prepare("SELECT id FROM nook_attachments WHERE state='reserved' LIMIT 1").first()||await db.prepare('SELECT object_key FROM nook_object_deletes LIMIT 1').first()||await db.prepare("SELECT id FROM nook_imports WHERE state<>'complete' LIMIT 1").first())throw Object.assign(Error('reconcile_pending_object_work_before_export'),{code:'reconcile_pending_object_work_before_export'});
 if(await db.prepare("SELECT id FROM nook_attachments WHERE state IN ('staged','attached') AND scan_status IN ('scanning','quarantined','failed') LIMIT 1").first())throw Object.assign(Error('resolve_attachment_scan_holds_before_export'),{code:'resolve_attachment_scan_holds_before_export'});
 return portabilityPolicy;
}
