import { parseScript } from './script-parser';

/** Shared by paid model entry points; no upstream call precedes this check. */
export function assertScriptReady(source: string) {
  const ir = parseScript(source);
  if (ir.unparsed.length) throw new Error(`剧本存在未支持或未解析格式，请先核对原文：${ir.unparsed.slice(0, 3).join('；')}`);
  if (!source.trim() || !ir.scenes.some(scene => scene.lines.some(line => line.kind !== 'marker'))) throw new Error('剧本缺失或没有可制作的内容，请先核对原文');
  const stack: string[] = [];
  for (const line of ir.scenes.flatMap(scene => scene.lines)) {
    if (line.kind !== 'technical') continue;
    const marker = /^(蒙太奇|闪回)(开始|结束)$/.exec(line.text);
    if (!marker) continue;
    if (marker[2] === '开始') stack.push(marker[1]);
    else if (stack.pop() !== marker[1]) throw new Error(`技术标记未配对：${line.raw}`);
  }
  if (stack.length) throw new Error(`技术标记缺少结束：${stack.join('、')}`);
  return ir;
}
