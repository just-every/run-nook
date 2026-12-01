import {createHash} from 'node:crypto'
import {searchPdf} from './search.mjs'
import {zipFixture} from './slack-import/fixture.mjs'
import {importDoorClient} from './import-door-support.mjs'
import assert from 'node:assert/strict'
// Synthetic arbitrary-type files enter through the existing, reviewed importer.
// Native upload admission is deliberately unchanged by the preview feature.
export async function importedPreviewFiles({origin,owner,member,files}){
 const base=typeof origin==='function'?origin():origin,actors={syntheticnook1:owner.user.id,syntheticnook2:member.user.id}
 const rows=[{type:'version',version:1,info:{generator:'mattermost-server',version:'12.0.0',created:'2026-10-01T00:00:00Z'}},{type:'team',team:{name:'syntheticnook',type:'I'}},{type:'channel',channel:{team:'syntheticnook',name:'previews',type:'P'}},...Object.keys(actors).map(username=>({type:'user',user:{username,teams:[{name:'syntheticnook',channels:[{name:'previews'}]}]}})),{type:'post',post:{team:'syntheticnook',channel:'previews',user:'syntheticnook1',create_at:1720000000000,message:'Synthetic preview attachments',reactions:[],attachments:files.map(file=>({path:file.name}))}}]
 const bytes=zipFixture([['import.jsonl',rows.map(row=>JSON.stringify(row)).join('\n')],...files.map(file=>['data/'+file.name,Buffer.from(file.bytes)])])
 const door=importDoorClient({origin:base,owner,source:'mattermost',users:async()=>[owner,member].map(actor=>({...actor.user,active:true,mode:'member'}))}),source=await door.inspect(bytes),review={namespace:'synthetic-nook-preview-'+crypto.randomUUID(),actors,roles:{},acceptedOmissions:[]}
 let plan=await door.plan(source,review);if(plan.needsOmissionReview){review.acceptedOmissions=[plan.omissionDigest];plan=await door.plan(source,review)}await door.finish(plan)
 const conversation=(await door.status(plan)).destinations[0].id,response=await fetch(base+`/api/conversations/${conversation}/messages`,{headers:{cookie:owner.cookie}});assert.equal(response.status,200);const messages=await response.json()
 return {conversation,files:messages.flatMap(message=>message.attachments)}
}

export const documentPreviewOrigin='https://preview-external.example.test'
const xml='http://schemas.openxmlformats.org/'
const word=xml+'wordprocessingml/2006/main',spreadsheet=xml+'spreadsheetml/2006/main'
const presentation=xml+'presentationml/2006/main',drawing=xml+'drawingml/2006/main'
const relationships=xml+'officeDocument/2006/relationships'
const packageRelationships=xml+'package/2006/relationships'
const officeMime='application/vnd.openxmlformats-officedocument.'
const escapeXml=value=>value.replaceAll('&','&amp;').replaceAll('<','&lt;')
const rels=(...entries)=>`<Relationships xmlns="${packageRelationships}">${entries.map(([id,type,target,external])=>
 `<Relationship Id="${id}" Type="${relationships}/${type}" Target="${target}"${external?' TargetMode="External"':''}/>`).join('')}</Relationships>`
function officePackage(main,contentTypes,entries,deflate=true){
 const types=`<Types xmlns="${xml}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${
  Object.entries(contentTypes).map(([part,type])=>`<Override PartName="/${part}" ContentType="${officeMime}${type}+xml"/>`).join('')}</Types>`
 return zipFixture([['[Content_Types].xml',types],['_rels/.rels',rels(['rId1','officeDocument',main])],...entries],{deflate})
}

export function wordPreviewFixture(text,{deflate=true,extraEntries=[],preamble=''}={}){
 const main='word/document.xml'
 return officePackage(main,{[main]:'wordprocessingml.document.main'},[
  [main,`${preamble}<w:document xmlns:w="${word}" xmlns:r="${relationships}"><w:body><w:p><w:hyperlink r:id="external"><w:r><w:t>${escapeXml(text)}</w:t></w:r></w:hyperlink></w:p><w:altChunk r:id="linkedContent"/></w:body></w:document>`],
  ['word/_rels/document.xml.rels',rels(['external','hyperlink',documentPreviewOrigin+'/word',true],['linkedContent','aFChunk',documentPreviewOrigin+'/document',true])],
  ...extraEntries,
 ],deflate)
}

