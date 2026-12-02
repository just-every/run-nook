export function slackZone(value: unknown): string | null {
    if (typeof value !== 'string' || value.length > 100 || !/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(value)) return null;
    try { new Intl.DateTimeFormat('en', {timeZone: value}); return value; }
    catch { return null; }
}
