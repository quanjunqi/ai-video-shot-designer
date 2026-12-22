/** Recognition view only: never rewrite the source used by sourceSpan. */
export function headingText(raw: string): string {
  return raw.trim().replace(/^#{1,3}[ \t\u3000]*/, '').replace(/^(\*\*|__)([\s\S]*)\1$/, '$2').trim();
}

export const EPISODE_HEADING_SOURCE = '(?:^|\\n)[ \\t\\u3000\\uFEFF]*#{0,3}[ \\t\\u3000\\uFEFF]*(?:\\*\\*|__)?第\\s*[一二三四五六七八九十百千零〇两\\d]+\\s*[集回话]';
export function isChapterHeading(raw: string): boolean {
  return /^第\s*[一二三四五六七八九十百千零〇两\d]+\s*[集回话]/.test(headingText(raw));
}

