import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

export async function agentGuide(root) {
 const path='docs/agents.md';
 const marker='\n## Tools\n';
 const before=await readFile(join(root,path),'utf8');
 const at=before.indexOf(marker);
 if(at===-1)throw Error(`${path} is missing its tool inventory marker`);
 const {tools}=JSON.parse(await readFile(join(root,'agent-surface.json'),'utf8'));
 const rows=tools.map(({name,scope,classes,clauses}) =>
  `| \`${name}\` | \`${scope}\` | ${classes.join(', ')} | ${clauses.join(', ')} |`);
 return [
  before.slice(0,at).trimEnd(),'',
  '## Tools','','| Tool | Scope | Classes | Contract clauses |',
  '| --- | --- | --- | --- |',...rows,'',
 ].join('\n');
}
