import source from './workspace-profile.json' with {type:'json'}
import {accentInk,configureBranding} from '../base/modules/operator-auth/branding.mjs'
import installerBrand from '../branding.json' with {type:'json'}
import {migrateAccent} from './accent-colour.mjs'

const plainText = (value, limit) => typeof value === 'string' && value.length > 0 &&
 value.length <= limit && value.isWellFormed() && value.trim() === value && !/[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(value)

if (!source || typeof source !== 'object' || Array.isArray(source)) {
 throw new Error('Workspace profile must be a JSON object.')
}
const {brand, channelCategory} = source
if (brand !== undefined && (!brand || !plainText(brand.name, 48) ||
 typeof brand.primaryColor !== 'string' || !/^#[0-9a-f]{6}$/i.test(brand.primaryColor) || !plainText(brand.welcome, 180))) {
 throw new Error('Workspace profile brand needs a name, a #rrggbb primaryColor and welcome copy.')
}
if (brand) {
 try { configureBranding({productName: brand.name, accentColor: brand.primaryColor}) }
 catch { throw new Error('Workspace profile brand name must be valid on the sign-in page.') }
}
if (channelCategory !== undefined && (!channelCategory || !plainText(channelCategory.label, 48) ||
 !Array.isArray(channelCategory.options) || channelCategory.options.length < 1 ||
 channelCategory.options.length > 30 || !channelCategory.options.every(isChannelCategory) ||
 new Set(channelCategory.options.map(option => option.toLowerCase())).size !== channelCategory.options.length)) {
 throw new Error('Workspace profile channelCategory needs a label and 1–30 distinct options of up to 64 characters.')
}

export function isChannelCategory(value) {
 return plainText(value, 64)
}

export const workspaceBrand = brand
 ? {name: brand.name, primaryColor: brand.primaryColor.toLowerCase()}
 : {...installerBrand, primaryColor: migrateAccent(installerBrand.primaryColor)}
export const workspaceWelcome = brand?.welcome
export const workspaceCategory = channelCategory
export const workspaceTheme = brand ? '/brand/workspace.css' : undefined
export const workspaceAccentText = accentInk(workspaceBrand.primaryColor)
export const workspaceFocus = brand && workspaceAccentText === '#000000' ? '#2a1d21' : workspaceBrand.primaryColor
