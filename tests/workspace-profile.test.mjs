import {runCases} from './run-cases.mjs';
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {build} from 'esbuild'
import {createPortability,readArchive} from '../src/base/modules/portability/index.mjs'
import {normalizedPortability} from '../src/platform/storage/portability.mjs'
import {migrationHistory} from './migration-history.mjs'
import {teamFixture} from './team-sql-support.mjs'

const profile = new URL('../examples/juniper-legal/workspace-profile.json', import.meta.url)
const config = JSON.parse(await readFile(profile, 'utf8'))
const [investigation, termination] = config.channelCategory.options
async function profileApp(profile) {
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
   builder.onLoad({filter: /[/\\]src[/\\]brand[/\\]workspace-profile\.json$/}, () => ({
    contents: JSON.stringify(profile), loader: 'json',
   }))
  }}],
 })
 return import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
}
const app = await profileApp(config)
const denied = (operation, status) => assert.rejects(operation, error => error.status === status)

test("Workspace profile validates branding and controls channel categories", async t => {
  await runCases(t, [
    ['a workspace profile uses the sign-in name rules and keeps light accents readable', async () => {
     await assert.rejects(profileApp({brand: {...config.brand, name: '\u200b'}}), /brand name must be valid on the sign-in page/)
     const light = await profileApp({brand: {...config.brand, primaryColor: '#777777'}})
     const css = await light.workspaceThemeResponse(new Request('http://localhost/brand/workspace.css')).text()
     assert.match(css, /--rer-accent:#777777;--rer-accent-text:#000000;--rer-focus:#2a1d21;/)
    }],
    ['Juniper profile brands the workspace and validates channel categories within current access', async t => {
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
     await assert.rejects(create(member, {name: 'Unapproved public', kind: 'channel', category: investigation}),
      error => error.status === 403 && error.code === 'channel_creation_denied')
     await denied(create(owner, {name: 'Invalid choice', kind: 'private', category: 'Unlisted'}), 400)
     await denied(create(owner, {name: 'Direct', kind: 'dm', participants: [member.uid], category: investigation}), 400)
     const matter = await create(owner, {name: 'MAT-2026-014', kind: 'private', category: investigation})
     const directory = await create(owner, {name: 'Practice team', kind: 'channel', category: investigation})
     assert.equal(matter.category, investigation)
     assert.equal((await list(owner)).find(c => c.id === matter.id).category, investigation)
     assert.ok(!(await list(member)).some(c => c.id === matter.id))
     await denied(app.channelDetails(member, matter.id), 403)
     await app.write(owner, 'members', matter.id, {user: member.uid})
     assert.equal((await app.channelDetails(member, matter.id)).category, investigation)
     await denied(app.updateChannel(member, matter.id, {version: matter.version, category: termination}), 403)
     await app.write(owner, 'members', matter.id, {user: member.uid, remove: true})
     await denied(app.channelDetails(member, matter.id), 403)
     const matches = await app.browseChannels(member, '', 'WORKPLACE INVESTIGATION')
     assert.deepEqual(matches.items.map(c => [c.id, c.category]), [[directory.id, investigation]])
     const {version} = await app.channelDetails(owner, matter.id)
     const revised = await app.updateChannel(owner, matter.id, {version, category: termination})
     assert.equal(revised.category, termination)
     await denied(app.updateChannel(owner, matter.id, {version, category: null}), 409)
     assert.equal((await app.updateChannel(owner, matter.id, {version: revised.version, category: null})).category, null)
     const memberMatter = await create(member, {name: 'MAT-2026-015', kind: 'private', category: investigation})
     assert.equal(memberMatter.category, investigation)
    }],
  ]);
});


const policy = {product: 'team-chat/team-workspace', replaceableTables: ['schema_migrations','nook_storage'], ...normalizedPortability}
const buckets = {FILES: {async list(){return {objects: [], truncated: false}}, async get(){return null}}}
async function restore(source, target) {
 const exporter = await createPortability({db: source.adapter, buckets, policy})
 const exportId = await exporter.exports.create()
 let progress
 for (let step = 0; step < 100; step++) {
  progress = await exporter.exports.advance(exportId, {maxParts: 16})
  if (progress.phase !== 'building') break
 }
 assert.notEqual(progress.phase, 'building', 'the small fixture exports within 100 steps')

 const importer = await createPortability({db: target.adapter, buckets, policy, migrations: migrationHistory(policy)})
 let importId, closing
 for await (const record of readArchive(await exporter.exports.download(exportId))) {
  if (record.kind === 'manifest') importId = await importer.imports.create(record)
  else if (record.kind === 'part') await importer.imports.uploadPart(importId, record.index, record)
  else closing = record
 }
 await importer.imports.finalize(importId, {contentHash: closing.contentHash, archiveHash: closing.archiveHash})
}

test("Selected channel categories survive operational archive restore and upgrade", async t => {
  await runCases(t, [
    ['channel category survives a native backup with the generic profile', async t => {
     const source = await teamFixture()
     t.after(() => source.close())
     const target = await teamFixture({bootstrap: false})
     t.after(() => target.close())
     source.db.prepare("INSERT INTO nook_channel_categories VALUES('review',?)").run(investigation)
     await restore(source, target)
     assert.equal(target.db.prepare("SELECT category FROM nook_channel_categories WHERE conversation='review'").get().category, investigation)
    }],
    ['a backup taken before channel categories restores into the migrated schema', async t => {
     const source = await teamFixture()
     t.after(() => source.close())
     const target = await teamFixture({bootstrap: false})
     t.after(() => target.close())
     // Removing the new table also removes all three of its attached triggers.
     source.db.exec('DROP TABLE nook_channel_categories')
     const {names} = await migrationHistory(policy)()
     for (const f of [source, target]) {
      f.db.exec('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY, name TEXT, applied_at TEXT)')
      const record = f.db.prepare("INSERT INTO d1_migrations (name,applied_at) VALUES (?, '2026-12-01')")
      for (const name of names) {
       if (f === source && name === '0123_channel_categories.sql') break
       record.run(name)
      }
     }
     await restore(source, target)
     assert.equal(target.db.prepare("SELECT name FROM nook_conversations WHERE id='review'").get().name, 'Review')
     assert.deepEqual(target.db.prepare('SELECT * FROM nook_channel_categories').all(), [])
    }],
  ]);
});
