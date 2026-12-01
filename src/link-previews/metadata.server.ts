import {parse, type DefaultTreeAdapterTypes} from 'parse5'
import {previewUrl, type LinkPreview} from '../family/team-chat/link-previews'
import {hostname, publicAddresses} from './dns.server'
import {pinnedPage} from './http.server'

type Parent = DefaultTreeAdapterTypes.ParentNode
type Element = DefaultTreeAdapterTypes.Element
const element = (parent: Parent, tag: string) =>
 parent.childNodes.find((node): node is Element => 'tagName' in node && node.tagName === tag)
const clean = (value: string, max: number) => value.replace(/\s+/g, ' ').trim().slice(0, max)

function metadata(html: string, url: URL): LinkPreview | null {
 const root = element(parse(html, {scriptingEnabled:false}), 'html')
 const head = root && element(root, 'head')
 if (!head) return null
 const values = new Map<string,string>()
 for (const node of head.childNodes) {
  if (!('tagName' in node) || node.tagName !== 'meta') continue
  const field = node.attrs.find(attr => attr.name === 'property' || attr.name === 'name')?.value.toLowerCase()
  const value = node.attrs.find(attr => attr.name === 'content')?.value
  if (field && value?.trim() && !values.has(field)) values.set(field, value)
 }
 const htmlTitle = element(head, 'title')?.childNodes.map(node => 'value' in node ? node.value : '').join('')
 const title = clean(values.get('og:title') ?? values.get('twitter:title') ?? htmlTitle ?? '', 240)
 if (!title) return null
 return {
  title,
  description: clean(values.get('og:description') ?? values.get('twitter:description') ?? values.get('description') ?? '', 480),
  siteName: clean(values.get('og:site_name') ?? hostname(url), 120),
 }
}

export async function loadMetadata(initial: URL): Promise<LinkPreview | null> {
 const signal = AbortSignal.timeout(5000)
 let url = initial
 try {
  for (let hop = 0; hop <= 3; hop++) {
   // Each redirect goes through URL checks and fresh DNS validation. The
   // transport never falls back to an unpinned hostname-based request.
   const addresses = await publicAddresses(url, signal)
   let page: Awaited<ReturnType<typeof pinnedPage>> = null
   for (const address of addresses.slice(0, 4)) {
    signal.throwIfAborted()
    try {
     page = await pinnedPage(url, address, signal)
     break
    } catch {
     // An unreachable address may have another checked IPv4 or IPv6 record.
    }
   }
   if (!page) return null
   if ('html' in page) return metadata(page.html, url)
   if (hop === 3) return null
   const next = previewUrl(new URL(page.location, url).href)
   if (!next) return null
   url = next
  }
 } catch {
  // Metadata is optional. Network, TLS and malformed response failures
  // must leave the original message usable.
 }
 return null
}
