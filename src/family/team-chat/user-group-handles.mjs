export const GROUP_HANDLE_PATTERN='[a-z](?:[a-z0-9\\x2d]{0,30}[a-z0-9])?';
const handlePattern=new RegExp('^'+GROUP_HANDLE_PATTERN+'$');
const reserved=new Set(['channel','here','everyone']);
export const isGroupHandle=value=>typeof value==='string'&&value.trim()===value&&handlePattern.test(value)&&!reserved.has(value);
export const GROUP_MENTION_LIMIT=10;

export function groupMentionTokens(body){
 return Array.from(body.matchAll(/(?<![\p{L}\p{N}_@-])@([a-z][a-z0-9-]*)(?![\p{L}\p{N}_@-])/gu),match=>({handle:match[1],start:match.index,end:match.index+match[0].length}));
}

export function groupMentionsInBody(handles,body){
 if(!handles.length)return [];
 const tokens=new Set(groupMentionTokens(body).map(token=>token.handle));
 return handles.filter(handle=>tokens.has(handle));
}

export function validGroupMentions(value,body){
 return Array.isArray(value)&&value.length>0&&value.length<=GROUP_MENTION_LIMIT&&value.every(isGroupHandle)&&new Set(value).size===value.length&&typeof body==='string'&&groupMentionsInBody(value,body).length===value.length;
}
