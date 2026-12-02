import {importDigest} from '../family/team-chat/import-capture.mjs';
import {strictJson} from './json.mjs';

export const graphOrigin = 'https://graph.microsoft.com';
export const teamsId = (kind, ...parts) => 'teams-' + importDigest([kind, ...parts]).slice(0, 40);
export const graphGuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
export const graphId = value => typeof value === 'string' && value.length > 0 && value.length <= 512 && !/[\s/\\\x00-\x1f]/u.test(value);
export const teamsCheck = (condition, reason) => { if (!condition) throw Error('TEAMS_INVALID: ' + reason); };
export const graphList = (value, label) => {
  teamsCheck(Array.isArray(value) && value.every(row => row && typeof row === 'object' && !Array.isArray(row)), label);
  return value;
};
export function graphTime(value, precision = 6) {
  const match = typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.(\d{1,7}))?(?:Z|[+-]\d\d:\d\d)$/.exec(value);
  const ms = match ? Date.parse(value) : NaN;
  teamsCheck(Number.isFinite(ms) && ms >= 0, 'invalid Graph timestamp');
  return Math.floor(ms / 1000) + '.' + (match[1] ?? '').padEnd(precision, '0').slice(0, precision);
}

/** Keep the unmodified Graph response bodies and resolve continuation URLs
 * against the inventory. An absent page never means an empty source set. */
export function teamsPages(bytes) {
  teamsCheck(bytes.length > 0 && bytes.length <= 32 * 1024 * 1024, 'choose a Graph export up to 32 MiB');
  const document = strictJson(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
  teamsCheck(graphGuid(document?.tenantId), 'source tenant id required');
  const pages = new Map();
  for (const {url, response} of graphList(document.pages, 'Graph response inventory required')) {
    teamsCheck(typeof url === 'string' && !pages.has(url), 'duplicate or missing response URL');
    const parsed = new URL(url);
    teamsCheck(parsed.origin === graphOrigin && !parsed.username && !parsed.password && !parsed.hash && parsed.pathname.startsWith('/v1.0/'), 'Microsoft Graph v1.0 response URL required');
    const detail = /^\/v1\.0\/teams\/[^/]+$/.test(parsed.pathname);
    if (detail) teamsCheck(graphGuid(response?.id) && response['@odata.nextLink'] === undefined, 'Graph Get team response required');
    else graphList(response?.value, 'Graph collection response requires value[]');
    pages.set(url, {response, detail, path: decodeURIComponent(parsed.pathname), continuation: false, used: false});
  }
  for (const [url, page] of pages) {
    const next = page.response['@odata.nextLink'];
    if (next === undefined) continue;
    teamsCheck(typeof next === 'string' && next !== url && pages.has(next) && pages.get(next).path === page.path && !pages.get(next).continuation, 'missing or conflicting Graph continuation page');
    pages.get(next).continuation = true;
  }
  const roots = new Map();
  for (const [url, page] of pages) if (!page.continuation) {
    teamsCheck(!roots.has(page.path), 'multiple first pages for one collection');
    roots.set(page.path, url);
  }
  const read = (path, required = true) => {
    let url = roots.get('/v1.0' + path);
    if (!url && !required) return null;
    teamsCheck(url, 'missing Graph collection: ' + path);
    const rows = [];
    while (url) {
      const page = pages.get(url);
      teamsCheck(!page.used, 'reused Graph response page');
      page.used = true;
      if (page.detail) rows.push(page.response);
      else rows.push(...page.response.value);
      url = page.response['@odata.nextLink'];
    }
    return rows;
  };
  return {tenantId: document.tenantId.toLowerCase(), read, paths: [...roots.keys()].map(path => path.slice(5)),
    assertConsumed: () => teamsCheck([...pages.values()].every(page => page.used), 'unrecognized or unreachable Graph collection')};
}