function officePreviewSamples(){
 const wordText='Word rollout notes & <img src="'+documentPreviewOrigin+'/inline">'
 const sheetMain='xl/workbooks/budget.xml',sheetOne='xl/worksheets/follow-up.xml',sheetTwo='data/rollout.xml',strings='xl/text/labels.xml'
 const workbook=officePackage(sheetMain,{
  [sheetMain]:'spreadsheetml.sheet.main',[sheetOne]:'spreadsheetml.worksheet',[sheetTwo]:'spreadsheetml.worksheet',[strings]:'spreadsheetml.sharedStrings',
 },[
  [sheetMain,`<workbook xmlns="${spreadsheet}" xmlns:r="${relationships}"><sheets><sheet name="Rollout budget" sheetId="2" r:id="budget"/><sheet name="Later" sheetId="1" r:id="later"/></sheets><externalReferences><externalReference r:id="external"/></externalReferences></workbook>`],
  ['xl/workbooks/_rels/budget.xml.rels',rels(['later','worksheet','../worksheets/follow-up.xml'],['budget','worksheet','/data/rollout.xml'],['strings','sharedStrings','../text/labels.xml'],['external','externalLink',documentPreviewOrigin+'/workbook',true])],
  [strings,`<sst xmlns="${spreadsheet}"><si><r><t>Seats</t></r><r><t> booked</t></r></si></sst>`],
  [sheetOne,`<worksheet xmlns="${spreadsheet}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Follow-up</t></is></c></row></sheetData></worksheet>`],
  [sheetTwo,`<worksheet xmlns="${spreadsheet}"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="D1"><f>WEBSERVICE("${documentPreviewOrigin}/formula")</f><v>17</v></c></row></sheetData></worksheet>`],
 ])
 const deckMain='ppt/presentation.xml',slideOne='ppt/slides/slide1.xml',slideTwo='ppt/slides/slide2.xml'
 const slide=(text,image='')=>`<p:sld xmlns:p="${presentation}" xmlns:a="${drawing}" xmlns:r="${relationships}"><p:cSld><p:spTree><p:sp><p:txBody><a:bodyPr/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>${image}</p:spTree></p:cSld></p:sld>`
 const deck=officePackage(deckMain,{
  [deckMain]:'presentationml.presentation.main',[slideOne]:'presentationml.slide',[slideTwo]:'presentationml.slide',
 },[
  [deckMain,`<p:presentation xmlns:p="${presentation}" xmlns:r="${relationships}"><p:sldIdLst><p:sldId id="256" r:id="first"/><p:sldId id="257" r:id="second"/></p:sldIdLst></p:presentation>`],
  ['ppt/_rels/presentation.xml.rels',rels(['second','slide','slides/slide1.xml'],['first','slide','slides/slide2.xml'])],
  [slideOne,slide('Next steps')],
  [slideTwo,slide('PowerPoint launch briefing','<p:pic><p:blipFill><a:blip r:link="external"/></p:blipFill></p:pic>')],
  ['ppt/slides/_rels/slide2.xml.rels',rels(['external','image',documentPreviewOrigin+'/slide-image',true])],
 ])
 return [
  {name:'rollout.docx',mime:officeMime+'wordprocessingml.document',bytes:wordPreviewFixture(wordText),text:wordText},
  {name:'rollout.XLSX',mime:'application/octet-stream',bytes:workbook,text:'Rollout budget\nSeats booked\t\t\t17\n\nLater\nFollow-up'},
  {name:'rollout.pptx',mime:officeMime+'presentationml.presentation',bytes:deck,text:'Slide 1\nPowerPoint launch briefing\n\nSlide 2\nNext steps'},
 ]
}

export function documentPreviewSamples(){
 const text='Synthetic PDF rollout notes'
 return [{name:'rollout.pdf',mime:'application/pdf',bytes:searchPdf(text,{externalUrl:documentPreviewOrigin+'/pdf'}),text},...officePreviewSamples()]
}

// Exercise the existing native upload door for the same bytes on both surfaces.
export async function uploadPreviewDocument(origin,owner,conversation,{name,mime,bytes}){
 const headers={cookie:owner.cookie,origin,'content-type':'application/json'}
 const call=async(path,method,body,extra={})=>{
  const result=await fetch(origin+path,{method,body,headers:{...headers,...extra}})
  assert.equal(result.status,200,await result.clone().text())
  return result.json()
 }
 if(mime==='application/pdf'){
  return call(`/api/conversations/${conversation}/attachments`,'POST',JSON.stringify({name,mime,data:bytes.toString('base64'),intent:crypto.randomUUID()}))
 }
 const declared=await call(`/api/conversations/${conversation}/uploads`,'POST',JSON.stringify({
  name,mime,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),intent:crypto.randomUUID(),
 }))
 await call(`/api/uploads/${declared.id}/parts/1`,'PUT',bytes,{'content-type':'application/octet-stream'})
 const {file}=await call(`/api/uploads/${declared.id}/complete`,'POST')
 return file
}
