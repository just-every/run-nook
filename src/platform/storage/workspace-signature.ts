import {visibleIdentity,productAccess} from '../../team/access'
import {conversationAccess} from './context'
// Personal choices change no conversation event frontier. Include their values
// so open sessions refresh Threads, badges and notification settings together.
// A flat JSON array keeps the expanded ACL predicates within SQLite's expression depth limit.
export const attentionSignature=`WITH viewer AS (SELECT ? AS user), quiet AS (SELECT ? AS user),
 translation AS (SELECT enabled,version FROM nook_translation_policy WHERE id=1)
 SELECT json_array(
 (SELECT json_group_array(json_array(enabled,version,updated)) FROM nook_digest_schedules WHERE user=(SELECT user FROM viewer)),
 (SELECT json_group_array(json_array(id,state,updated)) FROM nook_digest_deliveries WHERE user=(SELECT user FROM viewer)),
 (SELECT json_group_array(json_array(version,quiet_until,next_change)) FROM nook_quiet_schedules WHERE user=(SELECT user FROM viewer)),
 COALESCE((SELECT thread_badge||':'||push_initialized FROM nook_notify_preferences WHERE user=(SELECT user FROM viewer)),'all'),
 (SELECT json_group_array(json_array(email,push,zone,away)) FROM nook_broadcast_choices WHERE user=(SELECT user FROM viewer)),
 (SELECT json_group_array(conversation) FROM (SELECT conversation FROM nook_broadcast_ignores WHERE user=(SELECT user FROM viewer) ORDER BY conversation)),
 (SELECT json_group_array(json_array(id,state,version,updated)) FROM (SELECT id,state,version,updated FROM nook_reminders WHERE user=(SELECT user FROM viewer) OR recipient=(SELECT user FROM viewer) ORDER BY id)),
 (SELECT json_group_array(json_array(id,state,version,updated)) FROM (SELECT id,state,version,updated FROM nook_schedules WHERE user=(SELECT user FROM viewer) ORDER BY id)),
 (SELECT json_group_array(json_array(conversation,seq)) FROM (SELECT * FROM nook_reads WHERE user=(SELECT user FROM viewer) ORDER BY conversation)),
 (SELECT count(*)||':'||total(COALESCE(snooze_until,0))||':'||total(state='open') FROM nook_decision_reviews WHERE user=(SELECT user FROM viewer)),
 (SELECT count(*)||':'||total(COALESCE(snooze_until,0))||':'||total(state='open') FROM nook_attention WHERE user=(SELECT user FROM viewer)),
 COALESCE((SELECT dnd_until FROM nook_settings WHERE user=(SELECT user FROM quiet)),''),
 (SELECT json_group_array(json_array(conversation,level,threads,mobile_level,mobile_threads)) FROM (SELECT * FROM nook_conversation_notify WHERE user=(SELECT user FROM viewer) ORDER BY conversation)),
 (SELECT json_group_array(json_array(conversation,muted,followed)) FROM (SELECT * FROM nook_preferences WHERE user=(SELECT user FROM viewer) ORDER BY conversation)),
 (SELECT json_group_array(json_array(message,source)) FROM (SELECT * FROM nook_thread_follows WHERE user=(SELECT user FROM viewer) ORDER BY message)),
 (SELECT json_group_array(message) FROM (SELECT * FROM nook_thread_unfollows WHERE user=(SELECT user FROM viewer) ORDER BY message)),
 (SELECT json_group_array(json_array(saved,due,state,updated)) FROM (SELECT * FROM nook_saved_reminders WHERE user=(SELECT user FROM viewer) ORDER BY saved)),
 (SELECT json_group_array(json_array(outcome,version,snooze_until)) FROM (SELECT f.* FROM nook_outcomes o JOIN nook_request_followups f ON f.outcome=o.id AND f.version=o.version WHERE o.assignee=(SELECT user FROM viewer) AND ${conversationAccess('o.conversation','o.assignee')} ORDER BY f.outcome)),
 (SELECT json_group_array(json_array(message,seq)) FROM (SELECT * FROM nook_thread_reads WHERE user=(SELECT user FROM viewer) ORDER BY message)),
 (SELECT json_group_array(json_array(p.user,p.updated,CASE WHEN p.status_expires>CAST(unixepoch('subsec')*1000 AS INTEGER) THEN p.status_expires ELSE NULL END)) FROM nook_profiles p WHERE ${visibleIdentity('(SELECT user FROM viewer)','p.user')} AND ${productAccess('p.user')}),
 (SELECT json_group_array(json_array(id,version,visibility)) FROM nook_profile_fields),
 (SELECT json_group_array(json_array(conversation,section,position)) FROM nook_personal_conversations WHERE user=(SELECT user FROM viewer)),
 COALESCE((SELECT version FROM translation),0)
 ) AS v,
 COALESCE((SELECT enabled FROM translation),0) AS translation_enabled,
 COALESCE((SELECT version FROM translation),0) AS translation_version`
