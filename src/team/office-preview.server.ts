import {SaxesParser,type SaxesTagNS} from 'saxes'
import {posix} from 'node:path'
import {previewTextBytes,type OfficeFormat} from '../family/team-chat/attachment-preview'
import {readSlackZip,ZIP_LIMITS} from '../imports/zip.mjs'

export const documentPreviewBytes=8*1024*1024
const officeZipLimits={...ZIP_LIMITS,archive:documentPreviewBytes,entries:512,entry:4*1024*1024,total:16*1024*1024}

const namespace=(transitional:string,strict:string)=>new Set([
 'http://schemas.openxmlformats.org/'+transitional,'http://purl.oclc.org/ooxml/'+strict,
])
const word=namespace('wordprocessingml/2006/main','wordprocessingml/main')
const sheet=namespace('spreadsheetml/2006/main','spreadsheetml/main')
const presentation=namespace('presentationml/2006/main','presentationml/main')
const drawing=namespace('drawingml/2006/main','drawingml/main')
const relationships=namespace('officeDocument/2006/relationships','officeDocument/relationships')
const packageRelationships=new Set(['http://schemas.openxmlformats.org/package/2006/relationships'])
const is=(tag:SaxesTagNS|undefined,ns:Set<string>,local:string)=>tag?.local===local&&ns.has(tag.uri)
const attr=(tag:SaxesTagNS,local:string,ns?:Set<string>)=>
 Object.values(tag.attributes).find(a=>a.local===local&&(ns?ns.has(a.uri):a.uri===''))?.value

type Parts=Map<string,Uint8Array>
type Visit={
 open?:(tag:SaxesTagNS,parent:SaxesTagNS|undefined)=>void
 text?:(text:string,tag:SaxesTagNS,parent:SaxesTagNS|undefined)=>void
 close?:(tag:SaxesTagNS,parent:SaxesTagNS|undefined)=>void
}

function readXml(parts:Parts,path:string,ns:Set<string>,root:string,visit:Visit){
 const bytes=parts.get(path)
 if(!bytes)throw Error('Missing Office part')
 const encoding=bytes[0]===0xff&&bytes[1]===0xfe?'utf-16le':bytes[0]===0xfe&&bytes[1]===0xff?'utf-16be':'utf-8'
 const parser=new SaxesParser({xmlns:true})
 const stack:SaxesTagNS[]=[]
 parser.on('doctype',()=>{throw Error('Office XML cannot contain a DTD')})
 parser.on('opentag',tag=>{
  if(stack.length>=64||!stack.length&&!is(tag,ns,root))throw Error('Invalid Office XML structure')
  visit.open?.(tag,stack.at(-1))
  stack.push(tag)
 })
 const text=(value:string)=>{
  const tag=stack.at(-1)
  if(tag)visit.text?.(value,tag,stack.at(-2))
 }
 parser.on('text',text)
 parser.on('cdata',text)
 parser.on('closetag',tag=>{
  stack.pop()
  visit.close?.(tag,stack.at(-1))
 })
 parser.write(new TextDecoder(encoding,{fatal:true}).decode(bytes)).close()
}

class PreviewText {
 private chunks:string[]=[]
 private length=0
 truncated=false
 add(text:string){
  if(this.truncated)return
  const remaining=previewTextBytes-this.length
  if(text.length>remaining)this.truncated=true
  if(!remaining||!text)return
  // Keep UTF-16 pairs together here. The response separately enforces the UTF-8 byte limit.
  const end=remaining<text.length&&/[\ud800-\udbff]/.test(text[remaining-1])?remaining-1:remaining
  const chunk=text.slice(0,end)
  this.chunks.push(chunk)
  this.length+=chunk.length
 }
 result(){return {text:this.chunks.join('').trim(),truncated:this.truncated}}
}

function paragraphs(parts:Parts,path:string,format:'docx'|'pptx',out:PreviewText){
 const ns=format==='docx'?word:drawing
 let paragraphDepth=0
 readXml(parts,path,format==='docx'?word:presentation,format==='docx'?'document':'sld',{
  open(tag){
   if(is(tag,ns,'p'))paragraphDepth++
   if(!paragraphDepth||!ns.has(tag.uri))return
   if(tag.local==='br'||tag.local==='cr')out.add('\n')
   if(tag.local==='tab')out.add('\t')
  },
  text(value,tag){if(paragraphDepth&&is(tag,ns,'t'))out.add(value)},
  close(tag){if(is(tag,ns,'p')){out.add('\n');paragraphDepth--}},
 })
}

