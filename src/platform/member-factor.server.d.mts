import type {Session} from '../base/modules/operator-auth/index.mjs'

export const factorPath:string
export const factorRequired:string
export const factorFence:string
export interface PendingFactor {version:number;sealedKey:string|null;lastStep:number|null}
export function pendingFactor(db:D1Database,session:Session):Promise<PendingFactor|null>
export function completeFactor(db:D1Database,config:unknown,session:Session,pending:PendingFactor,code:string):Promise<string>
