export const huddleCapacity = 2
export const huddleTicketSeconds = 30

export function huddleHref(conversation: string) {
 return '/huddle?' + new URLSearchParams({conversation})
}
