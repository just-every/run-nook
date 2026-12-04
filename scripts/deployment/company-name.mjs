import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {readPrivateFile,writePrivateFile} from '@runeditrun/rer/private-files';

const firstRunPath='src/first-run.json';

export async function withCompanyName(directory,context,deploy){
 const {answerInput,options,root}=context;
 if(!answerInput?.company)return deploy(context);

 const path=join(directory,`${options.environment??'production'}.company-name.json`);
 const saved=await readPrivateFile(path).catch(error=>{
  if(error.code!=='ENOENT')throw error;
 });
 const name=answerInput.company.name;
 if(name){
  const result=await deploy(context);
  const next=JSON.stringify(name)+'\n';
  if(next!==saved)await writePrivateFile(path,next);
  return result;
 }

 const source=await readFile(join(root,firstRunPath),'utf8');
 const firstRun=JSON.parse(source);
 const sourceName=firstRun.contentNameAssumed?undefined:firstRun.content?.name;
 const retained=saved===undefined?sourceName:JSON.parse(saved);
 if(!retained)return deploy(context);

 // Use rer's existing build overlay. The current answers supply the contacts,
 // so retaining the name never brings back a withdrawn email or website.
 const files=answerInput.files;
 const current=JSON.parse(files[firstRunPath]??source);
 const updated={...current,content:{...current.content,name:retained},contentNameAssumed:false};
 return deploy({...context,answerInput:{...answerInput,files:{...files,[firstRunPath]:JSON.stringify(updated)}}});
}
