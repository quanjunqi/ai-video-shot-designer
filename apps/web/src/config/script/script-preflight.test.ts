import { describe, expect, it } from 'vitest';
import { assertScriptReady } from './script-preflight';
import { isChapterHeading } from './chapter-heading';
import { buildPropRegistryPrompt } from '@/lib/prop-registry';

describe('收费前剧本检查', () => {
  it.each(['第1集 开门', '**第1集 开门**', '### **第1集 开门**', '__第1集 开门__'])('识别标题但保留原文：%s', heading => {
    expect(isChapterHeading(heading)).toBe(true);
    expect(assertScriptReady(`${heading}\n1-1 大厅 日 内\n人物：阿青\n△阿青推开门。`).scenes).toHaveLength(1);
  });
  it('蒙太奇配对通过，缺少结束标记拒绝', () => {
    const source = '第1集\n1-1 大厅 日 内\n人物：阿青\n蒙太奇开始\n△阿青扫地。\n蒙太奇结束';
    expect(() => assertScriptReady(source)).not.toThrow();
    expect(() => assertScriptReady(source.replace('蒙太奇结束', ''))).toThrow('缺少结束');
  });
  it('英文场头在生成提示之前明确拒绝', () => {
    expect(() => buildPropRegistryPrompt('EPISODE 1\nINT. HALL - DAY\nAlice opens the door.')).toThrow('未支持');
    expect(() => assertScriptReady('')).toThrow('缺失');
  });
  it('单字晚场头可解析，未知时段不能静默当正文', () => {
    const source = '第一集\n1-1 饭馆 晚 内\n人物：甲\n△甲坐下。\n1-2 门口 晚 外\n人物：甲\n△甲站住。';
    expect(assertScriptReady(source).scenes).toHaveLength(2);
    expect(() => assertScriptReady(source.replaceAll(' 晚 ', ' 不明时段 '))).toThrow('未解析');
  });
});
