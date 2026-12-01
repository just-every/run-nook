import { publicCampfire, publicMattermostInspection, summaryCampfire, mattermostSummary, campfireFileHashes, mattermostFileHashes } from '../formats.mjs';

export function publicLocalInspection(inspected: any, kind: string, users: any[]) {
  if (kind === 'notion') return { sourceType: kind, actors: inspected.actors, counts: inspected.counts, omissions: inspected.omissions, sourceAuthenticityVerified: false };
  if (kind === 'mattermost') return publicMattermostInspection(inspected, users);
  if (kind === 'campfire') return publicCampfire(inspected, users);
  return {
    sourceType: inspected.sourceType ?? 'slack',
    channels: inspected.channels.map((channel: any) => ({ sourceId: channel.id, name: channel.name, displayName:channel.googleChat?.name, visibility: channel.visibility ?? 'public', members: channel.visibility ? channel.members : undefined, messageCount: [...inspected.archive.files.keys()].filter((path: string)=>path.startsWith(channel.name+'/')&&path.endsWith('.json')).reduce((n: number,path: string)=>n+JSON.parse(new TextDecoder().decode(inspected.archive.files.get(path))).length,0) })),
    integrations:inspected.integrations, actors: inspected.actors, omissions: inspected.omissions,
    completeness: inspected.completeness, sourceAuthenticityVerified: false,
  };
}

/** The previous preview's public fields, without importing its storage service. */
export function publicLocalSummary(capture: any) {
  const result = capture.sourceType === 'mattermost' ? mattermostSummary(capture)
    : capture.sourceType === 'campfire' ? summaryCampfire(capture) : {
      sourceType: capture.sourceType ?? 'slack', integrations:capture.integrations, reviewDigest: capture.reviewDigest, externalActors: capture.externalActors,
      skippedKinds: capture.skippedKinds, missingFiles: capture.missingFiles,
      missingFileInventoryDigest: capture.missingFileInventoryDigest, counts: capture.counts,
      omissions: capture.omissions, omissionDigest: capture.omissionDigest,
      omissionsAccepted: capture.omissionsAccepted, blockers: capture.blockers, blocked: capture.blocked,
      channels: capture.channels.map(({ sourceRecord, ...channel }: any) => channel),
      actors: capture.actors.map(({ sourceRecord, ...actor }: any) => actor),
      archiveDigest: capture.archiveDigest, captureDigest: capture.digest,
      completeness: 'unknown', sourceAuthenticityVerified: false,
      ...(capture.cutover ? { cutover: capture.cutover } : {}),
      ...(capture.delta ? { delta: {
        overlapDays: capture.delta.overlapDays, baselineDigest: capture.delta.baselineDigest,
        counts: capture.delta.counts, coverage: capture.delta.coverage,
        conversations: capture.delta.conversations, sequences: capture.delta.sequences,
        retainedSequences: capture.delta.retainedSequences,
        baselineRoots: capture.delta.baselineRoots, explicitDeletions: capture.delta.explicitDeletions,
        skipped: capture.delta.skipped, memberPreview: capture.delta.memberPreview,
      } } : {}),
    };
  return {
    ...result,
    ...(capture.sourceType === 'mattermost' ? {
      fileHashes: mattermostFileHashes(capture),
      emojiHashes: capture.channels.flatMap((channel: any) => channel.sourceRecord.emojiCatalog.map(({ base64, ...emoji }: any) => emoji)),
    } : capture.sourceType === 'campfire' ? { fileHashes: campfireFileHashes(capture) }
      : capture.sourceType === 'notion' ? { fileHashes: capture.messages.flatMap((message: any) => message.files.map(({ bytes, ...file }: any) => ({ key: message.key, ...file }))) } : {}),
    missingFileInventory: capture.missingFileInventory,
    needsOmissionReview: !capture.blocked && !capture.omissionsAccepted,
  };
}
