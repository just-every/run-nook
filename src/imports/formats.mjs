import {inspectGchatArchive,captureGchatArchive} from './gchat.mjs';
import {inspectTeamsExport,captureTeamsExport,assertTeamsEffect} from './teams.mjs';
import {inspectMattermostArchive} from './mattermost.mjs';
import {captureMattermostBackup,publicMattermostInspection,mattermostSummary,mattermostFileHashes} from './mattermost-capture.mjs';
import {MATTERMOST_MAPPING_VERSION,assertMattermostEffect} from './mattermost-effects.mjs';
import {sourceFileRefs} from './slack-records.mjs';
import {inspectSlackArchive,captureSlackArchive} from './slack.mjs';
import {inspectCampfireBackup} from './campfire.mjs';
import {publicCampfireInspection,captureCampfireBackup,campfireSummary,campfireFileHashes} from './campfire-capture.mjs';
import {CAMPFIRE_MAPPING_VERSION,assertCampfireEffect} from './campfire-effects.mjs';
import {MAPPING_VERSION} from './ids.mjs';
import {assertSlackEffect} from './policy.mjs';
export const sourceKind=upload=>upload.object_key.endsWith('/archive.mattermost.zip')?'mattermost':upload.object_key.endsWith('/archive.campfire.tar.gz')?'campfire':'slack';
export const mappingVersion=review=>JSON.parse(review.summary_json).sourceType==='mattermost'?MATTERMOST_MAPPING_VERSION:JSON.parse(review.summary_json).sourceType==='campfire'?CAMPFIRE_MAPPING_VERSION:MAPPING_VERSION;
export function inspectSource(bytes,kind,users) {
    if (kind==='teams') return inspectTeamsExport(bytes,users);
    return kind==='gchat'?inspectGchatArchive(bytes,users):kind==='mattermost'?inspectMattermostArchive(bytes):kind==='campfire'?inspectCampfireBackup(bytes):inspectSlackArchive(bytes,users);
}
export function captureSource(inspected,review,owner,users) {
    if (inspected.sourceType==='teams') return captureTeamsExport(inspected,review,users);
    return inspected.sourceType==='gchat'?captureGchatArchive(inspected,review,owner,users):inspected.source?.implementation==='mattermost-server'?captureMattermostBackup(inspected,review,owner,users):inspected.source?.implementation==='once-campfire-express'?captureCampfireBackup(inspected,review,owner,users):captureSlackArchive(inspected,review,owner,users);
}
export const publicCampfire=publicCampfireInspection;
export const summaryCampfire=campfireSummary;
export function assertImportEffect(kind,value){
    if (value?.job?.startsWith('teams-') || value?.sourceRecord?.nookSource==='teams') return assertTeamsEffect(kind,value);
    return value?.job?.startsWith('mattermost-')?assertMattermostEffect(kind,value):value?.job?.startsWith('campfire-')?assertCampfireEffect(kind,value):assertSlackEffect(kind,value);
}

export const sourceMessageFiles=record=>['campfire','mattermost'].includes(record?.nookSource)?record.sourceFiles.map(f=>({id:f.sourceId,name:f.name,mimetype:f.mime,size:f.size,sha256:f.sha256})):sourceFileRefs(record);

export {campfireFileHashes};

export {publicMattermostInspection,mattermostSummary,mattermostFileHashes};
