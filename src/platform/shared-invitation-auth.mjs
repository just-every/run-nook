import { AuthStore } from '../base/modules/operator-auth/accounts/store.mjs';
import { displayName } from '../base/modules/operator-auth/accounts/admin.mjs';
import { bindPolicyActor } from '../base/modules/operator-auth/scheduled/fence.mjs';
import { configure } from '../base/modules/operator-auth/config.mjs';
import { AuthError } from '../base/modules/operator-auth/index.mjs';
import { hashToken, opaqueToken } from '../base/modules/operator-auth/crypto.mjs';
import { emailDomain, normalizeEmail } from '../base/modules/operator-auth/policy.mjs';
import { linkMessage } from '../base/modules/operator-auth/identity/email-link/message.mjs';
import { authConfig, mailSender } from './operator-auth-runtime.mjs';
import branding from '../branding.json';

export const invitationLinkId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const invitationLinkCode = (env, id) => hashToken(env.SESSION_SECRET, 'nook-invitation-link', id);
export const invitationLinksAvailable = env => env.RER_DEMO !== '1' && !['none', 'development'].includes(env.MAIL_PROVIDER);
export const sharedInvitationRefused = error => String(error).includes('nook_invitation_link_unavailable');

export async function issueSharedInvitation(env, request, link, input) {
 const config = configure(authConfig(env, branding));
 const email = normalizeEmail(input.email), domain = emailDomain(email), name = displayName(input.name);
 const store = new AuthStore(env.DB), now = Date.now();
 const ip = config.local ? 'local' : request.headers.get('CF-Connecting-IP');
 if (!ip || ip.length > 128) throw new AuthError('client_ip_unavailable', 503);
 const keys = await Promise.all([`join:ip:${ip}`, `join:email:${email}`].map(key => hashToken(config.SESSION_SECRET, 'rate', key)));
 const [ipCount, emailCount] = await store.limits(keys, now, config.limitWindowSeconds * 1000);
 if (ipCount > config.ipLimit || emailCount > config.emailLimit) throw new AuthError('rate_limited', 429);
 if (await store.domainRule(domain)) throw new AuthError('provider_required', 403);

 const existing = await store.byEmail(email);
 const pending = existing?.status === 'invited' && existing.role === 'member'
  ? await store.first(`SELECT p.token_id, EXISTS(SELECT 1 FROM oa_tokens t
     JOIN nook_live_invitation_links l ON l.id=p.link_id
     WHERE t.id=p.token_id AND t.operator_id=p.operator_id AND t.operator_version=?
     AND t.revoked_at IS NULL AND t.consumed_at IS NULL AND t.expires_at>?) AS live
    FROM nook_invitation_link_pending p WHERE p.operator_id=?`, [existing.version, now, existing.id]) : null;
 // The public response is the same for an already registered mailbox or one
 // with a separate team invitation. A share never overwrites those accounts.
 if (existing && !pending) return;
 // Preserve a delivered confirmation until it expires or its share closes.
 if (pending?.live) return;
 const operatorId = existing?.id ?? crypto.randomUUID();
 const owner = { operator: { id: link.creator, version: link.creator_version } };
 bindPolicyActor(owner, () => ({
  sql: `EXISTS(SELECT 1 FROM nook_live_invitation_links WHERE id=? AND creator=? AND creator_version=?)
   AND NOT EXISTS(SELECT 1 FROM oa_domain_rules WHERE domain=?)
   AND NOT EXISTS(SELECT 1 FROM nook_invite_plans WHERE email=? AND state<>'cancelled')
   AND COALESCE((SELECT token_id FROM nook_invitation_link_pending WHERE operator_id=?),'')=?`,
  args: [link.id, link.creator, link.creator_version, domain, email, operatorId, pending?.token_id ?? ''],
 }));
 // Reuse Base's guarded operator/token writes and native confirmation format.
 // The caller's link authority replaces an administrative session only here.
 const proof = opaqueToken();
 const token = { id: crypto.randomUUID(), hash: await hashToken(config.SESSION_SECRET, 'link', proof),
  kind: 'invite', returnTo: '/app', expiresAt: now + config.linkSeconds * 1000 };
 const sender = mailSender(env);
 const results = await store.batch([
  ...store.invitationStatements({ operatorId, expectedVersion: existing?.version ?? 1, email, displayName: name, role: 'member', token, now }, owner),
  [`INSERT INTO nook_invitation_link_pending(operator_id,link_id,token_id)
    SELECT operator_id,?,id FROM oa_tokens WHERE id=?
    ON CONFLICT(operator_id) DO UPDATE SET link_id=excluded.link_id,token_id=excluded.token_id`, [link.id, token.id]],
 ]);
 if (!results[1].results.length) return;
 const url = new URL('/auth/confirm', config.origin);
 url.searchParams.set('token', proof);
 let accepted = false;
 try {
  const delivery = await sender.send({ deliveryId: token.id, from: config.MAIL_FROM, to: [email],
   ...linkMessage({ ...config, invitationSeconds: config.linkSeconds }, token, url.href),
   headers: { 'Auto-Submitted': 'auto-generated' } });
  accepted = delivery?.status === 'accepted';
 } catch { /* Provider errors carry no public details. */ }
 if (!accepted) {
  await store.run('UPDATE oa_tokens SET revoked_at=? WHERE id=? AND consumed_at IS NULL', [Date.now(), token.id]);
  throw new AuthError('mail_unavailable', 503);
 }
}

export async function sharedInvitationConfirmationAvailable(env, token) {
 const digest = await hashToken(env.SESSION_SECRET, 'link', token);
 return !await env.DB.prepare(`SELECT 1 FROM oa_tokens t
  JOIN nook_invitation_link_pending p ON p.operator_id=t.operator_id
  JOIN oa_operators o ON o.id=p.operator_id
  LEFT JOIN nook_live_invitation_links l ON l.id=p.link_id
  WHERE t.token_hash=? AND (?=0 OR p.token_id<>t.id OR l.id IS NULL
   OR EXISTS(SELECT 1 FROM oa_domain_rules d WHERE d.domain=substr(o.email,instr(o.email,'@')+1)))`)
  .bind(digest, Number(invitationLinksAvailable(env))).first();
}
