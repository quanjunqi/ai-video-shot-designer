import { expect, it, vi } from 'vitest';
import { buildH3Prompt } from './h3-prompt';
import { assertH3PayloadContract, h3FrameAlignment } from './h3-mode-contract';
import { compileH3EnglishPrompt } from './h3-english-prompt';
import { prepareVideoPrompt } from './prepare-video-prompt';
import { buildNativeFrameReferences, buildVideoGeneratePayload } from './shot-video';
import { videoCard } from './__fixtures__/video';

it.each(['T2VA', 'I2VA', 'FL2VA', 'L2VA'] as const)('官方%s基础三段及帧对齐格式', mode => {
  const refs = mode === 'T2VA' ? [] : mode === 'FL2VA' ? buildNativeFrameReferences('/a', '/a', 'http://studio') : [{ url: '/a', kind: mode === 'I2VA' ? 'first_frame' : 'last_frame', name: 'frame' }];
  const prompt = buildH3Prompt([videoCard()], { h3InputMode: mode, references: refs, durationSeconds: 4, projectVisualStyle: '2D cel animation' });
  expect(prompt).toContain('integrated_multimodal_description:');
  expect(prompt).not.toMatch(/subject_definitions:|retention_analysis:|<Subject \d+>|\[reference generation\]/);
  if (mode !== 'T2VA') expect(prompt.split('\n')[0]).toBe(h3FrameAlignment(mode, 4, 1));
  expect(prompt).toContain('[Shot 1] The target video has 2D cel animation');
  expect(prompt).toContain('<d>[Chinese]零点以后别往东边老商场跑，那边拆了一半，导航都绕。</d>');
  if (mode === 'FL2VA') {
    expect(refs).toHaveLength(2); expect(refs[0].url).toBe(refs[1].url);
    expect(prompt).toContain('shown in <Picture 2> at 4.00 seconds');
    assertH3PayloadContract({ prompt, duration: 4, first_frame_url: refs[0].url, last_frame_url: refs[1].url });
  }
});
it('Ref2VA帧锚点与身份参考组合保留六段并标记复合任务', () => {
  const refs = [...buildNativeFrameReferences('/a', '/b', 'http://studio'), { url: '/c', kind: 'character', name: '焦叔' }];
  const prompt = buildH3Prompt([videoCard()], { h3InputMode: 'Ref2VA', references: refs, durationSeconds: 4 });
  expect(prompt).toContain('[keyframe completion + reference generation]');
  assertH3PayloadContract({ prompt, duration: 4, reference_image_urls: refs.map(r => r.url) });
  expect(() => assertH3PayloadContract({ prompt, duration: 4, first_frame_url: '/a', last_frame_url: '/b' })).toThrow('官方字段');
});
it('帧模式错配、素材混用、对齐时间改动阻止视频提交', () => {
  const refs = buildNativeFrameReferences('/a', '/b', 'http://studio');
  const prompt = buildH3Prompt([videoCard()], { h3InputMode: 'FL2VA', references: refs, durationSeconds: 4 });
  expect(() => buildH3Prompt([videoCard()], { h3InputMode: 'FL2VA', references: [refs[0]] })).toThrow('素材槽');
  expect(() => assertH3PayloadContract({ prompt, duration: 5, first_frame_url: '/a', last_frame_url: '/b' })).toThrow('对齐首行');
  expect(() => assertH3PayloadContract({ prompt, duration: 4, first_frame_url: '/a', last_frame_url: '/b', reference_image_urls: ['/c'] })).toThrow('模式不一致');
});
it('英文整理不能篡改对齐时间；失败不触发第二次整理', async () => {
  const alignment = h3FrameAlignment('FL2VA', 4, 1);
  const source = `${alignment}\n\nintegrated_multimodal_description:\n[Shot 1] 人物闭口。\n\noverall_soundscape:\nRoom tone.\n\nnon_diegetic_music:\nN/A`;
  const rewrite = vi.fn(async () => JSON.stringify({ prompt: source.replace('4.00-second', '5.00-second').replace('人物闭口。', 'Both keep their lips closed.') }));
  await expect(compileH3EnglishPrompt(source, rewrite)).rejects.toThrow('帧对齐首行');
  expect(rewrite).toHaveBeenCalledTimes(1);
});
it('旧六段整理结果不能用于首尾帧请求，收费整理前就拒绝', async () => {
  const prompt = buildH3Prompt([videoCard()], { h3InputMode: 'Ref2VA', references: [{ url: '/a', kind: 'first_frame', name: 'start' }] });
  const payload = buildVideoGeneratePayload({ modelCode: 'h3-video-frames', durationSeconds: 4, prompt, firstFrameUrl: '/a', lastFrameUrl: '/a', referenceImageUrls: [] });
  const rewrite = vi.fn();
  await expect(prepareVideoPrompt(payload, 'text', rewrite)).rejects.toThrow('官方字段');
  expect(rewrite).not.toHaveBeenCalled();
});
it('当前镜头文本去内部site及立绘元数据，保留动作和朝向', () => {
  const card = videoCard(); card.world.characters[0].position = '工作台南侧，site-45-30，画面左前';
  const prompt = buildH3Prompt([card], { h3InputMode: 'FL2VA', references: buildNativeFrameReferences('/a', '/a', 'http://studio'), durationSeconds: 4, identityDescriptions: { 林小满: '中性灰背景，单人全身立绘，非原文身份事实' } });
  expect(prompt).not.toMatch(/site-45-30|立绘|非原文身份事实/);
  expect(prompt).toContain('工作台南侧'); expect(prompt).toContain(card.world.characters[0].facing); expect(prompt).toContain(card.event.main);
});
