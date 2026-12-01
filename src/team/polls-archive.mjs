// Archived named ballots must match the poll, conversation and preserved counts.
export async function validateNamedPollArchive(read,manifest,{messages,actors,participant}){
 if(manifest?.tables&&!manifest.tables.some(table=>table.name==='nook_poll_named_votes'))return
 const check=condition=>{if(!condition)throw Error('invalid_named_poll_archive')}
 const polls=new Map((await read('nook_polls')).filter(poll=>poll.anonymous===0).map(poll=>[
  poll.message,{poll,options:new Map(),voters:new Set()},
 ]))
 for(const option of await read('nook_poll_options')){
  polls.get(option.message)?.options.set(option.position,{expected:option.count,actual:0})
 }
 for(const ballot of await read('nook_poll_named_votes')){
  const entry=polls.get(ballot.message)
  check(entry&&!entry.voters.has(ballot.voter)&&participant(entry.poll.conversation,ballot.voter)&&!actors.get(ballot.voter).erased)
  let choices
  try{choices=JSON.parse(ballot.choices)}catch{throw Error('invalid_named_poll_archive')}
  check(Array.isArray(choices)&&choices.length>0&&(entry.poll.multiple===1||choices.length===1)&&new Set(choices).size===choices.length)
  for(const position of choices){
   const count=entry.options.get(position)
   check(count)
   count.actual++
  }
  entry.voters.add(ballot.voter)
 }
 for(const [message,{poll,options,voters}] of polls){
  const source=messages.get(message)
  check(source?.conversation===poll.conversation&&!source.deleted&&options.size>=2&&voters.size===poll.voters)
  for(const count of options.values())check(count.actual===count.expected)
 }
}
