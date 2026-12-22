import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { submissionBodyStart } from './submission-body';
import { parseScript } from './script-parser';
import { planningSources } from '@/lib/shot-planning';
import { buildSplitCandidates } from '@/mocks/episodes';

const body = readFileSync('../../docs/design/script-standard-v1/03-未接来电-规范正文.txt', 'utf8');
const packet = readFileSync('../../docs/design/script-standard-v1/04-未接来电-完整投稿样例.txt', 'utf8');

describe('文章参考模板的投稿资料与正文边界', () => {
  it('完整投稿资料保留在原文，拍摄事实与纯正文一致，所有引用仍指向原始文件', () => {
    const ir = parseScript(packet), pure = parseScript(body);
    expect(packet.slice(submissionBodyStart(packet))).toBe(body);
    expect(ir.sourceText).toBe(packet);
    expect(ir.scenes.map(s => [s.id, s.location, s.time, s.cast])).toEqual(pure.scenes.map(s => [s.id, s.location, s.time, s.cast]));
    expect(ir.scenes).toHaveLength(2);
    expect(ir.dlg).toEqual(pure.dlg);
    expect(ir.dlg).toHaveLength(4);
    expect(ir.unparsed).toEqual([]);
    expect(ir.evs.join('')).not.toMatch(/剧本名称|简介|主要人设|人物目标/);
    for (const line of ir.scenes.flatMap(s => s.lines)) expect(packet.slice(line.sourceSpan.start, line.sourceSpan.end)).toBe(line.raw);
    expect(planningSources(packet).map(s => [s.id, s.kind, s.text, s.speaker])).toEqual(planningSources(body).map(s => [s.id, s.kind, s.text, s.speaker]));
  });
  it('出场表含母亲的声音身份，画面不塞母亲，字幕/铃声/集尾独立', () => {
    const ir = parseScript(body);
    expect(ir.scenes.every(s => s.cast.includes('母亲') && !s.characters.includes('母亲'))).toBe(true);
    expect(ir.subtitles).toEqual(['字幕：林乔', '字幕：周岚', '字幕：小周']);
    expect(ir.scenes.flatMap(s => s.lines).filter(l => l.kind === 'sound').map(l => l.text)).toEqual(['手机铃声响起。']);
    expect(ir.scenes.at(-1)?.lines.at(-1)?.kind).toBe('marker');
    expect(ir.dlg.join('')).not.toMatch(/本集完|手机铃声|字幕/);
  });
  it.each(['\n', '\r\n'])('大纲里的章节和场头不能参与拆集，原始范围无缺失：%j', newline => {
    const prefix = '1、剧本名称：测试\n11、大纲\n第九集\n9-1 示例房间 夜 内\n本段只为说明大纲。\n12、主要人设\n主角：试作角色\n13、剧本正文\n';
    const text = (prefix + body + '\n第二集\n2-1 档案室 日 内\n出场人物：林乔\n△林乔站在桌旁。\n（本集完）').replace(/\r?\n/g, newline);
    const episodes = buildSplitCandidates(text, 1);
    expect(episodes.map(e => e.title)).toEqual(['第一集', '第二集']);
    expect(episodes.map(e => text.slice(e.span.start, e.span.end)).join('')).toBe(text);
    const ir = parseScript(text);
    expect(ir.scenes.map(s => s.id)).toEqual(['1-1', '1-2', '2-1']);
    for (const line of ir.scenes.flatMap(s => s.lines)) expect(text.slice(line.sourceSpan.start, line.sourceSpan.end)).toBe(line.raw);
  });
  it('未明确标识的前言与正文对白不因提到投稿字段而吞掉', () => {
    const text = '《测试》\n△林乔把写着主要人设的纸放下。\n13、剧本正文\n第一集\n1-1 房间 夜 内\n林乔：剧本名称是什么？';
    expect(submissionBodyStart(text)).toBe(0);
    expect(parseScript(text).evs.join('')).toContain('写着主要人设');
    expect(submissionBodyStart('1、剧本名称：测试\n12、主要人设\n△13、剧本正文\n' + body)).toBe(0);
  });
  it('元数据包按场次拆集及段落回退也不使用前言里的假边界', () => {
    const prefix = '1、剧本名称：测试\n第一百集\n100-1 假场景 日 外\n12、主要人设\n演员说明\n13、剧本正文\n';
    const text = prefix + body.replace(/^第一集\r?\n/, '');
    const split = buildSplitCandidates(text, 1, { maxScenesPerEpisode: 1 });
    expect(split).toHaveLength(2);
    expect(text.slice(split[1].span.start)).toMatch(/^1-2 档案室外走廊/);
    expect(split.map(e => text.slice(e.span.start, e.span.end)).join('')).toBe(text);
    const plain = prefix + '△林乔站起。\n\n△林乔走开。';
    expect(buildSplitCandidates(plain, 1, { targetEpisodes: 2 })).toHaveLength(2);
  });
  it('长篇模板的中文百位集标题与分集结果一致，不进入动作', () => {
    const text = '第一百零一集\n101-1 房间 夜 内\n△林乔站起。\n（本集完）\n第一百零二集\n102-1 走廊 夜 内\n△林乔走开。\n（本集完）';
    expect(buildSplitCandidates(text, 1).map(e => e.title)).toEqual(['第一百零一集', '第一百零二集']);
    expect(parseScript(text).evs.join('')).not.toContain('集');
    expect(parseScript(text).scenes.map(s => s.id)).toEqual(['101-1', '102-1']);
  });
  it('只有投稿资料或只有集尾时，规划前拒绝把空正文送给模型', () => {
    const text = '1、剧本名称：测试\n12、主要人设\n林乔：主角\n13、剧本正文\n';
    expect(() => planningSources(text)).toThrow('剧本缺失');
    expect(() => planningSources(text + '第一集\n（本集完）')).toThrow('剧本缺失');
  });
});
