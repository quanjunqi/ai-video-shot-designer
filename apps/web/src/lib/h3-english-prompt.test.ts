import { describe, expect, it, vi } from 'vitest';
import { compileH3EnglishPrompt } from './h3-english-prompt';
import { buildH3Prompt } from './h3-prompt';
import { videoCard } from './__fixtures__/video';

const source = 'detailed_description:\n[Shot 1] <Subject 1> (S1) 转身，says <d>[Chinese]别说“开门”。</d>\noverall_soundscape:\nRain.\nnon_diegetic_music:\nN/A';
const english = 'detailed_description:\n[Shot 1] <Subject 1> (S1) turns, says __H3_DIALOGUE_0__\noverall_soundscape:\nRain.\nnon_diegetic_music:\nN/A';

describe('H3英文转写与对白保护', () => {
  it('编译说明保留空间约束和标记顺序，压缩重复布局且不强制写实画风', async () => {
    const rewrite = vi.fn(async (_instruction: string) => JSON.stringify({ prompt: english }));
    await compileH3EnglishPrompt(source, rewrite);
    const instruction = rewrite.mock.calls[0][0];
    expect(instruction).toContain('Convert embedded layout JSON into short spatial clauses');
    expect(instruction).toContain('REQUIRED ORDERED TOKEN SEQUENCE');
    const prompt = buildH3Prompt([videoCard()], {});
    expect(prompt).toContain('selected project visual style');
    expect(prompt).not.toContain('live-action cinematic style');
  });
  it('九图保留说明给动作事实留出预算，同时保留完整质感分工', () => {
    const text = buildH3Prompt([videoCard()], { references: Array.from({ length: 9 }, (_, index) => ({
      url: `/ref-${index}`, name: `ref-${index}`, kind: index === 8 ? 'style' : 'prop',
    })) });
    const retention = text.split('retention_analysis:')[1].split('detailed_description:')[0];
    expect(retention.length).toBeLessThan(1100);
    expect(text).toContain('exposure, contrast, saturation, texture');
    expect(text).toContain('do not copy people, objects, poses, or composition');
    for (let index = 1; index <= 9; index++) expect(retention).toContain(`<Picture ${index}>:`);
  });
  it('仅调用一次转写，原文对白不送翻译，逐字恢复内部引号', async () => {
    const rewrite = vi.fn(async (_instruction: string) => JSON.stringify({ prompt: english }));
    const output = await compileH3EnglishPrompt(source, rewrite);
    expect(rewrite).toHaveBeenCalledTimes(1);
    expect(rewrite.mock.calls[0][0]).not.toContain('别说');
    expect(output).toContain('<d>[Chinese]别说“开门”。</d>');
    expect(output.replace(/<d>[\s\S]*?<\/d>/g, '')).not.toMatch(/\p{Script=Han}/u);
  });
  it.each([
    english.replace('__H3_DIALOGUE_0__', '__H3_DIALOGUE_1__'),
    english.replace('(S1)', '(S2)'), english.replace('<Subject 1>', '<Subject 9>'),
    english.replace('turns', '转身'), english.replace('__H3_DIALOGUE_0__', '<d>[Chinese]开门。</d>'),
    english + '\n<Picture 9>', english.replace('overall_soundscape:', 'summary:'),
  ])('占位符、编号、标签、语言遭改变时拒绝，不回落旧提示词', async prompt => {
    await expect(compileH3EnglishPrompt(source, async () => JSON.stringify({ prompt }))).rejects.toThrow('视频尚未提交');
  });
  it.each(['bad json', '{}', '{"prompt":""}'])('缺失有效输出时拒绝', async response => {
    await expect(compileH3EnglishPrompt(source, async () => response)).rejects.toThrow('视频尚未提交');
  });
  it('网络失败不重试；纯英文非对白无需增加调用', async () => {
    const rewrite = vi.fn(async () => { throw Error('503'); });
    await expect(compileH3EnglishPrompt(source, rewrite)).rejects.toThrow('503');
    expect(rewrite).toHaveBeenCalledTimes(1);
    const ready = english.replace('__H3_DIALOGUE_0__', '<d>[Chinese]原文。</d>');
    expect(await compileH3EnglishPrompt(ready, rewrite)).toBe(ready);
    expect(rewrite).toHaveBeenCalledTimes(1);
  });
  it('H3声音编号按发声而非Subject顺序；跨镜相同声音不重编号', () => {
    const first = videoCard();
    const second = videoCard({ acting: { ...first.acting, dialog: [{ speaker: '焦叔（画外）', line: '等等。', tone: '画外' }] } });
    const text = buildH3Prompt([first, second], { durationSeconds: 10, references: [{ url: '/a', kind: 'character', name: '焦叔' }] });
    expect(text).toContain('<Subject 2> (焦叔) (S1)');
    expect(text).toContain('<Subject 1> (林小满) (S2)');
    expect(text).toContain('焦叔 (S1), 画外, says in an off-screen voiceover');
    expect(text).not.toContain('<Subject 2> (焦叔) (S1), 画外');
    expect(text).toContain('[Shot 2] At 00:05.000, the camera cuts to');
    expect(text).not.toContain('[Shot 1] At');
    expect(text).toContain('<Picture 1> is the visual identity reference');
    expect(text).toContain('<Picture 1>: partially_preserved');
    expect(text.split('retention_analysis:')[1].split('detailed_description:')[0]).not.toMatch(/\(S\d+\)/);
  });
});
