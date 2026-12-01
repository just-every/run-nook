export async function validateQuietArchive(read,manifest,actors){
 if(manifest?.tables&&!manifest.tables.some(t=>t.name==='nook_quiet_schedules'))return;
 if(!manifest?.tables||manifest.tables.some(t=>t.name==='nook_vacations')){const users=new Set();for(const row of await read('nook_vacations')){if(users.has(row.user)||!actors.has(row.user)||actors.get(row.user)?.erased||!Number.isSafeInteger(row.starts)||!Number.isSafeInteger(row.ends)||row.starts<0||row.starts>=row.ends)throw Error('invalid_vacation');users.add(row.user);}}
 if(!manifest?.tables||manifest.tables.some(t=>t.name==='nook_notification_defaults')){for(const row of await read('nook_notification_defaults')){const push=JSON.parse(row.push_json),channels=JSON.parse(row.channels_json);if(row.id!==1||!Number.isSafeInteger(row.version)||row.version<1||![0,1].includes(row.away_email)||Object.keys(push).sort().join()!=='broadcasts,direct,keywords,mentions,threads,urgent,urgentQuiet'||Object.values(push).some(v=>typeof v!=='boolean')||!Array.isArray(channels)||channels.some(c=>!c||typeof c.id!=='string'||!['all','mentions','nothing'].includes(c.level)))throw Error('invalid_notification_defaults');}}
 for(const row of await read('nook_notify_preferences')){
  if('away_email'in row&&(![0,1].includes(row.away_email)||![15,60].includes(row.away_interval)||![0,1].includes(row.email_offer_seen)))throw Error('invalid_away_email');
  if('push_offer_seen'in row&&![0,1].includes(row.push_offer_seen))throw Error('invalid_push_offer');
 }
 const seen=new Set(),time=s=>typeof s==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(s);
 for(const row of await read('nook_quiet_schedules')){
  let days,zone;try{days=JSON.parse(row.days_json);zone=new Intl.DateTimeFormat('en',{timeZone:row.zone}).resolvedOptions().timeZone}catch{throw Error('invalid_quiet_schedule')}
  if(seen.has(row.user)||!actors.has(row.user)||actors.get(row.user)?.erased||![0,1].includes(row.enabled)||zone!==row.zone||!Number.isSafeInteger(row.version)||row.version<1||!Number.isSafeInteger(row.updated)||!Number.isSafeInteger(row.quiet_until)||row.quiet_until<0||row.next_change!==null&&(!Number.isSafeInteger(row.next_change)||row.next_change<0)||!Array.isArray(days)||days.length!==7||new Set(days.map(d=>d?.day)).size!==7||days.some(d=>!d||!Number.isInteger(d.day)||d.day<0||d.day>6||typeof d.enabled!=='boolean'||!time(d.start)||!time(d.end)||d.enabled&&d.start===d.end||Object.keys(d).some(k=>!['day','enabled','start','end'].includes(k))))throw Error('invalid_quiet_schedule');
  seen.add(row.user);
 }
}
