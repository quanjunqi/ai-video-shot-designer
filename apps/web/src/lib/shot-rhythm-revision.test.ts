import { describe, expect, it } from 'vitest';
import { assertRhythmRevision, removesAddedPauses } from './shot-rhythm-revision';
import type { ShootingStrategy, ShotPlan } from '@/types/shot-planning';
import type { BlockingProposal } from './shot-spatial-proposal';

const source = '△林夏收回手，看向周工，蓝色标签留在桌上。';
const feedback = '不得新增对看、转身、等待、停顿或其它人物反应。';
describe('明确删除无依据停顿', () => {
  it('人物阶段提前检查等待，明确否定不误拦且不改写原结果', () => {
    const blocking: BlockingProposal = { groups: [{ groupIndex: 2, openingSceneId: 's1', endSceneId: 's1',
      sourceLocations: [], actors: [{ name: '林夏', presence: 'onsite', openingSiteId: 'A2',
        endingSiteId: 'A2', sourceIds: [], note: '收尾仍在门外A2，等待下一组转身。' }] }] };
    const raw = JSON.stringify(blocking);
    expect(() => assertRhythmRevision(source, feedback, { blocking })).toThrow('S2.林夏.note');
    expect(JSON.stringify(blocking)).toBe(raw);
    blocking.groups[0].actors[0].note = '收尾仍在门外A2，不新增等待或停顿。';
    expect(() => assertRhythmRevision(source, feedback, { blocking })).not.toThrow();
    blocking.groups[0].actors[0].note += '但之后等待2秒。';
    expect(() => assertRhythmRevision(source, feedback, { blocking })).toThrow('S2.林夏.note');
  });
  it('明确不加入寻找声源的停顿为否定，后续新增半拍仍拒绝', () => {
    const sentence = '取手机、听语音、回应、放回、撑伞、走出按连续实际节奏推进，不加入辨认声源或寻找声音方向的停顿。';
    const strategy = { scenes: [{ performanceRhythm: sentence }] } as ShootingStrategy;
    expect(() => assertRhythmRevision(source, '不增加停顿。', { strategy })).not.toThrow();
    for (const suffix of ['但之后停顿半拍', '，然后等待2秒', '后另留停顿半拍']) {
      strategy.scenes[0].performanceRhythm = sentence.slice(0, -1) + suffix;
      expect(() => assertRhythmRevision(source, '不增加停顿。', { strategy })).toThrow();
    }
  });
  it('明确不新增/增加/添加的停顿禁令也拒绝半拍，原文已有停顿仍交审阅', () => {
    for (const feedback of ['不新增动作、等待或切镜。', '不增加停顿。', '不添加任何静默。']) {
      expect(removesAddedPauses(feedback, source)).toBe(true);
      expect(() => assertRhythmRevision(source, feedback, { strategy: { scenes: [{ performanceRhythm: '握柄后停顿半拍再说话' }] } as ShootingStrategy })).toThrow('performanceRhythm');
      expect(removesAddedPauses(feedback, source + '人物沉默片刻。')).toBe(false);
    }
  });

  it('真实返回的有限禁止列表含任何等待不误拒，转折后新增停顿仍拒绝', () => {
    const prohibition = '取手机、语音对答按连续节奏推进，不添加辨认声源、低头、回头或任何等待动作。';
    const shot = { screenAction: prohibition, durationSeconds: 14 } as ShotPlan['shots'][number];
    expect(() => assertRhythmRevision(source, feedback, { shots: [shot] })).not.toThrow();
    for (const suffix of ['但是接着等待2秒', '，然后停顿2秒', '；再留白']) {
      shot.screenAction = prohibition + suffix;
      expect(() => assertRhythmRevision(source, feedback, { shots: [shot] })).toThrow();
    }
    expect(shot.durationSeconds).toBe(14);
  });
  it('有限已知动作的并列禁止列表不误拦，不将其否定扩大到之后新增停顿', () => {
    const prohibition = '顾遥只按原文，不增加举近、低头、点击、转头或等待';
    const shot = { timingReason: prohibition, durationSeconds: 24 } as ShotPlan['shots'][number];
    expect(() => assertRhythmRevision(source, feedback, { shots: [shot] })).not.toThrow();
    for (const suffix of ['之后留白2秒', '但之后停顿2秒', '，再等待2秒']) {
      shot.timingReason = prohibition + suffix;
      expect(() => assertRhythmRevision(source, feedback, { shots: [shot] })).toThrow();
    }
    expect(shot.durationSeconds).toBe(24);
  });
  it('真实返回的没有额外停顿不误拦，后续正向停顿仍拒绝且不裁时', () => {
    const value = '顾遥握伞后紧接着回应，没有额外停顿；说完即转向玻璃门、推门，动作连贯。';
    const shot = { timingReason: value, durationSeconds: 24 } as ShotPlan['shots'][number];
    expect(() => assertRhythmRevision(source, feedback, { shots: [shot] })).not.toThrow();
    for (const suffix of ['但接着停顿', '，回应后等待2秒', '；收尾静默']) {
      shot.timingReason = value + suffix;
      expect(() => assertRhythmRevision(source, feedback, { shots: [shot] })).toThrow('timingReason');
    }
    expect(shot.durationSeconds).toBe(24);
  });
  it.each(['不因“雨水落在雨棚边缘”或“深绿色伞面展开”单列停顿', '不在“雨水落在雨棚边缘”或“伞面展开”处单列停顿'])('长因果或场合否定不误拦：%s，但不豁免转折后的真实停顿', prohibition => {
    const shot = { timingReason: prohibition, durationSeconds: 17 } as ShotPlan['shots'][number];
    expect(() => assertRhythmRevision(source, feedback, { shots: [shot] })).not.toThrow();
    for (const suffix of ['，回应后停顿2秒', '，但之后等待2秒', '。另留沉默2秒', '；然后留白2秒']) {
      shot.timingReason = prohibition + suffix;
      expect(() => assertRhythmRevision(source, feedback, { shots: [shot] })).toThrow('timingReason');
    }
    shot.timingReason = '不看向声源并将手机放回米色外套口袋后安排停顿2秒';
    expect(() => assertRhythmRevision(source, feedback, { shots: [shot] })).toThrow('timingReason');
    expect(shot.durationSeconds).toBe(17);
  });
  it('旧样品的策略仍留沉默时，在下一次规划收费前拒绝', () => {
    const strategy = { scenes: [{ sceneId: 's1', viewpoint: '观察', informationOrder: '先动作', performanceRhythm: '周工说完之后留出沉默，林夏不接话，只收手抬头。', coverage: '连续', cutPolicy: '不切' }] };
    expect(() => assertRhythmRevision(source, feedback, { strategy })).toThrow('performanceRhythm');
  });
  it('只删画面不删4秒停顿的估时说明仍拒绝，不由程序改时长', () => {
    const shot = { screenAction: '林夏收手看向周工', durationSeconds: 8, timingReason: '收手约2秒，看向周工约2秒，沉默停顿与关系确认约4秒' } as ShotPlan['shots'][number];
    expect(() => assertRhythmRevision(source, feedback, { shots: [shot] })).toThrow('timingReason');
    expect(shot.durationSeconds).toBe(8);
    shot.timingReason = '收手与抬眼连续完成，不额外停顿';
    expect(() => assertRhythmRevision(source, feedback, { shots: [shot] })).not.toThrow();
    shot.timingReason = '人物无需等待，也不安排沉默';
    expect(() => assertRhythmRevision(source, feedback, { shots: [shot] })).not.toThrow();
    shot.timingReason = '人物不等待，但收手后沉默4秒';
    expect(() => assertRhythmRevision(source, feedback, { shots: [shot] })).toThrow('timingReason');
  });
  it('原文明示的沉默不被删除，不明确的修改不猜测', () => {
    expect(removesAddedPauses('保留原有停顿', source)).toBe(false);
    expect(removesAddedPauses(feedback, `${source}两人沉默片刻。`)).toBe(false);
    expect(removesAddedPauses('删除无依据的停顿', source)).toBe(true);
    expect(() => assertRhythmRevision(source, '请优化', { shots: [{ timingReason: '停顿4秒' } as ShotPlan['shots'][number]] })).not.toThrow();
  });
  it('叙事中的等待信息不等于镜内停顿，但节拍理由中的等待仍拒绝', () => {
    const shot = { screenAction: '顾遥取手机并回应', purpose: '交代小满在路口等待的信息', narrativeBeat: '远处等待者的来电', cutReason: '转到门外回应等待者', durationSeconds: 16,
      timingReason: '取手机后回应，动作连续，无额外停顿', timingPlan: { totalSeconds: 16, beats: [{ sourceIds: ['f1'], startSeconds: 0, endSeconds: 16, reason: '取手机与回应连续完成' }] } } as ShotPlan['shots'][number];
    expect(() => assertRhythmRevision(source, feedback, { shots: [shot] })).not.toThrow();
    shot.timingPlan!.beats[0].reason = '回应后等待4秒再结束';
    expect(() => assertRhythmRevision(source, feedback, { shots: [shot] })).toThrow('timingPlan.beats.0.reason');
    expect(shot.durationSeconds).toBe(16);
    shot.timingPlan!.beats[0].reason = '取手机与回应连续完成';
    shot.screenAction = '顾遥回应后沉默4秒';
    expect(() => assertRhythmRevision(source, feedback, { shots: [shot] })).toThrow('screenAction');
  });
});
