import { describe, expect, it } from 'vitest';
import { buildSplitCandidates } from './episodes';

function expectCoverage(text: string, spans: Array<{ span: { start: number; end: number } }>) {
  expect(spans.map(({ span }) => text.slice(span.start, span.end)).join('')).toBe(text);
  expect(spans[0].span.start).toBe(0);
  expect(spans.at(-1)?.span.end).toBe(text.length);
}

describe('结构拆集遵循剧本边界', () => {
  it('中文数字场头在没有集标记时也按场次拆分，兼容先内外后时间', () => {
    const text = '1-1 修理铺 傍晚 内\n△装箱。\n1-2 修理铺外连廊 外 夜\n△接电话。';
    const result = buildSplitCandidates(text, 7, { maxScenesPerEpisode: 1 });
    expect(result).toHaveLength(2);
    expect(text.slice(result[1].span.start)).toMatch(/^1-2 修理铺外连廊/);
    expectCoverage(text, result);
  });
  it('单集包含两个场景时不拆成两集或生成演示标题', () => {
    const text = '第1集 末班灯\n\n人物：许宁、周岚。\n\n场次1：候车室\n周岚：“末班车走了。”\n\n场次2：走廊\n许宁：“里面还有人？”';
    const result = buildSplitCandidates(text, 7);
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe('第1集 末班灯');
    expectCoverage(text, result);
  });

  it('多个显式集标记保留原题及全部原文', () => {
    const text = '第1集 末班灯\n场次1：候车室\n递钥匙。\n\n第2集 紧闭的门\n场次2：走廊\n听电话。';
    const result = buildSplitCandidates(text, 19);
    expect(result.map((item) => item.title)).toEqual(['第1集 末班灯', '第2集 紧闭的门']);
    expectCoverage(text, result);
  });

  it('Markdown和前言不使单集继续按场景拆开', () => {
    const text = '人物设定：许宁、周岚。\n\n## 第一集 末班灯\n场次1：候车室\n递钥匙。\n场次2：走廊\n停在门外。';
    const result = buildSplitCandidates(text, 3);
    expect(result).toHaveLength(1);
    expectCoverage(text, result);
  });

  it('用户自定义的单集标记也优先于场景分组', () => {
    const text = 'EPISODE ONE\n场次1：候车室\n递钥匙。\n场次2：走廊\n听电话。';
    expect(buildSplitCandidates(text, 3, { episodePattern: '^EPISODE', targetEpisodes: 2 })).toHaveLength(1);
  });

  it('无集标记但场次数未超窗口时不强行拆两集', () => {
    const text = '场次1：候车室\n递钥匙。\n场次2：走廊\n听电话。';
    const result = buildSplitCandidates(text, 3);
    expect(result.map((item) => item.title)).toEqual(['第 1 集']);
    expectCoverage(text, result);
  });

  it('超场次窗口或指定目标集数时只在场次边界切分', () => {
    const text = '场次1：候车室\n递钥匙。\n场次2：走廊\n听电话。';
    for (const override of [{ maxScenesPerEpisode: 1 }, { targetEpisodes: 2 }]) {
      const result = buildSplitCandidates(text, 3, override);
      expect(result).toHaveLength(2);
      expect(text.slice(result[1].span.start)).toMatch(/^场次2/);
      expectCoverage(text, result);
    }
  });

  it('无结构的短文保持一集且不杜撰标题；明确目标时才段落分组', () => {
    const text = '雨水敲着窗。\n\n她走向木门。';
    const result = buildSplitCandidates(text, 3);
    expect(result.map((item) => item.title)).toEqual(['第 1 集']);
    expectCoverage(text, result);
    expect(buildSplitCandidates(text, 3, { targetEpisodes: 2 })).toHaveLength(2);
    expect(buildSplitCandidates(text, 99)).toEqual(result);
  });
});
