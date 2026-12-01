export const sourceNames = { slack: 'Slack', campfire: 'Campfire', mattermost: 'Mattermost', gchat: 'Google Chat', notion: 'Notion' } as const;
export type ImportSource = keyof typeof sourceNames;

export function isImportSource(source: unknown): source is ImportSource {
    return typeof source === 'string' && Object.hasOwn(sourceNames, source);
}
