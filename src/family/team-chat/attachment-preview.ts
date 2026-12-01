const officeTypes = {
 docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
 xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
 pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
} as const

export type OfficeFormat = keyof typeof officeTypes
export const previewTextBytes = 64 * 1024

export function attachmentPreviewKind({name,mime}: {name:string;mime:string}) {
 mime=mime.toLowerCase()
 const extension=/\.([^.]+)$/.exec(name)?.[1].toLowerCase()
 const generic=mime==='application/octet-stream'
 if(mime==='application/pdf'||generic&&extension==='pdf')return 'pdf'
 for(const format of Object.keys(officeTypes) as OfficeFormat[]){
  if(mime===officeTypes[format]||(generic||mime==='application/zip')&&extension===format)return format
 }
 if(mime==='application/zip'||extension==='zip'&&(generic||mime==='text/plain'))return 'zip'
 if(mime==='text/plain'||mime==='text/csv')return 'text'
 if(mime==='image/png'||mime==='image/jpeg')return 'image'
 return null
}
