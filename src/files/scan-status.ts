export type ScanStatus = 'legacy' | 'scanning' | 'clean' | 'quarantined' | 'failed'

export function scanAllowsRead(status: ScanStatus | undefined) {
 return status === undefined || status === 'legacy' || status === 'clean'
}

export function scanStatusLabel(status: ScanStatus | undefined) {
 switch (status) {
  case 'scanning': return 'Scanning · download and preview pending'
  case 'clean': return 'Clean'
  case 'quarantined': return 'Quarantined · malware signature detected'
  case 'failed': return 'Scan failed · download and preview blocked'
  default: return ''
 }
}
