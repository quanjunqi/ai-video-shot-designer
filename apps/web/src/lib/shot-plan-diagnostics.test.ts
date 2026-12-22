import { describe, expect, it } from 'vitest';
import { shotPlanDiagnostics } from './shot-plan-diagnostics';
import type { PlannedShot } from '@/types/shot-planning';

const shot: PlannedShot = { sourceIds: ['L1'], openingSceneId: '1', endSceneId: '1', narrativeBeat: '拿起纸张', purpose: '证明两人看向便签', audienceInfo: '纸上信息', visualFocus: '纸面', cutReason: '展示文字', durationSeconds: 3, timingReason: '阅读', camera: { shotSize: '特写', lens: '标准', movePurpose: '观察', cameraZone: '门边', movement: '固定', composition: '手与便签占满画面' } };
describe('物理切镜与可见性矛盾', () => {
  it('未经验证的手部或伞面强可辨结论不能靠中心入画冒充通过；目标及否定保留', () => {
    const first = { ...shot, purpose: '展示便签内容' };
    for (const note of ['交接手部在光轴内可读。', '左手推伞骨与伞面展开全程可读。', '手机抽出后完全可见。']) {
      const p = { shots: [{ ...first, spatialRoute: { cameraPath: [], lookAtAnchorIds: [], note } }] };
      expect(shotPlanDiagnostics(p).some(i => i.category === 'visibility' && i.description.includes('可辨性强断言')), note).toBe(true);
    }
    for (const note of ['手部全程可读是设计目标，待预演核验。', '不能声称伞面展开全程可读。', '不预设手机完全可见。', '左手取机以实拍确认。', '手机抽出后在手中可见。']) {
      expect(shotPlanDiagnostics({ shots: [{ ...first, spatialRoute: { cameraPath: [], lookAtAnchorIds: [], note } }] }), note).toEqual([]);
    }
    expect(shotPlanDiagnostics({ shots: [{ ...first, spatialRoute: { cameraPath: [], lookAtAnchorIds: [], note: '手部可辨待预演。伞面展开全程可读。' } }] })).toHaveLength(1);
    expect(shotPlanDiagnostics({ shots: [{ ...first, spatialRoute: { cameraPath: [], lookAtAnchorIds: [], note: '手部可读是设计目标，但手机全程可读。' } }] })).toHaveLength(1);
  });

  it('前置目标限定保留，不能豁免转折后的确定性结论', () => {
    const first = { ...shot, purpose: '展示便签内容' };
    const check = (note: string) => shotPlanDiagnostics({ shots: [{ ...first, spatialRoute: { cameraPath: [], lookAtAnchorIds: [], note } }] });
    for (const note of [
      '左手推伞骨与深绿伞面展开位于近机位一侧，目标是全程可读，但该距离与角度下手部与伞面的动态遮挡未做真实预演，属待验证设计目标，不作为已确认画面。',
      '目标为手机完全可见，需预演确认。',
    ]) expect(check(note), note).toEqual([]);
    expect(check('手部目标是全程可读，但手机完全可见。')).toHaveLength(1);
    expect(check('手部目标是全程可读。手机完全可见。')).toHaveLength(1);
    expect(check('手部目标是降低成本，手机完全可见。')).toHaveLength(1);
  });
  it('物件特写不能证明双人视线', () => {
    expect(shotPlanDiagnostics({ shots: [shot] })[0].category).toBe('visibility');
    expect(shotPlanDiagnostics({ shots: [{ ...shot, purpose: '展示便签内容' }] })).toEqual([]);
    expect(shotPlanDiagnostics({ shots: [{ ...shot, camera: { ...shot.camera, composition: '镜中两人的面部与便签清晰可辨' } }] })).toEqual([]);
  });
  it('同机位不是自动错误，但明确不切镜不能另立物理镜号', () => {
    const first = { ...shot, purpose: '展示便签内容' };
    expect(shotPlanDiagnostics({ shots: [first, { ...first, cutReason: '保持同镜延续' }] })[0].category).toBe('strategy');
    expect(shotPlanDiagnostics({ shots: [first, { ...first, cutReason: '不切镜：这是连续动作，同一机位足以观察' }] })[0].category).toBe('strategy');
    expect(shotPlanDiagnostics({ shots: [first, { ...first, cutReason: '同机位跳切表现三小时后' }] })).toEqual([]);
    expect(shotPlanDiagnostics({ shots: [first, { ...first, cutReason: '切至反应中景，本镜内部不切镜，等待人物回答' }] })).toEqual([]);
    expect(shotPlanDiagnostics({ shots: [first, { ...first, cutReason: '延续前一镜的静止画面接入字幕，是信息层的叠加，不需要改变观看位置' }] })[0].category).toBe('strategy');
    expect(shotPlanDiagnostics({ shots: [first, { ...first, cutReason: '延续上一个门外镜头，继续观察父亲跨过门槛时，不切镜，保持同一视点' }] })[0].category).toBe('strategy');
  });
  it('单镜内不能暗藏剪辑，连续摇移及禁止切换不误伤', () => {
    const first = { ...shot, purpose: '展示便签内容' };
    expect(shotPlanDiagnostics({ shots: [{ ...first, camera: { ...first.camera, movement: '跟随手部，随后切至追赶者，再切回背影' } }] })[0].category).toBe('strategy');
    for (const movement of ['从手部摇向人物再摇回', '不切至追赶者，保持连续观察', '避免切回背影']) {
      expect(shotPlanDiagnostics({ shots: [{ ...first, camera: { ...first.camera, movement } }] })).toEqual([]);
    }
  });
});

