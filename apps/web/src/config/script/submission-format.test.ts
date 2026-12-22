import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseScript } from './script-parser';
import { parseSceneHeading } from './scene-heading';
import { buildSplitCandidates } from '@/mocks/episodes';
import { buildDirecting } from '@/mocks/directing';
import { videoDialogue } from '@/lib/video-prompt-rules';
import { buildContractPrompt, resolvePromptContract } from '@/lib/prompt-contract';
import type { Episode } from '@/types';

const source = readFileSync('../../docs/analysis/雨停前的回执-剧本正文-2026-12-03.txt', 'utf8');
const museum = readFileSync('src/lib/__fixtures__/closed-museum-script.txt', 'utf8');

describe('用户实际导入的闭馆之后', () => {
  it('前言不影响集名，加粗全角空格场头得到一集三场，原文范围不变', () => {
    const episodes = buildSplitCandidates(museum, 7);
    expect(episodes).toHaveLength(1);
    expect(episodes[0].title).toBe('第一集：最后一件展品');
    expect(episodes[0].span).toEqual({ start: 0, end: museum.length });
    const ir = parseScript(museum);
    expect(ir.scenes.map(s => [s.id, s.location, s.time])).toEqual([
      ['1-1', '博物馆展厅', '夜/内'], ['1-2', '博物馆展厅', '夜/内'], ['1-3', '博物馆装卸通道', '夜/外'],
    ]);
    expect(ir.sourceText).toBe(museum);
    expect(ir.evs.join('\n')).not.toMatch(/---|类型：|预计时长|29岁|齐肩黑发/);
    expect(ir.dlg).not.toContain('类型：悬疑、现实');
    for (const line of ir.scenes.flatMap(s => s.lines)) expect(museum.slice(line.sourceSpan.start, line.sourceSpan.end)).toBe(line.raw);
  });
  it('没有集标记时，加粗场头也作为真实拆集边界', () => {
    const text = '**1-1　展厅　夜　内**\n△开柜。\n**1-2　通道　夜　外**\n△离开。';
    const episodes = buildSplitCandidates(text, 7, { maxScenesPerEpisode: 1 });
    expect(episodes).toHaveLength(2);
    expect(episodes.map(e => text.slice(e.span.start, e.span.end)).join('')).toBe(text);
  });
  it('书名后的真实开场动作不能当作人物介绍丢掉', () => {
    const ir = parseScript('《闭馆之后》\n△林蔚推门。\n1-1 展厅 夜 内\n△周骁转身。');
    expect(ir.evs.join('\n')).toContain('林蔚推门');
  });
});

