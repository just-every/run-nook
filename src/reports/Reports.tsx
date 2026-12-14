import {useEffect,useState} from 'react'
import {useEditorLeafReady} from '../base/modules/editor/src/react'
import './reports.css'

type ActivityRow = {label:string; value:number|string; active?:number|string}

function ActivityCount({row}:{row:ActivityRow}){
 if(row.active===undefined){
  return <div><dt>{row.label} in range</dt><dd>{row.value}</dd></div>
 }
 return <div>
  <dt style={{flexShrink:0}}>{row.label}</dt>
  <dd style={{textAlign:'right'}}>
   {typeof row.value==='number' ? row.value+' messages' : 'Message count withheld'}<br/>
   <small>{row.active} active conversations</small>
  </dd>
 </div>
}

export function Reports(){
 const [kind,setKind]=useState('administration'),[report,setReport]=useState<any>(null),[error,setError]=useState(''),[query,setQuery]=useState(''),[busy,setBusy]=useState(false)
 useEditorLeafReady(report?'reports-ready':error?'error':'reports-loading')
 async function load(nextKind=kind,nextQuery=query){setBusy(true);setReport(null);setError('');try{const response=await fetch('/api/reports/'+nextKind+'?'+nextQuery);const result:any=await response.json();if(!response.ok)throw Error(result.error);setReport(result)}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 useEffect(()=>{void load()},[])
 return <main className="reports-page"><a href="/app">Back to conversations</a><header><p className="reports-kicker">Workspace reports</p><h1>Understand the work</h1><p>Current authority, explicit gaps, no individual activity scores.</p></header><nav aria-label="Report type">{[['administration','Administration'],['commitments','Commitments']].map(([value,label])=><button key={value} aria-pressed={kind===value} onClick={()=>{setKind(value);void load(value)}}>{label}</button>)}</nav>
 <form onSubmit={e=>{e.preventDefault();const values=new FormData(e.currentTarget),params=new URLSearchParams();for(const key of ['from','until'])if(values.get(key))params.set(key,new Date(String(values.get(key))+'Z').toISOString());setQuery(params.toString());void load(kind,params.toString())}}><label>From (UTC)<input type="datetime-local" name="from"/></label><label>Until (UTC)<input type="datetime-local" name="until"/></label><button disabled={busy}>Apply range</button></form>
 {busy&&<p role="status">Computing report…</p>}{error&&<p role="alert">{error}</p>}{report&&<div data-report-ready="true"><p className="reports-meta">Computed {report.computed} · Time zone: {report.zone}{report.zoneSource?' · '+report.zoneSource:''}<br/>Range: {report.filters.from} to {report.filters.until}</p>
 {report.privateSummary&&<section aria-label="Anonymous private summary"><h2>Private conversations</h2><p>{report.privateSummary.notice}</p>{!report.privateSummary.suppressed&&<p>Conversations: {report.privateSummary.conversations} · Accepted commitments: {report.privateSummary.accepted} · Recorded decisions: {report.privateSummary.decisions}</p>}</section>}
 {kind==='administration'?<div className="reports-grid">{report.sections.map((section:any)=><section key={section.name}><h2>{section.name}</h2><p className="reports-state">{section.state}</p><p>Denominator: {section.denominator}</p><dl>{section.rows.map((row:any,index:number)=>section.name==='Activity'
  ? <ActivityCount key={index} row={row}/>
  : <div key={index}><dt>{row.label}</dt><dd>{row.value}{row.archived!==undefined?' · archived: '+row.archived:''}</dd></div>
 )}</dl><p className="reports-meta">Computed: {section.computed}<br/>Newest source row: {section.newest??'not recorded / no rows'}</p>{section.missing.map((gap:string)=><p key={gap}>{gap}</p>)}</section>)}</div>:<section><h2>Commitments and decisions</h2><p>{report.reason??`Accepted: ${report.accepted} · Overdue: ${report.overdue} · Denominator: ${report.denominator} visible outcomes`}</p>{report.missing.map((gap:string)=><p key={gap}>{gap}</p>)}{!report.reason&&<a href={'/api/reports/commitments?'+new URLSearchParams({...report.filters,snapshot:report.snapshot,format:'csv'}).toString()}>Download CSV</a>}<ul className="reports-outcomes">{report.rows.map((row:any)=><li key={row.id}><strong>{row.label}</strong><p>{row.channel} · {row.kind} · {row.status}{row.overdue?' · overdue':''} · {row.created??'undated source'}</p><a href={row.href}>Open source</a></li>)}</ul></section>}
 </div>}</main>
}
