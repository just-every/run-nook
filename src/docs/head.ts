import type { DocsPageData } from './types'

/** Search and browser title for a published guide page. */
export function docsHead(page: DocsPageData | undefined, name: string) {
  if (!page) return {}
  return {
    meta: [
      { title: page.slug ? `${page.title} · ${name} docs` : `${name} docs` },
      { name: 'description', content: page.description },
    ],
  }
}
