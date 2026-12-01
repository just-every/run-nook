import { ZIP_LIMITS, readSlackZip, sha256 } from './zip.mjs';
import { SLACK_FILE_LIMIT } from './policy.mjs';

const nestedPart = /^ExportBlock-[\da-f-]+-Part-\d+\.zip$/i;
const mediaTypes = new Map([
    ['txt', 'text/plain'], ['csv', 'text/csv'], ['pdf', 'application/pdf'],
    ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'],
    ['gif', 'image/gif'], ['webp', 'image/webp'], ['mp3', 'audio/mpeg'],
    ['mp4', 'video/mp4'], ['zip', 'application/zip'],
]);
export const notionReject = reason => { throw Error('NOTION_INVALID: ' + reason); };

export function readNotionZip(bytes) {
    let outer;
    try { outer = readSlackZip(bytes); }
    catch (error) { notionReject('choose a valid Notion Markdown & CSV ZIP. ' + error.message); }
    const parts = [...outer.files].filter(([path]) => nestedPart.test(path));
    if (!parts.length) return outer;
    const files = new Map([...outer.files].filter(([path]) => !nestedPart.test(path)));
    const names = new Set([...files.keys()].map(path => path.toLowerCase()));
    let entries = outer.entryCount - parts.length;
    let total = [...files.values()].reduce((size, file) => size + file.length, 0);
    for (const [name, part] of parts) {
        let contents;
        try { contents = readSlackZip(part, { ...ZIP_LIMITS, total: ZIP_LIMITS.total - total, entries: ZIP_LIMITS.entries - entries }); }
        catch (error) { notionReject(`${name}: ${error.message}`); }
        entries += contents.entryCount;
        for (const [path, file] of contents.files) {
            const alias = path.toLowerCase();
            if (names.has(alias)) notionReject('duplicate path between workspace export parts');
            files.set(path, file);
            names.add(alias);
            total += file.length;
        }
    }
    return { files, archiveDigest: outer.archiveDigest };
}

function relativePath(path, link) {
    if (/^(?:[a-z][a-z\d+.-]*:|\/|#)/i.test(link)) return null;
    let decoded;
    try { decoded = decodeURIComponent(link.split(/[?#]/, 1)[0]); } catch { return null; }
    const parts = path.split('/').slice(0, -1);
    for (const segment of decoded.split('/')) {
        if (!segment || segment === '.') continue;
        if (segment === '..') {
            if (!parts.length) return null;
            parts.pop();
        } else parts.push(segment);
    }
    return parts.join('/');
}

// Notion percent-encodes Markdown paths. Retain the archive path identity and
// admit supplied bytes only. Links to remote assets are inert message text.
export function referencedAssets(text, path) {
    const links = text.matchAll(/\]\((?:<([^>\n]+)>|([^\s)]+))(?:\s+"[^"\n]*")?\)/g);
    const paths = new Set();
    for (const match of links) {
        const target = relativePath(path, match[1] ?? match[2]);
        if (target) paths.add(target);
        if (paths.size > ZIP_LIMITS.entries) notionReject('too many relative links in ' + path);
    }
    return paths;
}

export function notionAttachment(path, bytes) {
    const name = path.split('/').at(-1);
    if (!bytes.length || bytes.length > SLACK_FILE_LIMIT) return null;
    if (name.length > 120 || name !== name.trim() || /[<>:"|?*]/.test(name)) return null;
    const sha = sha256(bytes);
    const mime = mediaTypes.get(name.split('.').at(-1).toLowerCase()) ?? 'application/octet-stream';
    return { sourceId: sha256(path + ':' + sha), name, mime, size: bytes.length, sha256: sha, bytes };
}
