import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {build} from 'esbuild'
import {week} from '../src/demo/week.ts'

// Render the same cards, header and message links readers see, using the
// family commands and the existing Cedar House conversation.
async function load(){
 const dir=await mkdtemp(join(tmpdir(),'nook-outcomes-')),outfile=join(dir,'outcomes.cjs')
 try{
  await build({stdin:{contents:`
   export {empty,mutate,query} from './src/family/team-chat/domain'
   export {dueDate} from './src/chat/day'
   import {linkedOutcomes} from './src/chat/outcomes'
   import {renderToStaticMarkup as render} from 'react-dom/server'
   import {OutcomeCard} from './src/chat/OutcomeCard'
   import {OutcomeLines} from './src/chat/OutcomeLine'
   import {ChatActions} from './src/chat/Navigation'
   export const card=(outcome,user)=>render(<OutcomeCard outcome={outcome} user={user}/>)
   export const header=(data,user)=>render(<ChatActions data={data} user={user} route={{}}/>)
   export const links=(items,id,inThread)=>render(<OutcomeLines message={id} outcomes={linkedOutcomes(items,id,inThread)}/>)
  `,resolveDir:process.cwd(),loader:'tsx'},jsx:'automatic',bundle:true,platform:'node',format:'cjs',outfile})
  return createRequire(import.meta.url)(outfile)
 }finally{await rm(dir,{recursive:true})}
}
const {empty,mutate,query,dueDate,header,card,links}=await load()
const text=html=>html.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ')
function fixture(){
 const state=empty(),alex={id:'demo-alex',name:'Alex Chen',active:true},morgan={id:'demo-morgan',name:'Morgan Reed',active:true}
 const conversation='demo-household',source='demo-week-5',reply=source+'-reply',now='2026-12-28T12:00:00Z'
 state.users=[alex,morgan]
 state.conversations=[{id:conversation,name:'household',kind:'channel',owner:alex.id,members:[alex.id,morgan.id],seq:2}]
 const common={conversation,version:1,deleted:0,created:now}
 state.messages=[
  {...common,id:source,body:week[5].body,author:morgan.id,sequence:1,parent:null},
  {...common,id:reply,body:week[5].reply,author:alex.id,sequence:2,parent:source},
 ]
 state.events=state.messages.map(m=>({conversation,seq:m.sequence,kind:'message',object:m.id}))
 // Self-requests exercise the agreement without generating any Attention items.
 const record=(id,body,deadline,from=source)=>mutate(state,alex,'outcomes',conversation,{
  kind:deadline===undefined?'decision':'commitment',source:from,body,deadline,assignee:alex.id,
 },id,now)
 const change=(id,version,fields)=>mutate(state,alex,'reviseOutcome',id,{version,...fields},crypto.randomUUID(),now)
 const current=()=>query(JSON.parse(JSON.stringify(state)),alex,'outcomes',conversation)
 return {state,record,change,current,source,reply,alex,morgan}
}

test('a changed dinner plan needs one new agreement, even after reopening and retrying',()=>{
 const {record,change,current,state,source}=fixture()
 const task='Set the table',first='2026-12-31',next='2027-01-02'
 record('meal','Friday dinner')
 record('table',task,first)
 record('bread','Pick up bread',first)
 change('table',1,{action:'accept'})
 change('bread',1,{action:'accept'})
 change('bread',2,{action:'complete'})
 change('meal',1,{body:'Saturday lunch'})
 const accepted=structuredClone(state)
 change('table',2,{body:'  '+task+'  ',deadline:first})
 assert.deepEqual(state,accepted,'an unchanged save preserves acceptance, history and event counts')
 change('table',2,{body:task,deadline:next})
 const revised=structuredClone(state)
 assert.throws(()=>change('table',2,{action:'complete'}),{status:409})
 assert.throws(()=>change('table',2,{body:task,deadline:next}),{status:409})
 assert.deepEqual(state,revised,'neither stale action wrote a second version')
 assert.deepEqual(current().map(o=>[o.body,o.status,o.deadline,o.source]),[
  ['Saturday lunch','recorded',null,source],[task,'proposed',next,source],['Pick up bread','reported-complete',first,source],
 ])
 change('table',3,{action:'accept'})
 assert.deepEqual(state.outcome_versions.filter(v=>v.outcome==='table').map(v=>[v.version,v.status,v.deadline]),[
  [1,'proposed',first],[2,'accepted',first],[3,'proposed',next],[4,'accepted',next],
 ])
 change('table',4,{body:task,deadline:null})
 assert.equal(current()[1].status,'proposed')
 assert.equal(current()[1].deadline,null)
 change('table',5,{action:'cancel'})
 assert.throws(()=>change('table',6,{body:task,deadline:next}),{status:409})
 assert.equal(current()[1].status,'cancelled')
 assert.equal(state.attention.length,0)
})

test('returning to the dinner message shows the open reply request ahead of a completion report',()=>{
 const {record,change,current,source,reply,alex,morgan}=fixture()
 record('bread','Pick up bread',null)
 change('bread',1,{action:'accept'})
 change('bread',2,{action:'complete'})
 record('meal','Saturday lunch')
 record('table','Set four places','2026-12-31',reply)
 change('table',1,{action:'accept'})
 change('table',2,{body:'Set four places',deadline:'2027-01-02'})
 const outcomes=current(),[bread,,table]=outcomes,data={outcomes,members:[alex,morgan],preferences:{}}
 assert.match(text(header(data,alex)),/1 open request.*waiting on you/)
 assert.doesNotMatch(text(header(data,morgan)),/waiting on you/)
 assert.match(text(links(outcomes,source,false)),/From a reply · Request for Alex Chen · Version 3.*Awaiting new agreement.*2027.*Saturday lunch.*\+1 more/)
 assert.doesNotMatch(text(links(outcomes,source,true)),/Set four places/)
 assert.match(text(links(outcomes,reply,true)),/Set four places/)
 assert.match(text(card(table,alex)),/For Alex Chen · Due .*2027.*Accept /)
 assert.doesNotMatch(text(card(table,alex)),/Report done/)
 assert.match(text(card(bread,morgan)),/Reported done.*without verifying/)
 assert.equal(table.source,reply)
})

test('deadlines keep their calendar year and impossible days never roll into a different month',()=>{
 const {record,change,state}=fixture()
 assert.notEqual(dueDate('2026-12-31'),dueDate('2037-12-31'))
 assert.match(dueDate('2028-02-29'),/2028/)
 assert.equal(dueDate('2027-02-29'),'Invalid due date (2027-02-29)','show the literal date on an old invalid record')
 assert.throws(()=>record('table','Set the table','2027-02-29'),{status:400})
 record('table','Set the table','2028-02-29')
 const saved=structuredClone(state)
 assert.throws(()=>change('table',1,{body:'Add a place',deadline:'2028-04-31'}),{status:400})
 assert.deepEqual(state,saved,'a rejected revision left the original wording intact')
})
