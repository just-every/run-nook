import {parseFragment} from 'parse5';
import {graphId, graphList, graphTime, teamsCheck} from './teams-pages.mjs';

const structural = new Set(['a', 'br', 'div', 'p', 'span']);
const block = new Set(['div', 'p', 'li', 'blockquote', 'tr', 'pre']);
const hidden = new Set(['script', 'style', 'iframe', 'object', 'template']);

/** Convert Teams HTML to inert text. Keep absolute web links as text and
 * report markup or embedded objects that have no destination representation. */
export function htmlText(content, note) {
  let formatting = false;
  const walk = node => {
    if (node.nodeName === '#text') return node.value;
    if (!node.tagName) return (node.childNodes ?? []).map(walk).join('');
    const tag = node.tagName;
    if (!structural.has(tag) || node.attrs.some(attr => ['style','class'].includes(attr.name))) formatting = true;
    if (hidden.has(tag)) return '';
    if (tag === 'br') return '\n';
    const text = (node.childNodes ?? []).map(walk).join('');
    if (tag === 'a') {
      const href = node.attrs.find(attr => attr.name === 'href')?.value;
      let safe;
      try {
        const url = new URL(href);
        if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) safe = href;
      } catch { /* Relative and invalid URLs have no standalone destination. */ }
      if (!safe) { note('link', 'link-target-unavailable'); return text; }
      // SharePoint/Teams URLs, like other external URLs, are never fetched.
      note('link', null);
      return text === safe || !text ? safe : text + ' (' + safe + ')';
    }
    return block.has(tag) ? text + '\n' : text;
  };
  const text = walk(parseFragment(content));
  if (formatting) note('messageFormatting', 'teams-html-formatting-or-embedded-content-not-representable');
  return text.endsWith('\n') && /<\/(?:p|div|li|blockquote|tr|pre)>\s*$/i.test(content) ? text.slice(0, -1) : text;
}
const reactionNames = new Map([['like','👍'],['heart','❤️'],['laugh','😆'],['surprised','😮'],['sad','😢'],['angry','😠']]);

export function teamsMessage(row, sourceActor, note, omit) {
  const deleted = row.deletedDateTime != null, created = graphTime(row.createdDateTime);
  const changed = row.lastEditedDateTime == null ? null : graphTime(row.lastEditedDateTime);
  if (deleted) graphTime(row.deletedDateTime);
  const attachments = graphList(row.attachments ?? [], 'invalid Graph attachments');
  const reactions = graphList(row.reactions ?? [], 'invalid Graph reactions');
  for (const [i, file] of attachments.entries()) omit('attachment', graphId(file.id) ? file.id + ':' + i : i,
    deleted ? 'deleted-message-attachment' : file.content != null ? 'inline-attachment-content-not-representable' : 'graph-attachment-bytes-not-supplied');
  for (const [i] of graphList(row.mentions ?? [], 'invalid Graph mentions').entries()) omit('mention', i, 'live-mentions-are-not-imported');
  for (const [i] of graphList(row.messageHistory ?? [], 'invalid Graph message history').entries()) omit('messageHistory', i, 'graph-event-history-has-no-equivalent');
  if (changed) omit('editHistory', row.id, 'original-edit-body-not-supplied-by-graph');
  const unavailableFiles = deleted ? [] : attachments.flatMap((file,i) => typeof file.name === 'string' && file.name.length <= 120 && file.name.isWellFormed() ?
    [{sourceId:graphId(file.id) ? file.id+':'+i : String(i),name:file.name,size:null}] : []);
  const body = row.body;
  teamsCheck(deleted || body && ['text', 'html'].includes(body.contentType) && typeof body.content === 'string' && body.content.isWellFormed(), 'invalid Graph message body');
  if (deleted && body?.contentType === 'html' && typeof body.content === 'string') {
    htmlText(body.content,kind => note(kind,'deleted-message-content'));
  }
  const text = deleted ? '' : body.contentType === 'text' ? body.content : htmlText(body.content, note);
  const keptReactions = [];
  for (const [i, reaction] of reactions.entries()) {
    const id = sourceActor(reaction.user);
    if (deleted || !id || typeof reaction.reactionType !== 'string' || !reaction.reactionType || reaction.reactionType.length > 100) {
      omit('reaction', i, deleted ? 'deleted-message-reaction' : 'unrecognized-reaction-identity-or-type');
      continue;
    }
    note('reaction', null);
    keptReactions.push({name: reactionNames.get(reaction.reactionType) ?? reaction.reactionType, count: 1, users: [id],
      ...(reaction.createdDateTime ? {createdDateTime: reaction.createdDateTime} : {})});
  }
  return {type:'message', ts:created, text, reactions:keptReactions,
    ...(changed && !deleted ? {edited:{ts:changed}} : {}),
    nookSource:'teams', teams:{unavailableFiles,authorName:row.from?.user?.displayName ?? row.from?.application?.displayName ?? row.from?.device?.displayName ?? null,id:row.id, replyToId:row.replyToId ?? null, createdDateTime:row.createdDateTime,
      lastModifiedDateTime:row.lastModifiedDateTime ?? null,importance:row.importance ?? null,locale:row.locale ?? null,
      lastEditedDateTime:row.lastEditedDateTime ?? null, deletedDateTime:row.deletedDateTime ?? null, subject:deleted ? null : row.subject ?? null}};
}
