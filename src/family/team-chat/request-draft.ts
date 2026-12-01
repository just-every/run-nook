export type DraftEvidence = {
 source:string
 sourceVersion:number
 agreement:string
 agreementVersion:number
}

export type RequestDraft = DraftEvidence & {
 body:string
 deadline:string|null
 assignee:string
 assigneeName:string
}

export function namedAsk(body:string) {
 // Recognize direct address and a specific task. Questions and quoted prose
 // elsewhere in a message are too easy to mistake for a request.
 const match=/^(?:@?([^,\n]{1,100}),[^\S\n]*|@([^,\n]{1,100}?)[^\S\n]+)(?:(?:can|could|would|will) you\s+(?:please\s+)?|please\s+)([^\n]+?)[?!.]?$/iu.exec(body.trim())
 if(!match)return null
 const [,address,mention,task]=match
 const due=/\s+by (\d{4}-\d{2}-\d{2})$/i.exec(task)
 const deadline=due&&Number.isFinite(Date.parse(due[1]))&&new Date(due[1]).toISOString().startsWith(due[1]+'T')?due[1]:null
 const scope=(deadline&&due?task.slice(0,due.index):task).trim()
 if(scope.length>8000||/[?;\n]/u.test(scope)||!/^\S+\s+\S/u.test(scope)||
  /^(?:(?:do|handle|take care of|help with|look (?:at|into)|check|fix) (?:it|this|that|something|anything|things)|help (?:me|us)(?: out)?|do (?:me|us) a favou?r|take a look)$/iu.test(scope))return null
 return {name:(address??mention).trim(),task,body:scope,deadline}
}

export function explicitlyAgrees(body:string,task:string,scope:string) {
 const normalize=(value:string)=>value.trim().replaceAll('’',"'").replace(/[.!]+$/u,'').toLowerCase()
 const reply=normalize(body).replace(/^(?:yes|sure),?\s+/u,'')
 if(/^(?:yes|sure|i (?:will|can)|i(?:'ll| will| can) (?:do (?:it|that)|take care of (?:it|that)))$/u.test(reply))return true
 return [task,scope].some(work=>["i'll "+normalize(work),'i will '+normalize(work)].includes(reply))
}

export function requestEvidenceHref(conversation:string,thread:string,message:string) {
 return '/app?'+new URLSearchParams({view:'chat',conversation,thread,focus:message})
}