describe('投稿模板全新原稿：雨停前的回执', () => {
  it('三集九场无丢失重叠，紧凑场头解析地点和时间', () => {
    const episodes = buildSplitCandidates(source, 260103);
    expect(episodes).toHaveLength(3);
    expect(episodes.map(e => source.slice(e.span.start, e.span.end)).join('')).toBe(source);
    const ir = parseScript(source);
    expect(ir.scenes.map(s => [s.id, s.location, s.time])).toEqual([
      ['1-1', '洗衣店', '日/内'], ['1-2', '骑楼', '傍晚/外'], ['1-3', '骑楼', '夜/外'],
      ['2-1', '骑楼', '夜/外'], ['2-2', '洗衣店', '夜/内'], ['2-3', '防汛值班室门口', '夜/外'],
      ['3-1', '防汛值班室', '夜/内'], ['3-2', '防汛值班室', '清晨/内'], ['3-3', '洗衣店', '日/内'],
    ]);
    expect(ir.sourceText).toBe(source);
    expect(ir.dlg).toHaveLength(30);
    expect(ir.dlg.some(l => l.startsWith('出场人物'))).toBe(false);
  });

  it('人物名单保留声音身份，但现场不包含仅电话或录音角色', () => {
    const ir = parseScript(source);
    expect(ir.scenes[1].cast).toEqual(['唐梨', '罗婶', '沈砚', '许闻']);
    expect(ir.scenes[1].characters).toEqual(['唐梨', '罗婶', '沈砚']);
    expect(ir.scenes[2].cast).toContain('唐母');
    expect(ir.scenes.flatMap(s => s.characters)).not.toContain('唐母');
    expect(ir.scenes[6].characters).toContain('许闻');
    expect(ir.scenes[0].characters).toContain('唐梨');
    expect(ir.dlg).toContain('许闻（VO，电话声）：我签。副联也在这里，你可以当面看。');
  });

  it('独立及行内字幕抽离，声音/技术标记/集尾不污染动作和对白', () => {
    const ir = parseScript(source);
    expect(ir.subtitles).toEqual(['字幕：旧街洗衣店·撤离前一天', '字幕：唐梨/档案修复员', '字幕：罗婶/洗衣店店主', '字幕：沈砚/送件员', '字幕：许闻/值班记录复核员', '字幕：翌日清晨']);
    expect(ir.scenes.flatMap(s => s.lines).filter(l => l.kind === 'sound')).toHaveLength(4);
    expect(ir.scenes.flatMap(s => s.lines).filter(l => l.kind === 'marker')).toHaveLength(3);
    expect(ir.evs.join('\n')).not.toMatch(/【|本集完|雨点敲|继电器啪/);
    expect(ir.dlg.join('\n')).not.toMatch(/本集完|雨点敲|字幕/);
    expect(ir.unparsed).toEqual([]);
    for (const line of ir.scenes.flatMap(s => s.lines)) {
      expect(source.slice(line.sourceSpan.start, line.sourceSpan.end)).toBe(line.raw);
      expect(line.raw.length).toBeGreaterThan(0);
    }
  });

  it('派生镜头不烧字幕、环境音独立，VO/OS在H3及通用提示词都不分配现场口型', () => {
    const episode = { id: 'template-pilot', projectId: 'template-test', index: 1, scriptDraft: source, sourceSpan: { start: 0, end: source.length } } as Episode;
    const cards = buildDirecting(episode);
    expect(cards.flatMap(c => c.acting.dialog)).toHaveLength(30);
    expect(cards.flatMap(c => c.world.characters.map(a => a.name))).not.toContain('唐母');
    expect(cards.map(c => JSON.stringify(c.event)).join('\n')).not.toMatch(/字幕|本集完|【VO】/);
    expect(cards.map(c => c.audio.ambient).join('\n')).toContain('雨点敲在骑楼外沿的铁皮上。');
    const emptyShots = cards.filter(c => c.scriptAnnotations?.technical.includes('空镜'));
    expect(emptyShots).toHaveLength(2);
    expect(emptyShots.every(c => c.world.characters.length === 0 && c.refs.characters.length === 0 && c.acting.dialog.length === 0)).toBe(true);
    expect(cards.find(c => c.scriptAnnotations?.technical.includes('镜头特写'))?.event.main).toContain('收据背面画着一个衣领形状');
    const inner = cards.find(c => c.acting.dialog.some(d => d.tone?.includes('OS')))!;
    expect(videoDialogue(inner)).toContain('内心独白');
    const prompt = buildContractPrompt(resolvePromptContract('h3-video-ref'), [inner]);
    const osLine = prompt.split('\n').find(l => l.includes('她不是忘了销账'))!;
    expect(osLine).toContain('inner monologue');
    expect(osLine).not.toContain('synchronized mouth movement');
  });
});

