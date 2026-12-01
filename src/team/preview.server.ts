import {readSlackZip,ZIP_LIMITS} from '../imports/zip.mjs'
import {attachmentPreviewKind,previewTextBytes} from '../family/team-chat/attachment-preview'
import {fail} from '../family/team-chat/domain'
import type {Context} from '../platform/storage/context'
import {download} from '../platform/storage/files'
import {extractFileText} from '../search/file-extract'
import {safeImageType} from './image-format.mjs'
import {documentPreviewBytes,officePreview} from './office-preview.server'

async function textPrefix(body:ReadableStream<Uint8Array>,size:number){
 const bytes=new Uint8Array(Math.min(size,previewTextBytes))
 const reader=body.getReader()
 let offset=0
 try{
  while(offset<bytes.length){
   const {value,done}=await reader.read()
   if(done)break
   const chunk=value.subarray(0,bytes.length-offset)
   bytes.set(chunk,offset)
   offset+=chunk.length
  }
 }finally{await reader.cancel()}
 return bytes.subarray(0,offset)
}

export async function preview(c:Context,id:string){
 const file=await download(c,id)
 const kind=attachmentPreviewKind(file.metadata)
 if(!kind){await file.body.cancel();return fail(415,'This file is available as a download')}
 let bytes:Uint8Array,mime='text/plain; charset=utf-8',truncated=false
 if(kind==='text'){
  bytes=await textPrefix(file.body,file.metadata.size)
  truncated=file.metadata.size>bytes.length
 }else if(kind==='image'){
  bytes=new Uint8Array(await new Response(file.body).arrayBuffer())
  mime=safeImageType(bytes)??fail(415,'Image cannot be safely previewed')
  if(mime!==file.metadata.mime)fail(415,'Image cannot be safely previewed')
 }else{
  const limit=kind==='zip'?ZIP_LIMITS.archive:documentPreviewBytes
  if(file.metadata.size>limit){await file.body.cancel();fail(415,'File exceeds preview limits')}
  const input=new Uint8Array(await new Response(file.body).arrayBuffer())
  if(input.length!==file.metadata.size)fail(503,'File integrity unavailable')
  let text:string|null
  if(kind==='zip'){
   try{
    const archive=readSlackZip(input,{...ZIP_LIMITS,entries:200})
    text=[...archive.directories].map(name=>name+'/ · directory')
     .concat([...archive.files].map(([name,value])=>name+' · '+value.length+' bytes')).join('\n')||'Empty ZIP archive'
   }catch{return fail(415,'ZIP preview unavailable: malformed archive or preview bounds exceeded')}
  }else if(kind==='pdf'){
   text=await extractFileText(input,'application/pdf').catch(()=>null)
  }else{
   try{({text,truncated}=officePreview(input,kind))}
   catch{return fail(415,'Document text preview unavailable')}
  }
  if(!text&&!truncated)fail(415,'Document text preview unavailable')
  bytes=new TextEncoder().encode(text??'')
 }
 // Recheck after consuming and parsing private R2 bytes.
 const row=await c.one("SELECT conversation FROM nook_attachments WHERE id=? AND state IN ('staged','attached') AND (state='attached' OR (author=? AND expires>CAST(unixepoch('subsec')*1000 AS INTEGER)))",[id,c.uid])
 if(!row)fail(404,'Attachment unavailable')
 await c.check(row.conversation)

 let body:BodyInit
 if(kind==='image')body=Uint8Array.from(bytes).buffer
 else{
  const clipped=bytes.length>previewTextBytes
  body=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,previewTextBytes),{stream:clipped||kind==='text'&&truncated})
  truncated||=clipped
 }
 return new Response(body,{headers:{
  'Content-Type':mime,
  'Content-Disposition':'inline',
  'Cache-Control':'private, no-store',
  'X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; sandbox",
  ...(kind!=='image'?{'X-Nook-Preview-Truncated':String(truncated)}:{}),
 }})
}
