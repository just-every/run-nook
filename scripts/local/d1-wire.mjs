import {createRequire} from 'node:module';
import {resolve} from 'node:path';

// Node-side access to a real local D1 binding with one asynchronous request per
// statement, batch or exec. Every query runs on the binding inside workerd. The
// platform proxy instead spends several blocking round trips per statement
// (prepare, bind, execute): measured at 4-8 ms per statement from Node, against
// 1.4-3 ms through this one request and under 1.1 ms inside the Worker itself.

// Shared by both sides: the Worker script below embeds these sources.
function encode(value) {
  if (value === undefined) return {'\u0000': 'u'};
  if (typeof value === 'number') return Number.isFinite(value) && !Object.is(value, -0) ? value : {'\u0000': 'n', v: String(value)};
  if (typeof value === 'bigint') return {'\u0000': 'b', v: String(value)};
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    const view = value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    let text = ''; for (let i = 0; i < view.length; i += 0x8000) text += String.fromCharCode(...view.subarray(i, i + 0x8000));
    // D1 stores every byte view (Node Buffers included) as the same BLOB.
    return {'\u0000': 'y', k: value instanceof ArrayBuffer ? 'ArrayBuffer' : 'Uint8Array', v: btoa(text)};
  }
  if (value instanceof Date) return {'\u0000': 'd', v: value.getTime()};
  if (Array.isArray(value)) return value.map(encode);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encode(item)]));
}
function decode(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(decode);
  switch (value['\u0000']) {
    case 'u': return undefined;
    case 'n': return Number(value.v);
    case 'b': return BigInt(value.v);
    case 'd': return new Date(value.v);
    case 'y': {
      const bytes = Uint8Array.from(atob(value.v), c => c.charCodeAt(0));
      return value.k === 'ArrayBuffer' ? bytes.buffer : bytes;
    }
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decode(item)]));
}
const failure = error => ({name: error?.name ?? 'Error', message: String(error?.message ?? error), ...(error?.cause ? {cause: failure(error.cause)} : {})});

const script = binding => `${encode}\n${decode}\nconst failure=${failure};
export default {async fetch(request, env) {
  const {op, statements, column, options} = decode(await request.json()), db = env[${JSON.stringify(binding)}];
  const prepare = ({sql, params}) => params.length ? db.prepare(sql).bind(...params) : db.prepare(sql);
  try {
    const result = op === 'batch' ? await db.batch(statements.map(prepare))
      : op === 'exec' ? await db.exec(statements[0].sql)
      : op === 'first' ? await prepare(statements[0]).first(column)
      : op === 'raw' ? await prepare(statements[0]).raw(options)
      : await prepare(statements[0])[op]();
    return Response.json({result: encode(result)});
  } catch (error) { return Response.json({error: failure(error)}) }
}}`;

const rebuild = ({name, message, cause}) => Object.assign(new Error(message, cause ? {cause: rebuild(cause)} : undefined), {name});

class Statement {
  #send;
  constructor(send, sql, params = []) { this.#send = send; this.sql = sql; this.params = params; }
  bind(...params) { return new Statement(this.#send, this.sql, params); }
  first(column) { return this.#send({op: 'first', statements: [this], column}); }
  all() { return this.#send({op: 'all', statements: [this]}); }
  run() { return this.#send({op: 'run', statements: [this]}); }
  raw(options) { return this.#send({op: 'raw', statements: [this], options}); }
}

/** A D1Database over a Worker fetcher that serves `d1Server`'s script. */
export function d1Client(fetcher) {
  const send = async ({statements, ...call}) => {
    const body = JSON.stringify(encode({...call, statements: statements.map(({sql, params}) => ({sql, params}))}));
    const response = await fetcher.fetch('http://d1-wire/', {method: 'POST', headers: {'content-type': 'application/json'}, body});
    const {result, error} = await response.json();
    if (error) throw rebuild(error);
    return decode(result);
  };
  return {
    prepare: sql => new Statement(send, sql),
    batch: statements => send({op: 'batch', statements}),
    exec: sql => send({op: 'exec', statements: [{sql, params: []}]}),
  };
}

/** A Worker that serves one D1 binding to `d1Client`; it shares the database by its ID. */
export function d1Server({name = 'nook-d1-wire', binding = 'DB', d1Databases, compatibilityDate}) {
  return {name, modules: true, script: script(binding), compatibilityDate, d1Databases};
}

// Miniflare options shared by every Worker of an instance, as opposed to one Worker's own options.
const sharedOptions = new Set(['host', 'port', 'https', 'httpsKey', 'httpsCert', 'inspectorPort', 'inspectorHost', 'verbose', 'log', 'upstream', 'cf', 'logRequests', 'resourcePersistencePath', 'isolatedResourcePersistencePath', 'resourceTmpPath', 'handleStructuredLogs', 'unsafeHandleRuntimeRestart', 'handleUncaughtError']);
/** Add a `d1Server` Worker beside a single-Worker (v4-style) Miniflare options object.
 * The application stays the first Worker, so dispatchFetch and routes still reach it. */
export function withD1Server(options, server) {
  const shared = {}, worker = {};
  for (const [key, value] of Object.entries(options)) (sharedOptions.has(key) ? shared : worker)[key] = value;
  return {...shared, workers: [worker, server]};
}

/** The configured project's local D1 and R2 bindings over its persisted state, like
 * Wrangler's getPlatformProxy, with D1 served through `d1Client`. */
export async function localBindings({configPath, persist}) {
  const require = createRequire(import.meta.url), wrangler = require('wrangler');
  const {Miniflare, convertV4MiniflareOptions} = createRequire(require.resolve('wrangler'))('miniflare');
  const {workerOptions} = wrangler.unstable_getMiniflareWorkerOptions(resolve(configPath), undefined, {overrides: {enableContainers: false}});
  const worker = d1Server({d1Databases: workerOptions.d1Databases, compatibilityDate: workerOptions.compatibilityDate});
  const mf = new Miniflare(convertV4MiniflareOptions({
    workers: [{...worker, r2Buckets: workerOptions.r2Buckets}],
    rootPath: workerOptions.rootPath, resourcePersistencePath: persist,
  }));
  try {
    const env = {DB: d1Client(await mf.getWorker(worker.name))};
    for (const name of Object.keys(workerOptions.r2Buckets ?? {})) env[name] = await mf.getR2Bucket(name, worker.name);
    return {env, dispose: () => mf.dispose()};
  } catch (error) { await mf.dispose(); throw error }
}
