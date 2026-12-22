// EXPORTS: SCENE_HEADING_SOURCE, parseSceneHeading
const TIME = '(?:清晨|早晨|上午|中午|午后|下午|傍晚|黄昏|深夜|凌晨|黎明|白天|夜晚|日|夜|晨|晚)';
const SPACE = '(?:内外|内景|外景|内|外)';
const GAP = '[ \\t\\u3000]';
const LEGACY = '(?:场次|场景)[ \\t]*[:：]?[ \\t]*[\\d一二三四五六七八九十]+(?:[- \\t][\\d一二三四五六七八九十]+)?';
const NUMBERED = `\\d+-\\d+${GAP}*(?:[^\\n]+?${GAP}*(?:${TIME}${GAP}*${SPACE}|${SPACE}${GAP}*${TIME})|${SPACE}${GAP}+[^\\n]+?${GAP}+${TIME})[。.]?`;
const HEADING = `(?:${LEGACY}[^\\n]*|${NUMBERED})`;

/** 拆集、事实解析和新建预览共用同一场头范围；普通正文编号不会单独构成场次。 */
export const SCENE_HEADING_SOURCE = `(?:^|\\n)${GAP}*#{0,3}${GAP}*(?:\\*\\*${HEADING}\\*\\*|__${HEADING}__|${HEADING})${GAP}*(?=\\r?\\n|$)`;

export function parseSceneHeading(line: string): { id: string; location?: string; time?: string } | undefined {
  const title = line.trim().replace(/^#{0,3}\s*/, '').replace(/^(\*\*|__)(.*)\1$/, '$2').trim().replace(/[。.]$/, '');
  const legacy = /^(?:场次|场景)\s*[:：]?\s*([\d一二三四五六七八九十]+(?:[-\s][\d一二三四五六七八九十]+)?)(.*)$/.exec(title);
  if (legacy) {
    const rest = legacy[2].replace(/^\s*[:：]\s*/, '').replace(/[。.]$/, '').trim();
    const parts = rest.split(/[,，]/).map((part) => part.trim());
    return { id: legacy[1], location: parts[0] || undefined, time: parts.slice(1).join('/') || undefined };
  }
  const prefix = new RegExp(`^(\\d+-\\d+)${GAP}+(${SPACE})${GAP}+(.+?)${GAP}+(${TIME})$`).exec(title);
  if (prefix) return { id: prefix[1], location: prefix[3].trim(), time: `${prefix[4]}/${prefix[2]}` };
  const forward = new RegExp(`^(\\d+-\\d+)${GAP}*(.+?)${GAP}*(${TIME})${GAP}*(${SPACE})$`).exec(title);
  if (forward) return { id: forward[1], location: forward[2].trim(), time: `${forward[3]}/${forward[4]}` };
  const reverse = new RegExp(`^(\\d+-\\d+)${GAP}*(.+?)${GAP}*(${SPACE})${GAP}*(${TIME})$`).exec(title);
  if (reverse) return { id: reverse[1], location: reverse[2].trim(), time: `${reverse[4]}/${reverse[3]}` };
  return undefined;
}
