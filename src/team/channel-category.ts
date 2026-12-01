import {workspaceCategory} from '../brand/workspace-profile.mjs'
import {fail} from '../family/team-chat/domain'

export function channelCategoryInput(value: unknown, kind: string): string | null {
 if (value === undefined) return null
 if (kind === 'dm' || !workspaceCategory) return fail(400, 'Channel categories are unavailable here')
 if (value === null) return null
 if (typeof value !== 'string' || !workspaceCategory.options.includes(value)) {
  return fail(400, 'Choose a configured channel category')
 }
 return value
}

export const channelCategoryColumn = (conversation: string) =>
 `(SELECT category FROM nook_channel_categories WHERE conversation=${conversation})`
