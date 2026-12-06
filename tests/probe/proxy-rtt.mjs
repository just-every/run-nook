// Probe only: cost of one D1 statement through the Node platform proxy versus inside workerd.
import {createRequire} from 'node:module';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const require=createRequire(import.meta.url),{Miniflare,convertV4MiniflareOptions}=createRequire(require.resolve('wrangler'))('miniflare');
const dir=await mkdtemp(join(tmpdir(),'rtt-'));const N=Number(process.env.N??400);
const mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:'main',compatibilityDate:'2026-09-08',modules:true,d1Databases:['DB'],d1Persist:dir,script:`export default{async fetch(r,env){const u=new URL(r.url),n=Number(u.searchParams.get('n'));const t=Date.now();for(let i=0;i<n;i++)await env.DB.prepare('SELECT ?1 AS v, (SELECT count(*) FROM t) AS c').bind(i).first();const w=Date.now();for(let i=0;i<n;i++)await env.DB.prepare('INSERT INTO t VALUES(?)').bind(i).run();return Response.json({read:w-t,write:Date.now()-w})}}`},{name:'rpc',modules:true,d1Databases:['DB'],d1Persist:dir,script:`export default{async fetch(r,env){const {sql,params,op}=await r.json();const st=env.DB.prepare(sql).bind(...params);return Response.json(await st[op]())}}`}]}));
try{
 const db=await mf.getD1Database('DB');await db.exec('CREATE TABLE t(v)');
 let t=performance.now();for(let i=0;i<N;i++)await db.prepare('SELECT ?1 AS v, (SELECT count(*) FROM t) AS c').bind(i).first();const proxyRead=performance.now()-t;
 t=performance.now();for(let i=0;i<N;i++)await db.prepare('INSERT INTO t VALUES(?)').bind(i).run();const proxyWrite=performance.now()-t;
 t=performance.now();const stmt=db.prepare('SELECT ?1 AS v');for(let i=0;i<N;i++)await stmt.bind(i).first();const proxyReuse=performance.now()-t;
 const rpc=await mf.getWorker('rpc');const call=(sql,params,op)=>rpc.fetch('http://rpc/',{method:'POST',body:JSON.stringify({sql,params,op})}).then(r=>r.json());
 t=performance.now();for(let i=0;i<N;i++)await call('SELECT ?1 AS v, (SELECT count(*) FROM t) AS c',[i],'first');const rpcRead=performance.now()-t;
 t=performance.now();const viaDispatch=async(sql,params,op)=>(await mf.dispatchFetch('http://rpc/',{method:'POST',body:JSON.stringify({sql,params,op})})).json();
 t=performance.now();const inside=await (await mf.dispatchFetch('http://x/?n='+N)).json();const insideTotal=performance.now()-t;
 console.log('RTT',JSON.stringify({N,perStmtMs:{proxyRead:+(proxyRead/N).toFixed(3),proxyWrite:+(proxyWrite/N).toFixed(3),proxyReusedPrepare:+(proxyReuse/N).toFixed(3),rpcRead:+(rpcRead/N).toFixed(3),workerdRead:+(inside.read/N).toFixed(3),workerdWrite:+(inside.write/N).toFixed(3)},insideTotal:Math.round(insideTotal)}));
}finally{await mf.dispose();await rm(dir,{recursive:true,force:true})}
