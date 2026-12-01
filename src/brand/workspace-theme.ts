import {accentStyle} from './accent'
import {workspaceTheme} from './workspace-profile.mjs'

export function workspaceThemeResponse(request: Request) {
 if (!workspaceTheme || new URL(request.url).pathname !== workspaceTheme ||
     !['GET', 'HEAD'].includes(request.method)) return null
 const css = "@import url('/brand/pages.css');\n:root{" +
  `--rer-accent:${accentStyle['--brand-accent']};--rer-accent-text:${accentStyle['--brand-accent-text']};` +
  ' --rer-focus:var(--rer-accent);--rer-link:var(--rer-accent);}'
 return new Response(request.method === 'HEAD' ? null : css, {
  headers: {'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-cache'},
 })
}
