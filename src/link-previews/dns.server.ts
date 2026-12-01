import {isIP} from 'node:net'

export function hostname(url: URL) {
 return url.hostname.replace(/^\[|\]$|\.$/g, '')
}

export function publicIP(address: string): boolean {
 const family = isIP(address)
 if (family === 4) {
  const [a,b,c] = address.split('.').map(Number)
  return !(a === 0 || a === 10 || a === 127 || a >= 224
   || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
   || (a === 172 && b >= 16 && b < 32)
   || (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99)))
   || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100)))
   || (a === 203 && b === 0 && c === 113))
 }
 if (family !== 6 || address.includes('%')) return false
 // Limit IPv6 to allocated global unicast, excluding transition, documentation
 // and special-purpose ranges. This also excludes IPv4-mapped IPv6.
 const [a,b = 0] = new URL('http://[' + address + ']/').hostname.slice(1,-1).split(':').map(word => parseInt(word || '0', 16))
 return a >= 0x2000 && a < 0x4000 && a !== 0x2002
  && !(a === 0x2001 && (b < 0x0200 || b === 0x0db8))
  && !(a === 0x3fff && b < 0x1000)
}

type DnsAnswer = {Status: number; Answer?: {type: number; data: string}[]}

export async function publicAddresses(url: URL, signal: AbortSignal): Promise<string[]> {
 const host = hostname(url)
 if (isIP(host)) return publicIP(host) ? [host] : []
 if (!host.includes('.') || /(?:^|\.)(?:localhost|local|internal|onion|home\.arpa)$/.test(host)) return []
 if (!host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return []

 const answers = await Promise.all([1,28].map(async type => {
  const dns = new URL('https://cloudflare-dns.com/dns-query')
  dns.search = new URLSearchParams({name: host, type: String(type)}).toString()
  const response = await fetch(dns, {
   headers: {Accept: 'application/dns-json'}, cache: 'no-store', redirect: 'manual', signal,
  })
  if (!response.ok) return null
  const result = await response.json<DnsAnswer>()
  if (result.Status === 3) return []
  if (result.Status !== 0) return null
  return (result.Answer ?? []).filter(answer => answer.type === type).map(answer => answer.data)
 }))
 if (answers.some(answer => answer === null)) return []
 const addresses = answers.flatMap(answer => answer ?? [])
 return addresses.every(publicIP) ? [...new Set(addresses)] : []
}
