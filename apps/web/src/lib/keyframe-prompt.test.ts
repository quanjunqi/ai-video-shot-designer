import { describe, expect, it } from 'vitest';
import { buildKeyframePrompt } from './keyframe-prompt';
import { describeShotBlocking } from './shot-blocking';
import type { ShotCard } from '@/types';

/** 造一张字段齐全的镜头卡（只填被测字段，其余给空实现）。 */
function card(overrides: Partial<ShotCard> = {}): ShotCard {
  return {
    id: 'c1',
    index: 1,
    sceneId: 's1',
    sceneLabel: '旧城区·高架桥下',
    base: { storyTime: '凌晨', location: '旧城区·高架桥下', weather: '雨', ratio: '16:9', estSeconds: 4 },
    refs: { characters: ['林小满', '焦叔'], scene: '旧城区·高架桥下', props: ['歪脖灯'], style: '', other: [] },
    world: {
      characters: [
        { id: 'a', name: '林小满', position: '画左前景', facing: '右侧', headFacing: '右', gaze: '焦叔', emotion: '警惕', bodyState: '半蹲', costumeState: '湿透的荧光冲锋衣' },
      ],
      props: [],
      sceneState: '桥墩下积水',
      timeState: '',
      weatherState: '',
      lightingState: '',
      priorCause: '',
    },
    event: { main: '拧下最后一颗螺丝', trigger: '', steps: [], complete: '', endPose: '手停在车把上' },
    acting: { characterId: 'a', emotion: '警惕', intensity: '轻微', expression: '眉头收紧', breathing: '', gaze: '看向车灯', dialog: [] },
    camera: { shotSize: 'medium close-up', composition: '三分法', lens: '50mm', movement: '固定', movePurpose: '', cameraZone: '车前侧' },
    visual: { keyLight: '车灯侧逆光', quality: '柔光', colorTemp: '冷蓝', overallTone: '青绿残影', weatherFx: '雨丝', groundState: '湿地面' },
    audio: { ambient: '', sfx: '', sync: '' },
    causal: { priorNeeded: '', outcome: '', nextAffect: '', irreversible: [], endState: '画面停在半蹲姿态' },
    ...overrides,
  } as ShotCard;
}