describe('投稿格式边界', () => {
  it('内外景在地点前的场头与全局人物卡不产生幽灵场次', () => {
    const text = '第1集\n人物：\n许宁：女，28岁，灰夹克。\n1-1 内 修表铺 夜\n人物：许宁\n△许宁取钥匙。\n1-2 外 修表铺门口 夜\n人物：许宁\n△许宁收好钥匙。\n【第1集完】';
    const ir = parseScript(text);
    expect(ir.scenes.map(s => [s.id, s.location, s.time])).toEqual([['1-1', '修表铺', '夜/内'], ['1-2', '修表铺门口', '夜/外']]);
    expect(ir.unparsed).toEqual([]);
    expect(parseSceneHeading('△1-1 内 修表铺 夜')).toBeUndefined();
    expect(buildSplitCandidates(text, 1).map(c => text.slice(c.span.start, c.span.end)).join('')).toBe(text);
  });
  it.each(['【第1集完】', '【第一集结束】', '【本集完】', '（本集完）'])('集尾%s保留标记，不进入动作/字幕或阻塞派生', marker => {
    const text = `第1集\n1-1 内 修表铺 夜\n△许宁把钥匙放在桌上。\n${marker}`;
    const ir = parseScript(text);
    expect(ir.unparsed).toEqual([]);
    expect(ir.scenes[0].lines.at(-1)?.kind).toBe('marker');
    expect(ir.evs.join('')).not.toContain(marker);
    expect(ir.subtitles).toEqual([]);
    expect(text.slice(ir.scenes[0].lines.at(-1)!.sourceSpan.start, ir.scenes[0].lines.at(-1)!.sourceSpan.end)).toBe(marker);
  });
  it('没有集标题时，紧凑场头也能按场次窗口拆集，不在动作编号处切开', () => {
    const text = '1-1洗衣店日内\n△收据编号1-2。\n1-2骑楼夜外。\n△雨停。';
    const candidates = buildSplitCandidates(text, 260103, { maxScenesPerEpisode: 1 });
    expect(candidates).toHaveLength(2);
    expect(candidates.map(c => text.slice(c.span.start, c.span.end)).join('')).toBe(text);
    expect(text.slice(candidates[1].span.start)).toMatch(/^1-2骑楼夜外/);
  });
  it.each(['1-1洗衣店夜内。', '1-1 洗衣店 夜 内', '1-1 洗衣店 内 夜', '1-1洗衣店夜内\r'])('同一识别器兼容紧凑/旧式场头：%s', line => {
    expect(parseSceneHeading(line)).toEqual({ id: '1-1', location: '洗衣店', time: '夜/内' });
  });
  it('正文编号不误切场、VO先入后出场不删人物，未知技术标记如实报告', () => {
    expect(parseSceneHeading('△把1-2号钥匙放在洗衣店夜内。')).toBeUndefined();
    const ir = parseScript('第一集。\r\n1-1洗衣店夜内。\r\n出场人物：许闻，唐梨。\r\n【VO】许闻：等等。\r\n△许闻推门进来。\r\n唐梨（OS）：是他。\r\n【未知标记】\r\n（本集完）');
    expect(ir.scenes).toHaveLength(1);
    expect(ir.scenes[0].characters).toEqual(['许闻', '唐梨']);
    expect(ir.unparsed).toEqual(['【未知标记】']);
    expect(ir.subtitles).toEqual([]);
    expect(ir.evs.join('')).not.toContain('未知标记');
    expect(() => buildDirecting({ id: 'bad', projectId: 'test', index: 1, scriptDraft: '1-1店夜内\n【未知标记】', sourceSpan: { start: 0, end: 0 } } as Episode)).toThrow('未解析');
  });
  it('CRLF及带前言多章节的逐行源范围仍准确，VO/OS冲突拒绝猜测', () => {
    const text = '前言。\r\n第一集。\r\n1-1店夜内\r\n△唐梨站起。\r\n第二集\r\n2-1门日外\r\n【字幕：翌日】。\r\n【VO】唐梨（OS）：等等。';
    const ir = parseScript(text);
    for (const line of ir.scenes.flatMap(s => s.lines)) expect(text.slice(line.sourceSpan.start, line.sourceSpan.end)).toBe(line.raw);
    expect(ir.unparsed).toEqual(['【VO】唐梨（OS）：等等。']);
    expect(ir.dlg).toEqual([]);
  });
});
