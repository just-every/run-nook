const requireValid=(valid,code)=>{if(!valid)throw Error(code)};
const version=n=>Number.isSafeInteger(n)&&n>0;
const restoredReason='Restored workflow: review and publish to handle new reactions.';
export const reactionWorkflowImportSafety={
 nook_reaction_workflows:{state:['paused']},
 nook_reaction_workflow_runs:{state:['stopped'],reason:[restoredReason]},
};

export function portableReactionWorkflowRow(table,row){
 if(table==='nook_reaction_workflows')return {...row,state:'paused'};
 if(table==='nook_reaction_workflow_runs'&&row.state==='pending')
  return {...row,state:'stopped',reason:restoredReason};
 return row;
}

export async function validateReactionWorkflows(read,manifest,{actors,conversations,messages,outcomes}){
 const added=name=>manifest?.tables&&!manifest.tables.some(t=>t.name===name)?[]:read(name);
 const [definitions,runs]=await Promise.all(['nook_reaction_workflows','nook_reaction_workflow_runs'].map(added));
 const byConversation=new Map(),keys=new Set(),requests=new Set();
 const person=id=>id===null||actors.has(id)&&!actors.get(id).erased&&actors.get(id).role!=='app';
 for(const row of definitions){
  requireValid(conversations.has(row.conversation)&&conversations.get(row.conversation).kind!=='dm'
   &&!byConversation.has(row.conversation)&&version(row.version)&&['paused','published'].includes(row.state)
   &&['👍','❤️','🎉','👀','✅','🙌'].includes(row.emoji)&&person(row.owner)&&person(row.assignee)
   &&typeof row.body==='string'&&row.body.trim()===row.body&&row.body.length<=8000
   &&(row.state==='paused'||row.owner&&row.assignee&&row.body),'invalid_reaction_workflow');
  byConversation.set(row.conversation,row);
 }
 for(const row of runs){
  const workflow=byConversation.get(row.conversation),key=JSON.stringify([row.conversation,row.source]);
  const outcome=outcomes.get(row.outcome),source=messages.get(row.source);
  requireValid(workflow&&source?.conversation===row.conversation&&!keys.has(key)
   &&version(row.version)&&row.version<=workflow.version&&Number.isSafeInteger(row.due)&&row.due>=0
   &&['pending','stopped','failed','requested'].includes(row.state)
   &&(['stopped','failed'].includes(row.state)?typeof row.reason==='string'&&row.reason.length<=200:row.reason===null)
   &&(row.state==='requested'?outcome?.kind==='commitment'&&outcome.conversation===row.conversation
    &&(outcome.erased||outcome.source===source.id||source.deleted&&outcome.source===null)
    &&!requests.has(row.outcome):row.outcome===null),'invalid_reaction_workflow_run');
  keys.add(key);
  if(row.outcome)requests.add(row.outcome);
 }
}
