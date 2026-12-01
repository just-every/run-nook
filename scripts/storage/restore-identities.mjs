import {constants} from 'node:fs';
import {open} from 'node:fs/promises';
import {dirname,join,resolve,sep} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {localOperation} from '@runeditrun/rer/local/operation';
import {privateDirectory,privateFile} from '@runeditrun/rer/local/files';
import {localDatabaseFiles} from '../local/prerequisites.mjs';
import {retainedPeople,validateRecovery,writeRecoveredIdentities} from './recover-identities.mjs';

async function importedDatabase(root) {
 const candidates=[];
 for(const file of await localDatabaseFiles(root)) {
  const db=new DatabaseSync(file,{readOnly:true});
  try {
   if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='nook_storage'").get())
    candidates.push(file);
  } finally {db.close()}
 }
 if(candidates.length!==1)throw Error('Expected one restored Nook D1 database. Import into a fresh checkout before setup.');
 return candidates[0];
}

async function loadMapping(path) {
 const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try {
  const info=await file.stat();
  if(!info.isFile()||info.nlink!==1||(info.mode&0o077)||(process.getuid&&info.uid!==process.getuid()))
   throw Error('Use an owned, private mapping file (chmod 600).');
  return JSON.parse(await file.readFile('utf8'));
 } finally {await file.close()}
}

async function restoreIdentities(root,action,file) {
 const path=resolve(root,file);
 if(!path.startsWith(join(root,'exports')+sep))
  throw Error('Keep the identity mapping in the private exports/ directory.');
 const operation=await localOperation(root);
 try {
  const db=new DatabaseSync(await importedDatabase(root),{readOnly:action==='--prepare'});
  try {
   if(!db.prepare("SELECT 1 FROM nook_audit WHERE kind='archive.import.complete' AND service='portability' AND outcome='confirmed'").get())
    throw Error('No completed archive import found. Run rer import in a fresh checkout first.');
   await privateDirectory(root,dirname(path));
   if(action==='--prepare'){
    if(db.prepare('SELECT 1 FROM oa_bootstrap').get())throw Error('This installation already has an owner claim.');
    const people=retainedPeople(db);
    const owners=people.filter(person=>person.active&&person.role==='owner');
    const users=people.map(({id,email,role})=>({id,email:email??'',role}));
    await privateFile(path,JSON.stringify({owner:owners.length===1?owners[0].id:'',users},null,2)+'\n');
    return 'Wrote a private mapping for '+users.length+' people. Review it before applying.';
   }
   const mapping=await loadMapping(path);
   db.exec('BEGIN IMMEDIATE');
   const users=await validateRecovery(db,mapping);
   const result=writeRecoveredIdentities(db,mapping.owner,users);
   db.exec('COMMIT');
   return 'Recovered '+result.users+' identities with zero sessions. Run setup using the mapped owner mailbox.';
  } finally {db.close()} // Closing an uncommitted transaction rolls back all auth writes.
 } finally {await operation.release()}
}

try {
 const args=process.argv.slice(2);
 if(args[0]==='--')args.shift();
 const [action,file,...extra]=args;
 if(!['--prepare','--apply'].includes(action)||!file||extra.length)
  throw Error('Usage: rer run restore:identities -- --prepare|--apply exports/mapping.json');
 console.log(await restoreIdentities(process.cwd(),action,file));
} catch(error) {
 console.error(error instanceof SyntaxError?'The mapping must be valid JSON.':error.message);
 process.exitCode=4;
}
