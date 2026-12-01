import type {CSSProperties} from 'react'
import {workspaceAccentText,workspaceBrand,workspaceFocus} from './workspace-profile.mjs'

// Use the workspace palette for filled controls and a visible focus ring on light surfaces.
export const accentStyle: CSSProperties & Record<'--brand-accent'|'--brand-accent-text'|'--brand-focus', string> = {
  '--brand-accent': workspaceBrand.primaryColor,
  '--brand-accent-text': workspaceAccentText,
  '--brand-focus': workspaceFocus,
}