describe('buildKeyframePrompt', () => {
  it('明确袋内不示只编译隐藏约束，不展示外形；视频描述及完整账本保留', () => {
    const shot = card();
    shot.refs.props = ['铜钥匙', '手机'];
    shot.world.props = [
      { name: '铜钥匙', propId: 'key', holder: '林小满', position: '右裤袋内', state: '小型黄铜钥匙，圆形匙柄，袋内不示', intact: '完整' },
      { name: '手机', holder: '林小满', position: '左手', state: '黑色手机', intact: '完整' },
    ];
    shot.propContinuity = {
      registry: { sourceHash: 'source', props: [{ id: 'key', name: '铜钥匙', aliases: [], appearance: '小型黄铜钥匙，圆形匙柄', appearanceFacts: [], evidence: [] }] },
      before: [{ propId: 'key', holder: '林小满', hand: 'none', placement: 'worn', position: '右裤袋内', activity: 'na', enclosure: 'na', integrity: 'intact', detail: '小型黄铜钥匙，圆形匙柄，袋内不示' }],
      after: [], carried: [], changes: [],
    };
    const original = structuredClone(shot);
    const prompt = buildKeyframePrompt([shot], '近景');
    expect(prompt).toContain('位置：右裤袋内，袋内不示，不画物体或外露部分');
    expect(prompt).not.toContain('圆形匙柄');
    expect(prompt).not.toContain('小型黄铜');
    expect(prompt).toContain('【道具】手机（');
    expect(prompt).toContain('黑色手机');
    expect(describeShotBlocking(shot)).toContain('小型黄铜钥匙，圆形匙柄，袋内不示');
    expect(shot).toEqual(original);
    shot.propContinuity.before[0].detail = '袋内不示，但匙柄露出';
    expect(buildKeyframePrompt([shot], '近景')).toContain('圆形匙柄');
    expect(buildKeyframePrompt([shot], '近景')).toContain('【道具】铜钥匙、手机');
  });
  it('独立开拍构图不发送site标签，保留人物朝向、手位和摄影说明且不改镜头卡', () => {
    const shot = card();
    shot.world.characters[0].position = '柜台南侧（site-45-30），近景侧';
    shot.world.characters[0].bodyState = '右手持钥匙垂在身侧';
    shot.camera.frameViews = {
      start: { cameraZone: '西南角site-10-10，朝东北，35mm', composition: '相片平放柜面，西墙在画外' },
      end: { cameraZone: '西南角site-10-10', composition: '钥匙已收进口袋' },
    };
    const before = structuredClone(shot);
    const prompt = buildKeyframePrompt([shot], '中景');
    expect(prompt).not.toMatch(/site-\d+-\d+|（\s*）/);
    for (const text of ['柜台南侧', '右手持钥匙垂在身侧', '右侧', '朝东北', '35mm', '相片平放柜面', '西墙在画外']) {
      expect(prompt).toContain(text);
    }
    expect(prompt).not.toContain('钥匙已收进口袋');
    expect(shot).toEqual(before);
  });
  it('起止构图分离，不把收尾道具朝向放进开拍图', () => {
    const shot = card();
    shot.camera.composition = '开拍背面；收尾正面展示相片';
    expect(() => buildKeyframePrompt([shot], '近景')).toThrow('独立起止构图');
    shot.camera.frameViews = {
      start: { cameraZone: '门外向南', composition: '近景，相片背面朝观众' },
      end: { cameraZone: '门外向南', composition: '相片正面朝观众' },
    };
    const prompt = buildKeyframePrompt([shot], '近景');
    expect(prompt).toContain('相片背面朝观众');
    expect(prompt).not.toContain('正面展示');
    expect(prompt).not.toContain('相片正面朝观众');
  });
  it('道具只锁外形、风格只锁质感，不从参考复制持握或人物布局', () => {
    const prompt = buildKeyframePrompt([card()], '近景', [
      { index: 1, kind: 'prop', name: '送洗收据' },
      { index: 2, kind: 'style', name: '本场画面基准' },
    ]);
    expect(prompt).toContain('固定外形、材质和本色');
    expect(prompt).not.toContain('外形与持握关系以这张为准');
    expect(prompt).toContain('参考图2=画面质感·本场画面基准');
    expect(prompt).toContain('不复制人物、道具数量、姿态或构图');
  });
  it('开拍世界快照优先于后续动作、触发、整段视线和参考道具持握', () => {
    const shot = card();
    shot.world.characters[0].gaze = '门口警戒带';
    shot.world.props = [{ name: '手机', holder: '林小满', position: '衣兜内', state: '屏幕关闭', intact: '完好' }];
    shot.refs.props = ['手机'];
    shot.event.trigger = '手机订单提示响起';
    shot.event.main = '小满取出手机拨号';
    shot.acting.gaze = '通话时看手机屏幕';
    const prompt = buildKeyframePrompt([shot], '中景');
    expect(prompt).toContain('门口警戒带');
    expect(prompt).toContain('衣兜内');
    expect(prompt).toContain('持握和开关状态以本镜开拍调度为准');
    expect(prompt).not.toContain(shot.event.trigger);
    expect(prompt).not.toContain(shot.event.main);
    expect(prompt).not.toContain(shot.acting.gaze);
  });
  it('用摄影域拼图，不出现视频时间轴/声音字段', () => {
    const prompt = buildKeyframePrompt([card()], 'medium close-up');
    expect(prompt).toContain('近景');
    expect(prompt).toContain('50mm');
    expect(prompt).toContain('林小满');
    expect(prompt).toContain('车灯侧逆光');
    expect(prompt).toContain('第一镜开拍瞬间');
    expect(prompt).toContain('半蹲');
    expect(prompt).not.toContain('手停在车把上');
    // 视频契约里的东西不该出现在静帧提示词里
    expect(prompt).not.toMatch(/\d{2}:\d{2}/);
    expect(prompt).not.toContain('soundscape');
    expect(prompt).not.toContain('retention_analysis');
  });

  it('没有人物时写无人空镜，不编角色', () => {
    const prompt = buildKeyframePrompt(
      [card({ world: { ...card().world, characters: [] }, refs: { ...card().refs, characters: [] } })],
      'wide shot',
    );
    expect(prompt).toContain('无人空镜');
  });

  it('没有镜头卡时返回空串，让调用方去报错而不是提交空提示词', () => {
    expect(buildKeyframePrompt([], '近景')).toBe('');
  });

  it('参考图按顺序点名绑定：网关不传 role，只能靠提示词说清第几张是谁', () => {
    const prompt = buildKeyframePrompt([card()], '近景', [
      { index: 1, kind: 'character', name: '林小满' },
      { index: 2, kind: 'scene', name: '旧城区·高架桥下' },
    ]);
    expect(prompt).toContain('参考图1=人物·林小满');
    expect(prompt).toContain('参考图2=场景·旧城区·高架桥下');
    expect(prompt).toContain('不新增人物');
  });

  it('多镜头静帧只取第一镜的机位和在场人物，不偷用片段结尾', () => {
    const first = card();
    const last = card({
      id: 'c2',
      camera: { ...first.camera, shotSize: 'close-up' },
      world: { ...first.world, characters: [{ ...first.world.characters[0], name: '白衬衫男人' }] },
      causal: { ...first.causal, endState: '订单手机特写' },
    });
    const text = buildKeyframePrompt([first, last], '2 镜头');
    expect(text).toContain('近景');
    expect(text).not.toContain('白衬衫男人');
    expect(text).not.toContain('订单手机特写');
    expect(text).toContain('核心动作尚未完成');
  });
});