type PartReference={id:string;name?:string}
type Relationship={kind:string;path:string}
function localRelationships(parts:Parts,source:string,kinds:Set<string>){
 const targets=new Map<string,Relationship>()
 const directory=posix.dirname(source)
 const path=source?posix.join(directory,'_rels',posix.basename(source)+'.rels'):'_rels/.rels'
 if(source&&!parts.has(path))return targets
 readXml(parts,path,packageRelationships,'Relationships',{
  open(tag,parent){
   if(!is(tag,packageRelationships,'Relationship')||!is(parent,packageRelationships,'Relationships'))return
   if((attr(tag,'TargetMode')??'Internal')!=='Internal')return
   const type=attr(tag,'Type')??'',separator=type.lastIndexOf('/'),kind=type.slice(separator+1)
   if(!kinds.has(kind)||!relationships.has(type.slice(0,separator)))return
   const target=attr(tag,'Target'),id=attr(tag,'Id')
   if(!id||!target||target.startsWith('//')||/[\s:#?\\]/.test(target))throw Error('Invalid Office relationship')
   if(targets.has(id)||targets.size>=officeZipLimits.entries)throw Error('Repeated or excessive Office relationships')
   targets.set(id,{kind,path:posix.resolve('/',directory,target).slice(1)})
  },
 })
 return targets
}

function singlePart(targets:Map<string,Relationship>,kind:string){
 const matches=[...targets.values()].filter(target=>target.kind===kind)
 if(matches.length>1)throw Error('Repeated Office package part')
 return matches[0]?.path
}

function orderedParts(parts:Parts,main:string,format:'xlsx'|'pptx',targets:Map<string,Relationship>){
 const isSheet=format==='xlsx'
 const ns=isSheet?sheet:presentation
 const references:PartReference[]=[]
 readXml(parts,main,ns,isSheet?'workbook':'presentation',{
  open(tag,parent){
   if(!is(tag,ns,isSheet?'sheet':'sldId')||!is(parent,ns,isSheet?'sheets':'sldIdLst'))return
   const id=attr(tag,'id',relationships)
   if(id){
    if(references.length>=officeZipLimits.entries)throw Error('Too many Office content references')
    references.push({id,name:isSheet?attr(tag,'name'):undefined})
   }
  },
 })
 const seen=new Set<string>()
 return references.flatMap((ref,index)=>{
  const target=targets.get(ref.id)
  if(target?.kind!==(isSheet?'worksheet':'slide'))return []
  const {path}=target
  if(seen.has(path))throw Error('Repeated Office content part')
  seen.add(path)
  return [{path,label:ref.name||(isSheet?'Sheet ':'Slide ')+(index+1)}]
 })
}

function sharedStrings(parts:Parts,path?:string){
 const strings:string[]=[]
 if(!path)return strings
 let value:string[]=[]
 readXml(parts,path,sheet,'sst',{
  open(tag){if(is(tag,sheet,'si'))value=[]},
  text(text,tag,parent){if(is(tag,sheet,'t')&&(is(parent,sheet,'si')||is(parent,sheet,'r')))value.push(text)},
  close(tag){if(is(tag,sheet,'si'))strings.push(value.join(''))},
 })
 return strings
}

function worksheet(parts:Parts,path:string,strings:string[],out:PreviewText){
 let inData=false,inRow=false,column=0,cellColumn=0,type:string|undefined,value:string[]|null=null
 readXml(parts,path,sheet,'worksheet',{
  open(tag,parent){
   if(is(tag,sheet,'sheetData'))inData=true
   if(inData&&is(tag,sheet,'row')){inRow=true;column=0}
   if(inRow&&is(tag,sheet,'c')&&is(parent,sheet,'row')){
    const reference=attr(tag,'r')
    if(reference===undefined)cellColumn=column+1
    else{
     const letters=/^([A-Z]{1,3})[1-9]\d{0,6}$/.exec(reference)?.[1]
     if(!letters)throw Error('Invalid worksheet cell reference')
     cellColumn=0
     for(const letter of letters)cellColumn=cellColumn*26+letter.charCodeAt(0)-64
    }
    if(cellColumn<=column||cellColumn>16384)throw Error('Invalid worksheet column')
    type=attr(tag,'t')
    value=[]
   }
  },
  text(text,tag,parent){
   if(!value)return
   if(type==='inlineStr'?is(tag,sheet,'t')&&(is(parent,sheet,'is')||is(parent,sheet,'r')):is(tag,sheet,'v')&&is(parent,sheet,'c'))value.push(text)
  },
  close(tag){
   if(value&&is(tag,sheet,'c')){
    out.add('\t'.repeat(cellColumn-Math.max(column,1)))
    const cached=value.join('')
    out.add(type==='s'?(/^\d{1,9}$/.test(cached)?strings[Number(cached)]??'':''):cached)
    column=cellColumn
    value=null
   }
   if(inRow&&is(tag,sheet,'row')){if(column)out.add('\n');inRow=false}
   if(is(tag,sheet,'sheetData'))inData=false
  },
 })
}

export function officePreview(bytes:Uint8Array,format:OfficeFormat){
 const {files}=readSlackZip(bytes,officeZipLimits)
 const main=singlePart(localRelationships(files,'',new Set(['officeDocument'])),'officeDocument')
 if(!main)throw Error('Missing Office document relationship')
 const out=new PreviewText()
 if(format==='docx')paragraphs(files,main,format,out)
 else{
  const targets=localRelationships(files,main,new Set(format==='xlsx'?['worksheet','sharedStrings']:['slide']))
  const ordered=orderedParts(files,main,format,targets)
  const strings=format==='xlsx'?sharedStrings(files,singlePart(targets,'sharedStrings')):[]
  for(const {path,label} of ordered){
   if(out.truncated)break
   out.add(label+'\n')
   if(format==='xlsx')worksheet(files,path,strings,out)
   else paragraphs(files,path,format,out)
   out.add('\n')
  }
 }
 return out.result()
}
