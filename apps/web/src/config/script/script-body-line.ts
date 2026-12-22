import { dialogueSource } from '@/lib/dialogue-source';

export interface ScriptLineIR {
  kind: 'action' | 'dialogue' | 'subtitle' | 'sound' | 'technical' | 'marker' | 'unparsed';
  speaker?: string;
  tone?: string;
  text: string;
  /** 同一原文行可能含动作及字幕；各产物共同引用原行，绝不改写源版本。 */
  raw: string;
  sourceSpan: { start: number; end: number };
}

const DIALOGUE = /^([^△【\s(（][^:：()（）]{0,24}?)\s*(?:[（(]([^）)]*)[）)])?\s*[:：]\s*(.+)$/;
const TECHNICAL = /^(?:(?:蒙太奇|闪回)(?:开始|结束)|空镜|镜头特写|特写|快闪|画面黑屏|黑屏|画面转为.+视角|.+视角|回到现实|快闪结束)$/;

/** 只拆明确格式；未支持的方括号标记报告未解析，不猜成字幕/动作。 */
export function parseBodyLine(raw: string, start: number): ScriptLineIR[] {
  const result: ScriptLineIR[] = [];
  const push = (kind: ScriptLineIR['kind'], text: string, extra?: { speaker?: string; tone?: string }) => {
    result.push({ kind, text, ...extra, raw, sourceSpan: { start, end: start + raw.length } });
  };
  let text = raw.trim();
  if (!text) return result;
  if (/^(?:[（(]本集完[）)]|【(?:本集|第[0-9一二三四五六七八九十百零〇两]+集)(?:完|结束|终)】)[。.]?$/.test(text)) {
    push('marker', text);
    return result;
  }
  // Explicit compatibility boundary: do not silently treat English structure
  // as Chinese action and charge for a misleading one-scene interpretation.
  if (/^(?:INT\.?|EXT\.?|INT\.?\/EXT\.?)\s+/i.test(text) || /^EPISODE\s+\d+/i.test(text)) {
    push('unparsed', text);
    return result;
  }
  if (/^END OF EPISODE[.。]?$/i.test(text)) { push('marker', text); return result; }
  if (/^\d+-\d+\s+.+\s+(?:内景|外景|内|外)[。.]?$/.test(text)) { push('unparsed', text); return result; }
  // 字幕位置留在本行引用中；模型看到的动作不带字幕指令。
  const subtitles = [...text.matchAll(/【字幕[:：]([^】]+)】/g)];
  text = text.replace(/【字幕[:：][^】]+】/g, '').trim();
  let voice = '';
  while (text.startsWith('【')) {
    const tag = /^【([^】]+)】\s*/.exec(text);
    if (!tag) break;
    if (/^VO$/i.test(tag[1])) voice = 'VO';
    else if (TECHNICAL.test(tag[1])) push('technical', tag[1]);
    else {
      push('unparsed', text);
      return result;
    }
    text = text.slice(tag[0].length).trim();
  }
  if (text && !/^[。.]$/.test(text)) {
    const sound = /^(?:声音|音效|环境音|音乐)\s*[:：]\s*(.+)$/.exec(text);
    const dialogue = sound ? null : DIALOGUE.exec(text);
    if (sound) push('sound', sound[1]);
    else if (dialogue) {
      const tone = [voice, dialogue[2]?.trim()].filter(Boolean).join('，') || undefined;
      if (voice && dialogueSource('', dialogue[2]) === 'inner') push('unparsed', raw.trim());
      else push('dialogue', dialogue[3].trim(), { speaker: dialogue[1].trim(), tone });
    } else if (voice) push('sound', text);
    else if (TECHNICAL.test(text)) push('technical', text);
    else if (text.includes('【')) push('unparsed', text);
    else push('action', text);
  }
  subtitles.forEach(sub => push('subtitle', `【字幕：${sub[1]}】`));
  return result;
}
