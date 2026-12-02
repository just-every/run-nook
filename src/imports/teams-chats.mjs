import {graphId, teamsCheck, teamsId} from './teams-pages.mjs';

function sourceTenant(chat) {
  if (chat.tenantId != null) return chat.tenantId;
  // Without an explicit projection Graph can supply the tenant in the
  // documented Teams deep link. Bind it to this exact chat.
  try {
    const url = new URL(chat.webUrl);
    if (url.origin === 'https://teams.microsoft.com' && !url.username && !url.password &&
        decodeURIComponent(url.pathname) === '/l/chat/'+chat.id+'/0' &&
        url.searchParams.getAll('tenantId').length === 1) return url.searchParams.get('tenantId');
  } catch { /* A missing or invalid link supplies no tenant evidence. */ }
  return null;
}

export function readChats({paths,read,directory,tenantId,roster,unique,duplicates}) {
  const bulkUsers = new Set(), bulkMessages = new Map(), rooms = [];
  const hidden = new Set(), listings = [];
  for (const path of paths) {
    const match = /^\/users\/([^/]+)\/chats(\/getAllMessages)?$/.exec(path);
    if (!match) continue;
    const userId = match[1];
    teamsCheck(directory.has(userId), 'chat collection requires a listed directory user');
    if (!match[2]) {
      for (const {viewpoint,...chat} of read(path)) {
        if (viewpoint?.isHidden) hidden.add(chat.id);
        listings.push(chat);
      }
      continue;
    }
    bulkUsers.add(userId);
    const saved = [];
    for (const row of read(path)) {
      if (row.chatId == null && row.channelIdentity) {
        saved.push(row);
        continue;
      }
      teamsCheck(graphId(row.chatId), 'unidentified message in user chat export');
      if (!bulkMessages.has(row.chatId)) bulkMessages.set(row.chatId,[]);
      bulkMessages.get(row.chatId).push(row);
    }
    if (saved.length) rooms.push({kind:'chat',scope:userId+':saved-channel-copies',members:[],rows:saved,
      missing:true,unsupported:'mailbox-copy-of-channel-message'});
  }
  const chats = unique(listings, row => row.id, duplicates('chat','chats'));
  for (const [id,chat] of chats) {
    const chatRoster = roster('/chats/'+id+'/members',id,'membership');
    const direct = read('/chats/'+id+'/messages',false);
    teamsCheck(direct || bulkMessages.has(id) || chatRoster.members.some(m => m.valid && bulkUsers.has(m.userId)),
      'missing Graph message collection for listed chat');
    teamsCheck(!direct || direct.every(row => row.chatId === id), 'Graph message does not belong to the exported chat');
    const validType = ['oneOnOne','group'].includes(chat.chatType);
    const requiredSize = chat.chatType === 'oneOnOne' ? chatRoster.members.length === 2 : chatRoster.members.length >= 2;
    rooms.push({kind:'chat',scope:id,id:teamsId('chat',id),graphId:id,
      name:chat.topic || (chat.chatType === 'oneOnOne' ? 'Direct conversation' : 'Group conversation'),
      category:chat.chatType,archived:false,topic:'',...chatRoster,rows:[...(direct ?? []),...(bulkMessages.get(id) ?? [])],
      unsupported:sourceTenant(chat) !== tenantId ? 'chat-tenant-unverified' :
        !validType ? 'meeting-or-unknown-chat-audience' : chat.isHiddenForAllMembers || hidden.has(id) ? 'hidden-source-chat' :
          !requiredSize ? 'graph-chat-roster-size-invalid' : null});
    bulkMessages.delete(id);
  }
  for (const [id,rows] of bulkMessages) rooms.push({kind:'chat',scope:id,members:[],rows,
    missing:true,unsupported:'graph-chat-metadata-not-supplied'});
  return rooms;
}
