// Both modes export counts. Only named polls export voter-to-option links.
export const pollExportDatasets=[
 {name:'polls',sql:`SELECT json_array(p.conversation,p.message) AS _key,p.conversation,p.message,p.creator,p.multiple,p.anonymous,p.closes,p.closed_at,p.created,p.voters,
 (SELECT json_group_array(json_object('position',o.position,'label',o.label,'count',o.count)) FROM (SELECT * FROM nook_poll_options WHERE message=p.message ORDER BY position) o) AS options
 FROM nook_polls p WHERE p.conversation IN (SELECT conversation FROM scope)`,project:(row:Record<string,any>)=>({...row,options:JSON.parse(row.options)})},
]
export const pollVoteExportDataset={name:'poll_votes',sql:`SELECT json_array(p.conversation,v.message,v.voter) AS _key,p.conversation,v.message,v.voter,a.name,v.choices
 FROM nook_poll_named_votes v JOIN nook_polls p ON p.message=v.message
 JOIN nook_actor_history a ON a.id=v.voter
 WHERE p.anonymous=0 AND p.conversation IN (SELECT conversation FROM scope)`,project:(row:Record<string,any>)=>({...row,choices:JSON.parse(row.choices)})}
