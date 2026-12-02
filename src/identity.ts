import type { EditionIdentity } from './base/identity'
import branding from './branding.json'
import { pageThemeHref } from './brand/page-theme.mjs'
import { productIdentity } from './brand/product'

export const identity: EditionIdentity = { ...productIdentity, deployment: branding.name, theme: pageThemeHref }
