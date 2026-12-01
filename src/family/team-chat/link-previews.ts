import unified from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'

type MarkdownNode = {
 type: string
 url?: string
 identifier?: string
 children?: MarkdownNode[]
}

const markdown = unified().use(remarkParse).use(remarkGfm)

export function previewUrl(value: string): URL | null {
 if (value.length > 2048 || !/^https?:\/\//i.test(value) || /[\\\s]/.test(value)) return null
 try {
  const url = new URL(value)
  if (url.username || url.password || url.port || !url.hostname) return null
  url.hash = ''
  return url
 } catch {
  return null
 }
}

export function firstPreviewUrl(body: string): URL | null {
 if (!/https?:\/\//i.test(body)) return null
 const links: MarkdownNode[] = []
 const definitions = new Map<string, string>()
 const visit = (node: MarkdownNode) => {
  if (node.type === 'definition' && node.identifier && node.url && !definitions.has(node.identifier)) {
   definitions.set(node.identifier, node.url)
  }
  if (node.type === 'link' || node.type === 'linkReference') links.push(node)
  node.children?.forEach(visit)
 }
 visit(markdown.parse(body) as MarkdownNode)
 for (const node of links) {
  const url = previewUrl(node.url ?? definitions.get(node.identifier ?? '') ?? '')
  if (url) return url
 }
 return null
}

export type LinkPreview = {title: string; description: string; siteName: string}
