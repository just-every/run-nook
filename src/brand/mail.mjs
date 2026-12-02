// Base's native mail templates validate a short product name at construction.
// Business display names can be longer and arrive at send time. A text slot
// keeps Base in charge of the link, its expiry and all surrounding copy.
import {escapeHtml} from '../base/modules/operator-auth/http.mjs'
import {parseAddress} from '../base/modules/mail/src/core/validation.mjs'

export const mailNameSlot = '{{workspace name}}'

export function workspaceSender(from, name) {
  const {email} = parseAddress(from)
  // These characters cannot appear in the mail module's display-name syntax.
  // Use a MIME encoded word for the phrase, preserving the approved mailbox.
  let phrase = name
  if (/[<>"\\\u2028\u2029]/u.test(name)) {
    const words = []
    const encoder = new TextEncoder()
    let bytes = []
    for (const character of name) {
      const next = encoder.encode(character)
      if (bytes.length + next.length > 42) {
        words.push(bytes)
        bytes = []
      }
      bytes.push(...next)
    }
    words.push(bytes)
    phrase = words.map(word => '=?UTF-8?B?' + btoa(String.fromCharCode(...word)) + '?=').join(' ')
  }
  return phrase + ' <' + email + '>'
}

export function renderAuthMail(message, name) {
  return {...message, from: workspaceSender(message.from, name),
    subject: message.subject.replaceAll(mailNameSlot, () => name),
    text: message.text.replaceAll(mailNameSlot, () => name),
    html: message.html.replaceAll(mailNameSlot, () => escapeHtml(name))}
}
