import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {build} from 'esbuild'
import {teamFixture} from './team-sql-support.mjs'

const profile = new URL('../examples/juniper-legal/workspace-profile.json', import.meta.url)
const config = JSON.parse(await readFile(profile, 'utf8'))
const [investigation, termination] = config.channelCategory.options
const {outputFiles} = await build({
 stdin: {contents: `
  export {Context} from './src/platform/storage/context'
  export {read} from './src/platform/storage/read'
  export {write} from './src/platform/storage/commands'
  export {browseChannels} from './src/team/channels.server'
  export {channelDetails,updateChannel} from './src/team/channel-lifecycle.server'
  export {updateWorkspacePolicy} from './src/team/workspace-policy.server'
  export {workspaceBrand,workspaceWelcome} from './src/brand/workspace-profile.mjs'
  export {workspaceThemeResponse} from './src/brand/workspace-theme'
 `, resolveDir: process.cwd()},
 bundle: true, platform: 'node', format: 'esm', write: false,
 plugins: [{name: 'example-profile', setup(builder) {
  builder.onLoad({filter: /[/\\]src[/\\]brand[/\\]workspace-profile\.json$/}, async () => ({
   contents: await readFile(profile, 'utf8'), loader: 'json',
  }))
 }}],
})
const app = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
const denied = (operation, status) => assert.rejects(operation, error => error.status === status)

test('Juniper profile brands the workspace and validates channel categories within current access', async t => {
 assert.equal(app.workspaceBrand.name, config.brand.name)
 assert.equal(app.workspaceWelcome, config.brand.welcome)
 const css = app.workspaceThemeResponse(new Request('http://localhost/brand/workspace.css'))
 assert.match(await css.text(), new RegExp('--rer-accent:' + config.brand.primaryColor, 'i'))

 const f = await teamFixture()
 t.after(() => f.close())
 const email = 'category-member@example.test'
 await f.accept(await f.invite(email))
 const env = {DB: f.adapter, CHAT_HUB: {idFromName: () => '', get: () => ({fetch: async () => new Response()})}}
 const owner = new app.Context(env, f.owner)
 const member = new app.Context(env, (await f.authenticate(email)).session)
 const create = (actor, input) => app.write(actor, 'conversations', '', input)
 const list = actor => app.read(actor, 'conversations')

 await app.updateWorkspacePolicy(owner, {version: 0, create_public: 'admins', create_private: 'members', archive: 'admins'})
 await denied(create(member, {name: 'Unapproved public', kind: 'channel', category: investigation}), 403)
 await denied(create(owner, {name: 'Invalid choice', kind: 'private', category: 'Unlisted'}), 400)
 await denied(create(owner, {name: 'Direct', kind: 'dm', participants: [member.uid], category: investigation}), 400)
 const matter = await create(owner, {name: 'MAT-2026-014', kind: 'private', category: investigation})
 const directory = await create(owner, {name: 'Practice team', kind: 'channel', category: investigation})
 assert.equal(matter.category, investigation)
 assert.equal((await list(owner)).find(c => c.id === matter.id).category, investigation)
 assert.ok(!(await list(member)).some(c => c.id === matter.id))
 await denied(app.channelDetails(member, matter.id), 403)
 const matches = await app.browseChannels(member, '', 'WORKPLACE INVESTIGATION')
 assert.deepEqual(matches.items.map(c => [c.id, c.category]), [[directory.id, investigation]])
 const revised = await app.updateChannel(owner, matter.id, {version: matter.version, category: termination})
 assert.equal(revised.category, termination)
 await denied(app.updateChannel(owner, matter.id, {version: matter.version, category: null}), 409)
 assert.equal((await app.updateChannel(owner, matter.id, {version: revised.version, category: null})).category, null)
 const memberMatter = await create(member, {name: 'MAT-2026-015', kind: 'private', category: investigation})
 assert.equal(memberMatter.category, investigation)
})
