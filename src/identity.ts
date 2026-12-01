import type { EditionIdentity } from './base/identity'
import {workspaceBrand as branding, workspaceTheme} from './brand/workspace-profile.mjs'
import { productIdentity } from './brand/product'

export const identity: EditionIdentity = { ...productIdentity, deployment: branding.name, theme: workspaceTheme ?? productIdentity.theme }
