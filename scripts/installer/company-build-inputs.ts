import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {normalizePath, type Plugin} from 'vite'
import {companyContacts} from './company-branding'

const sourceFile=(name:string)=>normalizePath(fileURLToPath(new URL('../../src/'+name,import.meta.url)))
const firstRun=sourceFile('first-run.json'),branding=sourceFile('branding.json')
const serverModule='virtual:nook-first-run'

export const companyBuildInputs:Plugin={
 name:'nook-company-inputs',
 enforce:'pre',
 resolveId(id) {
  if(id===serverModule&&this.environment.config.consumer==='server')return '\0'+serverModule
 },
 async load(id) {
  if(id!=='\0'+serverModule||this.environment.config.consumer!=='server')return
  this.addWatchFile(firstRun)
  const {content}=JSON.parse(await readFile(firstRun,'utf8'))
  return 'export default '+JSON.stringify(content??null)
 },
 async transform(source,id) {
  if(id!==branding)return
  this.addWatchFile(firstRun)
  const {content,contentNameAssumed}=JSON.parse(await readFile(firstRun,'utf8'))
  if(!content)return
  // Both the Worker and browser import the public brand. Only the server
  // module above receives the staff introduction and offers.
  const brand=JSON.parse(source)
  const name=contentNameAssumed?brand.name:(content.name??brand.name)
  return JSON.stringify({...brand,name,contact:companyContacts(content)})
 },
}
