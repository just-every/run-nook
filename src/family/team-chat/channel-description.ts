import {fail} from './domain'

export const CHANNEL_DESCRIPTION_LIMIT = 2000

export function channelDescription(value: unknown): string {
  if (typeof value !== 'string' || value.length > CHANNEL_DESCRIPTION_LIMIT) {
    return fail(400, 'Description must be at most 2000 characters')
  }
  return value.trim()
}
