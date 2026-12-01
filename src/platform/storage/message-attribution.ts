// The original send owns authorship even when a later native edit advances the message version.
export const messageAuthor = (message: string, fallback: string) => `COALESCE(
 (SELECT e.agent_name||' for '||e.sponsor_name FROM nook_agent_activity e
  WHERE e.resource=${message} AND e.version=1 ORDER BY e.at DESC LIMIT 1),
 ${fallback})`
