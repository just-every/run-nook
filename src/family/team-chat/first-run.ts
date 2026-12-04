import type {FirstRunContent} from '@runeditrun/rer/modules/first-run'

const plainMarkdown = (value:string) => value.replace(/[\\`*_{}\[\]()<>#+.!|~-]/g,'\\$&')

export function welcomeMessage(name:string,content:FirstRunContent):string {
 const about=typeof content.about==='string'?plainMarkdown(content.about):''
 const offers=Array.isArray(content.offers)?content.offers.map(offer=>offer?.name)
  .filter((name):name is string=>typeof name==='string'&&Boolean(name.trim()))
  .map(name=>'- '+plainMarkdown(name.replace(/\s+/g,' '))).join('\n'):''
 return [
  'Welcome to '+plainMarkdown(name)+'!',
  about,
  offers&&'**What we offer**\n\n'+offers,
  'Use this channel to get oriented, ask questions and keep decisions and commitments with the conversation.',
  '_Added by Nook during workspace setup._',
 ].filter(Boolean).join('\n\n')
}
