import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {importBrowser} from './scripts/import-browser.mjs'
import {campfireSqlite} from './scripts/campfire-sqlite.mjs'
import {demoSockets} from './src/base/modules/demo/vite.mjs'
import { cloudflare } from '@cloudflare/vite-plugin'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, normalizePath, type Plugin } from 'vite'
import { assertBuildStateSafe, persistencePath } from './scripts/persistence.mjs'
import { docsSite } from './src/docs/build/plugin.ts'
import { archiveOutputGuard } from '@runeditrun/rer/archive-output'

// Only `vite dev` loads the local-only entry and the checkout's dev key; a build keeps src/server.ts
// and never sees either (rer build checks its output).
const local = (name: string) => process.env[name] ? { [name]: process.env[name] } : {}
const serve = { main: './src/server.dev.ts', vars: { ...local('RER_DEV_ORIGIN'), ...local('RER_DEV_KEY'), ...local('RER_DEV_IDENTITY'), ...local('RER_DEMO'), ...local('RER_DEMO_EXPIRES') } }

// The installer writes staff content to this file. Only the Worker can import
// it. Keep the underlying file outside Vite's HTTP source-serving boundary.
const firstRunFile = normalizePath(fileURLToPath(new URL('./src/first-run.json',import.meta.url)))
const firstRunModule = 'virtual:nook-first-run'
const firstRunServerInput: Plugin = {
 name: 'nook-first-run-server-input',
 resolveId(id) {
  if(id===firstRunModule&&this.environment.config.consumer==='server')return '\0'+firstRunModule
 },
 async load(id) {
  if(id!=='\0'+firstRunModule||this.environment.config.consumer!=='server')return
  this.addWatchFile(firstRunFile)
  const manifest=JSON.parse(await readFile(firstRunFile,'utf8'))
  return 'export default '+JSON.stringify(manifest.content??null)
 },
}
const server = { fs: { strict: true, allow: ['src', 'public', 'node_modules', 'docs', 'rer-project.json'], deny: ['**/src/first-run.json', '**/.rer/**', '**/.seed/**', '**/.wrangler/**', '**/.git/**', '**/.dev.vars*', '**/.env*', '**/exports/**', '**/*.rer', '**/*.rer.*.partial'] } }

export default defineConfig(({command,isPreview}) => {
 if(command === 'build') assertBuildStateSafe(process.cwd())
 return { server, plugins: [firstRunServerInput,importBrowser(),campfireSqlite(),demoSockets(), cloudflare({ inspectorPort: false, persistState: {path: persistencePath(process.cwd(),process.env.RER_STATE_DIR)}, viteEnvironment: { name: 'ssr' }, ...(command === 'serve' && !isPreview ? { config: serve } : process.env.RER_DEV_ORIGIN ? { config: { vars: local('RER_DEV_ORIGIN') } } : {}) }), docsSite(), tanstackStart(), react(), archiveOutputGuard()] }
})
