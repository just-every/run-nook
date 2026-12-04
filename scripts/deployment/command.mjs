import {cp,mkdir,mkdtemp,readFile,rename,rm} from 'node:fs/promises';
import {join,relative} from 'node:path';
import {ownerDeploy} from '@runeditrun/rer/deploy';
import {privateDirectory,writePrivateFile} from '@runeditrun/rer/private-files';
import {invalid} from '@runeditrun/rer/errors';
import {withCompanyName} from './company-name.mjs';

export const ownerProduct='.rer/deploy/product';

// Base deploy-kit packages migrations from migrations/core; stage the build
// and Nook's flat additive history there without touching the checkout.
async function stageProduct(root){
 const directory=await privateDirectory(root,['.rer','deploy']);
 await writePrivateFile(join(directory,'.gitignore'),'*\n');
 const stage=await mkdtemp(join(directory,'prepare-'));
 try{
  const product=join(stage,'product');
  await mkdir(join(product,'migrations'),{recursive:true});
  await cp(join(root,'dist'),join(product,'dist'),{recursive:true});
  await cp(join(root,'migrations'),join(product,'migrations','core'),{recursive:true});
  await rm(join(root,ownerProduct),{recursive:true,force:true});
  await rename(product,join(root,ownerProduct));
 }finally{await rm(stage,{recursive:true,force:true});}
}

// The pinned rer's own deploy (ownerDeploy) runs Nook's deploy from the staged product, so mail is decided as rer
// decides it for every seed: the mail settings given in the environment or --env-file, else, from a computer connected
// to a Run Edit Run Business, the Business's relay sender, else mail off (MAIL_PROVIDER=none, sign in with rer signin).
// It also supplies the declared secrets (fresh session and setup secrets), checks health, claims the hosted owner with
// the one-time setup token and retires it. The build stages the product (dist and migrations/core) it deploys.
export function deployment(lifecycle){
 const staged={...lifecycle,run:async(root,...rest)=>{await lifecycle.run(root,...rest);await stageProduct(root);}};
 return Object.assign(async context=>{
  const {root}=context;
  let declaration;try{declaration=JSON.parse(await readFile(join(root,'owner-deployment.json'),'utf8'))}catch{throw invalid('Restore a valid owner-deployment.json before deploying.')}
  const directory=await privateDirectory(root,['.rer','deploy']);
  const path=join(directory,'owner-declaration.json');
  await writePrivateFile(path,JSON.stringify({...declaration,productDirectory:ownerProduct})+'\n');
  try{return await withCompanyName(directory,context,ownerDeploy(relative(root,path),staged));}
  finally{await rm(path,{force:true});}
 },{declaration:'owner-deployment.json',managesHostedOwner:true,acceptsDeployAnswers:true});
}
