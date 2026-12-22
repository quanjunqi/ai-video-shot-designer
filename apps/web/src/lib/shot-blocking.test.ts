import { describe, expect, it } from 'vitest';
import { videoCard, videoEpisode } from './__fixtures__/video';
import { assertShotBlocking, describeShotAction, describeShotBlocking } from './shot-blocking';
import { buildKeyframePrompt } from './keyframe-prompt';
import { buildStoryboardFramePrompt } from './storyboard-generation';
import { buildContractPrompt, resolvePromptContract } from './prompt-contract';
import { buildExecutableUnits, buildDirecting } from '@/mocks/directing';
import { sceneSpatialKey } from './scene-spatial';
import type { SceneSpatialLayout } from './scene-spatial';

describe('镜头卡调度的实际编译', () => {
  it('物理在场可在画外，实际入画身份仍须有占位依据', () => {
    const card = videoCard();
    const layout: SceneSpatialLayout = { geometryVersion: 2, spaces: [{ id: 'room', name: '店', sceneIds: ['bridge'] }], floorAreas: [{ id: 'floor', spaceId: 'room', x: 0, y: 0, width: 100, height: 100, note: '设计地面' }], anchors: [], assumptions: ['测试布局'] };
    const actors = ['林小满', '焦叔'].map((name, i) => ({ name, presence: 'onsite' as const, openingSiteId: `site-${30 + i * 30}-30`, endingSiteId: `site-${30 + i * 30}-30`, sourceIds: ['f1'], note: '仍在场内' }));
    card.planning = { sourceIds: ['f1'], openingSceneId: 'bridge', endSceneId: 'bridge', narrativeBeat: '观察', purpose: '动作', audienceInfo: '车已修好', visualFocus: '车轮', cutReason: '开场', durationSeconds: 8, timingReason: '动作', camera: card.camera, spatialBinding: { layout, approvedKey: sceneSpatialKey(layout) }, spatialRoute: { cameraPath: [{ x: 10, y: 10 }], cameraSiteIds: ['site-10-10'], actors, lookAtAnchorIds: [], note: '固定' } };
    card.world.characters = card.world.characters.slice(0, 1);
    card.refs.characters = ['林小满'];
    card.characterPresence = { candidates: ['林小满', '焦叔'], excluded: [{ name: '焦叔', sourceQuote: '焦叔站在车轮旁。' }] };
    expect(() => assertShotBlocking([card])).not.toThrow();
    expect(describeShotBlocking(card)).toContain('共享空间基准');
    card.camera.frameViews = {
      start: { cameraZone: '店内', composition: '近景仅林小满入画' },
      end: { cameraZone: '店内', composition: '近景仅林小满入画' },
    };
    const original = structuredClone(card);
    const framePrompt = buildKeyframePrompt([card], '近景');
    expect(framePrompt).not.toContain('共享空间基准');
    expect(framePrompt).not.toContain('openingSiteId');
    expect(framePrompt).toContain('共1人：林小满仅一人');
    expect(framePrompt).toContain(card.world.characters[0].position);
    card.event.endPose = '林小满双手放下，侧身站立';
    const endPrompt = buildStoryboardFramePrompt(card, 'end', [], '2D');
    expect(endPrompt).not.toContain('共享空间基准');
    expect(endPrompt).not.toContain('site-30-30');
    expect(endPrompt).toContain(card.event.endPose);
    expect(endPrompt).toContain('近景仅林小满入画');
    expect(card.planning).toEqual(original.planning);
    delete card.camera.frameViews;
    const legacyEnd = buildStoryboardFramePrompt(card, 'end', [], '2D');
    expect(legacyEnd).toContain('共享空间基准');
    expect(legacyEnd).toContain('site-30-30');
    layout.anchors.push({ id: 'door', name: '南门洞', kind: 'portal', spaceId: 'room', x: 40, y: 0, width: 20, height: 6, blocksSight: false, provenance: 'design', sourceIds: [], note: '设计' });
    card.planning.spatialBinding!.approvedKey = sceneSpatialKey(layout);
    card.planning.screenAction = '南门洞可见。'; card.camera.cameraZone = '镜头朝北';
    expect(() => assertShotBlocking([card])).toThrow('背面');
    card.camera.cameraZone = '镜头朝南'; expect(() => assertShotBlocking([card])).not.toThrow();
    card.planning.spatialRoute!.actors![0] = { name: '林小满', presence: 'absent', sourceIds: ['f1'], note: '不在布景' };
    expect(() => assertShotBlocking([card])).toThrow('入场时点不一致');
    card.planning.spatialRoute!.actors = [actors[1]];
    expect(() => assertShotBlocking([card])).toThrow('新增了无占位依据');
  });

  it.each(['h3-video-ref', 'seedance', 'other'])('%s 保留逐人朝向与完整动作链、完成标志及尾态', (model) => {
    const card = videoCard();
    card.event.steps = ['松开头盔扣', '摘下头盔挂车把', '蹲下查看后轮', '起身转向焦叔'];
    card.event.complete = '头盔挂稳且人已起身';
    card.event.endPose = '侧身站在车把左侧';
    const prompt = buildContractPrompt(resolvePromptContract(model), [card]);
    for (const c of card.world.characters) {
      for (const field of [c.name, c.position, c.facing, c.headFacing, c.gaze, c.bodyState]) expect(prompt).toContain(field);
    }
    for (const step of [...card.event.steps, card.event.complete, card.event.endPose]) expect(prompt).toContain(step);
    expect(prompt.indexOf('松开头盔扣')).toBeLessThan(prompt.indexOf('起身转向焦叔'));
  });

  it('静帧保留身体、头部、视线和道具开拍状态，不带动作终点', () => {
    const card = videoCard();
    card.world.props = [{ name: '头盔', holder: '林小满', position: '头上', state: '扣带未松', intact: '完好' }];
    card.event.steps = ['摘下头盔挂车把'];
    const prompt = buildKeyframePrompt([card], '中景');
    for (const c of card.world.characters) {
      for (const field of [c.position, c.facing, c.headFacing, c.gaze, c.bodyState]) expect(prompt).toContain(field);
    }
    expect(prompt).toContain('扣带未松');
    expect(prompt).not.toContain('摘下头盔挂车把');
  });

  it('阻止旧模板和空调度，允许明确设计的直视镜头及无人镜头', () => {
    const card = videoCard();
    Object.assign(card.world.characters[0], { facing: '朝向镜头前方', headFacing: '与身体一致', gaze: '看向对话对象', bodyState: '正常' });
    expect(() => assertShotBlocking([card])).toThrow('调度尚未设计');
    Object.assign(card.world.characters[0], { facing: '正面朝镜头', headFacing: '正对镜头', gaze: '直视摄影机镜头', bodyState: '坐在采访椅上' });
    expect(() => assertShotBlocking([card])).not.toThrow();
    expect(buildKeyframePrompt([card], '近景')).toContain('直视摄影机镜头');
    card.world.characters[0].gaze = '';
    expect(() => assertShotBlocking([card])).toThrow('视线目标');
    card.world.characters = [];
    expect(() => assertShotBlocking([card])).toThrow('在场人物尚未设计');
    card.refs.characters = [];
    expect(() => assertShotBlocking([card])).not.toThrow();
    expect(() => assertShotBlocking([])).not.toThrow();
  });

  it('过滤动作模板占位，不编造步骤', () => {
    const card = videoCard();
    card.event.steps = ['起势（初始姿态）', '执行核心动作', '完成并定格'];
    card.event.complete = '核心动作完成后画面定格';
    card.event.endPose = '角色停留在动作结束姿态';
    expect(describeShotAction(card)).toBe(`主事件：${card.event.main}`);
  });

  it('装箱保留导演的增删、顺序、时长、调度和动作，不重新生成模板', () => {
    const episode = videoEpisode();
    const first = videoCard({ id: 'custom', index: 1 });
    first.base.estSeconds = 4;
    first.event.main = '导演修改后的动作';
    const second = videoCard({ id: 'inserted', index: 2 });
    second.base.estSeconds = 3;
    episode.directing = [second, first];
    const units = buildExecutableUnits(episode);
    expect(units).toHaveLength(1);
    expect(units[0].shotIds).toEqual(['custom', 'inserted']);
    expect(units[0].durationSeconds).toBe(7);
    expect(units[0].prompt.text).toContain('导演修改后的动作');
    expect(units[0].prompt.text).toContain(first.world.characters[0].headFacing);
    episode.directing = [];
    expect(buildExecutableUnits(episode)).toEqual([]);
  });

  it('新镜头不伪造正面调度；真实剧本的第四条及后续动作不丢失', () => {
    const episode = videoEpisode();
    episode.scriptDraft = '1-1 夜 外 高架桥下\n人物：林小满、焦叔\n△ 小满停车。\n△ 小满松开头盔扣。\n△ 小满摘下头盔。\n△ 小满将头盔挂在车把。\n小满：车修好了吗？';
    const cards = buildDirecting(episode);
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.flatMap((card) => card.event.steps).join('\n')).toContain('小满将头盔挂在车把。');
    for (const card of cards) for (const c of card.world.characters) {
      expect(c.facing).toBe('');
      expect(c.gaze).toBe('');
    }
  });
});
