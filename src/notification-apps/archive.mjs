export const notificationExcludedTables=['nook_notification_capabilities','nook_notification_requests','nook_notification_secrets','nook_notification_rates','nook_notification_email_facts'];
export async function validateNotificationApps(read,manifest,actors,conversations){
 if(manifest?.tables&&!manifest.tables.some(t=>t.name==='nook_notification_apps'))return;
 const rows=await read('nook_notification_apps'),approvals=new Map();
 for(const row of rows){
  const actor=actors.get(row.id);
  if(approvals.has(row.id)||typeof row.name!=='string'||!row.name.trim()||row.name.length>80||actor?.role!=='app'||actor.name!==row.name||actor.email!==null||actor.active!==0||!['channel','private'].includes(conversations.get(row.conversation)?.kind)||row.creator!==null&&!actors.has(row.creator)||!Number.isSafeInteger(row.created)||!['active','revoked','removed','reissue'].includes(row.state))throw Error('invalid_notification_approval');
  approvals.set(row.id,row);
 }
 for(const actor of actors.values())if(actor.role==='app'&&!approvals.has(actor.id))throw Error('app_without_approval');
 for(const row of await read('nook_notification_sharing'))if(!conversations.has(row.conversation)||!['local','shared','unknown'].includes(row.state))throw Error('invalid_notification_sharing');
 if(manifest?.tables&&!manifest.tables.some(t=>t.name==='nook_notification_dms'))return;
 const dms=await read('nook_notification_dms'),byConversation=new Map(dms.map(dm=>[dm.conversation,dm])),pairs=new Set(),rosterSizes=new Map();
 for(const dm of dms){
  const app=approvals.get(dm.app),room=conversations.get(dm.conversation),user=actors.get(dm.user);
  if(!app||room?.kind!=='dm'||room.owner!==dm.user||room.name!==app.name||!user||user.erased||user.role==='app'||typeof dm.publisher!=='string'||!dm.publisher.trim()||dm.publisher.length>80||![0,1].includes(dm.blocked))throw Error('invalid_notification_dm');
  const pair=JSON.stringify([app.name,app.conversation,dm.user]);
  if(pairs.has(pair)||byConversation.size!==dms.length)throw Error('duplicate_notification_dm');
  pairs.add(pair);
 }
 for(const {conversation,user} of await read('nook_dm_roster')){
  const dm=byConversation.get(conversation);
  if(dm){
   if(user!==dm.app&&user!==dm.user)throw Error('invalid_notification_dm_roster');
   rosterSizes.set(conversation,(rosterSizes.get(conversation)??0)+1);
  }
 }
 for(const dm of dms)if(rosterSizes.get(dm.conversation)!==2)throw Error('invalid_notification_dm_roster');
}
