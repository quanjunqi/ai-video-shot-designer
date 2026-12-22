import { describe, expect, it } from 'vitest';
import { assertDirectorForPlanning, assertShotPlanCurrent, buildShotPlanningCorrectionPrompt, buildShotPlanningPrompt, materializeShotPlan, parseShotPlan, planningSources } from './shot-planning';
import { videoEpisode } from './__fixtures__/video';
import type { DirectorInterpretation } from '@/types';
import { readFileSync } from 'node:fs';
import { sceneSpatialKey } from './scene-spatial';
import { describeShotBlocking, describeShotAction } from './shot-blocking';
import { buildDirectingDesignPrompt } from './directing-design';
import { buildDirectingSourceReviewPrompt } from './directing-source-review';

const source = '第1集\n人物：甲、乙\n1-1 内 店铺 夜\n人物：甲、乙\n△甲取出钥匙，放在桌上。\n甲：见过吗？\n△乙没有回答。\n1-2 外 门口 夜\n人物：甲\n△甲拿起钥匙，走到门外。\n乙（VO）：别走错门。\n【字幕：未完待续】\n';
const director: DirectorInterpretation = { themeAndConflict: { theme: '秘密', coreConflict: '辨认钥匙' }, keySceneFocus: [{ scene: '1-1', directorIntent: '看清乙的沉默反应' }], rhythmDesign: { overallPace: '问话后停顿', fastScenes: [], slowScenes: ['1-1'] } };
function response() {
  const facts = planningSources(source);
  return { shots: [...new Set(facts.map(f => f.sceneId))].map(sceneId => ({
    sourceIds: facts.filter(f => f.sceneId === sceneId).map(f => f.id), openingSceneId: sceneId, endSceneId: sceneId,
    narrativeBeat: '提出疑问', purpose: '展示辨认反应', audienceInfo: '乙隐瞒信息', visualFocus: '钥匙与乙视线', cutReason: '从疑问转向反应',
    durationSeconds: 7, timingReason: '取放2秒、问话2秒、反应3秒', camera: { shotSize: '近景', lens: '标准', movement: '固定', composition: '三分', cameraZone: '柜台外侧朝向乙', movePurpose: '看清反应' },
  })) };
}
const parse = (body = response()) => parseShotPlan(JSON.stringify(body), source, director, '16:9', 'cloud', 'plan1', '2026-12-05T00:00:00Z');

describe('导演决策到镜头规划', () => {
  it('修订仅压缩JSON排版，不删字段/原文字串；格式损坏仍保留原响应', () => {
    const payload = { shots: response().shots, note: '保留  两个空格\n保留换行', extra: ['证据', { value: false }] };
    const original = JSON.stringify(payload, null, 4);
    const prompt = buildShotPlanningCorrectionPrompt('原始依据', '```json\n'+original+'\n```', '在场时点与起止占位矛盾');
    const quoted = prompt.split('【被拒绝输出】')[1].split('\n保留正确内容')[0];
    expect(JSON.parse(quoted)).toEqual(payload);
    expect(quoted.length).toBeLessThan(original.length);
    expect(prompt).toContain('不得直接删正确的结束点');
    expect(prompt.indexOf('先解决空间矛盾')).toBeLessThan(prompt.indexOf('原始依据'));
    expect(prompt).toContain('允许重新选择符合策略的摄影机C候选');
    expect(prompt.split('在场时点与起止占位矛盾')).toHaveLength(2);
    expect(buildShotPlanningCorrectionPrompt('原始依据', '坏JSON\n原始内容', '格式错误')).toContain('坏JSON\n原始内容');
    expect(original).toContain('    ');
  });
  it('画外不等于不在场，不能靠换镜删除或重新生成人物占位', () => {
    const text = '第一集\n1-1 店铺 日 内\n出场人物：甲、乙\n△甲把杯子放在桌上。\n乙：先放着。\n△甲收回右手。';
    const facts = planningSources(text), layout = { geometryVersion: 2 as const, floorAreas: [{ id: 'floor', spaceId: 'room', x: 0, y: 0, width: 100, height: 100, note: '地面' }], spaces: [{ id: 'room', name: '店铺', sceneIds: ['ep-scene-1'] }], anchors: [], assumptions: [] };
    const mark = (name: string, site: string) => ({ name, presence: 'onsite', openingSiteId: site, endingSiteId: site, sourceIds: [facts[0].id], note: '在场' });
    const shots = [facts.slice(0, 1), facts.slice(1)].map(group => ({ ...response().shots[0], sourceIds: group.map(f => f.id), sourceLocations: group.map(f => ({ sourceId: f.id, sceneId: f.sceneId })), screenAction: '按本镜原文', openingSceneId: 'ep-scene-1', endSceneId: 'ep-scene-1', spatialRoute: { cameraSiteIds: ['site-10-10'], actors: [mark('甲', 'site-30-30'), mark('乙', 'site-70-30')], lookAtAnchorIds: [], note: '固定' } }));
    const parseCurrent = () => parseShotPlan(JSON.stringify({ shots }), text, director, '16:9', 'cloud', 'p', '2026-12-06', { scenes: [], spatialLayout: layout }, []);
    expect(() => parseCurrent()).not.toThrow();
    Object.assign(shots[1].spatialRoute.actors[1], { presence: 'absent', openingSiteId: undefined, endingSiteId: undefined, note: '只是拍不到他' });
    expect(() => parseCurrent()).toThrow('前镜仍在场');
    Object.assign(shots[0].spatialRoute.actors[1], { presence: 'absent', openingSiteId: undefined, endingSiteId: undefined });
    shots[1].spatialRoute.actors[1] = mark('乙', 'site-70-30');
    expect(() => parseCurrent()).toThrow('实际入场时点');
  });
  it('人物换点需当前镜头动作依据；编译候选不改台词动作事实', () => {
    const spatialLayout = { geometryVersion: 2 as const, floorAreas: [{ id: 'floor', spaceId: 'room', x: 0, y: 0, width: 100, height: 100, note: '设计地面' }], spaces: [{ id: 'room', name: '联合布景', sceneIds: ['ep-scene-1', 'ep-scene-2'] }], anchors: [], assumptions: [] };
    const body = response(), facts = planningSources(source);
    const shots = body.shots.map(s => ({ ...s, screenAction: '按原文行动', sourceLocations: s.sourceIds.map(sourceId => ({ sourceId, sceneId: s.openingSceneId })), spatialRoute: { cameraSiteIds: ['site-10-10'], lookAtAnchorIds: [], note: '固定', actors: ['甲', '乙'].map((name, i) => ({ name, presence: 'onsite', openingSiteId: i ? 'site-70-30' : 'site-30-30', endingSiteId: i ? 'site-70-30' : 'site-30-30', sourceIds: [s.sourceIds[0]], note: '原文在场', movementSourceIds: [] as string[] })) } }));
    const parseSpatial = () => parseShotPlan(JSON.stringify({ shots }), source, director, '16:9', 'cloud', 'occupancy', '2026-12-06', { spatialLayout, scenes: [] }, []);
    expect(parseSpatial().shots[0].spatialRoute?.cameraPath).toEqual([{ x: 10, y: 10 }]);
    shots[0].spatialRoute.actors[0].endingSiteId = 'site-35-30';
    expect(() => parseSpatial()).toThrow('本镜动作依据');
    shots[0].spatialRoute.actors[0].movementSourceIds = [facts.find(f => f.kind === 'dialogue')!.id];
    expect(() => parseSpatial()).toThrow('本镜动作依据');
    shots[0].spatialRoute.actors[0].endingSiteId = 'site-30-30';
    shots[0].spatialRoute.actors[0].movementSourceIds = [];
    const plan = parseSpatial(); plan.spatialApproval = sceneSpatialKey(spatialLayout);
    const ep = { ...videoEpisode(), interpretation: { ...videoEpisode().interpretation!, directorInterpretation: director } };
    const cards = materializeShotPlan(ep, plan, source, '16:9');
    expect(cards.flatMap(c => c.event.steps).join('')).toBe('甲取出钥匙，放在桌上。乙没有回答。甲拿起钥匙，走到门外。');
  });
  it('未批准布局禁止采纳，采纳后同版基准进入调度、复核与画面动作提示', () => {
    const spatialLayout = { spaces: [{ id: 'shop', name: '店铺', sceneIds: ['ep-scene-1'] }, { id: 'outside', name: '门口', sceneIds: ['ep-scene-2'] }], anchors: [], assumptions: ['共享场景尺寸为设计'] };
    const body = response(); body.shots.forEach(s => Object.assign(s, { screenAction: '按原文完成取物和对白', sourceLocations: s.sourceIds.map(sourceId => ({ sourceId, sceneId: s.openingSceneId })), spatialRoute: { cameraPath: [{ x: 20, y: 30 }], lookAtAnchorIds: [], note: '固定' } }));
    const plan = parseShotPlan(JSON.stringify(body), source, director, '16:9', 'cloud', 'spatial', '2026-12-06', { scenes: [], spatialLayout }, []);
    const episode = { ...videoEpisode(), interpretation: { ...videoEpisode().interpretation!, directorInterpretation: director } };
    expect(() => materializeShotPlan(episode, plan, source, '16:9')).toThrow('尚未核对');
    plan.spatialApproval = sceneSpatialKey(spatialLayout);
    const cards = materializeShotPlan(episode, plan, source, '16:9');
    expect(cards[0].planning?.spatialBinding).toBe(cards[1].planning?.spatialBinding);
    expect(describeShotBlocking(cards[0])).toContain('共享空间基准');
    expect(describeShotAction(cards[0])).toContain('共享空间基准');
    expect(buildDirectingDesignPrompt(source, cards)).toContain('共享场景尺寸为设计');
    expect(buildDirectingSourceReviewPrompt(source, cards)).toContain('共享场景尺寸为设计');
  });
  it('完整叙事决策影响规划输入，原文不变，禁止规则镜数与默认8/6秒', () => {
    const a = buildShotPlanningPrompt(source, director, '16:9');
    const b = buildShotPlanningPrompt(source, { ...director, rhythmDesign: { ...director.rhythmDesign!, overallPace: '压缩动作，延长沉默' } }, '16:9');
    expect(a).not.toBe(b); expect(a).toContain(JSON.stringify(director)); expect(a).toContain(source);
    expect(a).toContain('不要按动作行数');
    const hook = readFileSync('src/hooks/useDirectingDesign.ts', 'utf8');
    expect(hook).not.toContain('reuseDirectingSplitPlan'); expect(hook).not.toContain('buildDirecting(');
    expect(readFileSync('src/hooks/useInterpretFlow.ts', 'utf8')).toContain('const directing = ep.directing ?? []');
  });
  it('片段不是镜头：一个方案可合并，另一个可有更多镜头，源动作/对白与VO和字幕保持', () => {
    const plan = parse(), ep = { ...videoEpisode(), interpretation: { ...videoEpisode().interpretation!, directorInterpretation: director } };
    const cards = materializeShotPlan(ep, plan, source, '16:9');
    expect(cards).toHaveLength(2); expect(cards[0].base.estSeconds).toBe(7);
    expect(cards.flatMap(c => c.event.steps).join('')).toBe('甲取出钥匙，放在桌上。乙没有回答。甲拿起钥匙，走到门外。');
    expect(cards[1].acting.dialog).toEqual([{ speaker: '乙', line: '别走错门。', tone: 'VO' }]);
    expect(cards[1].scriptAnnotations?.subtitles).toEqual(['【字幕：未完待续】']);
    const expanded = response(); expanded.shots = expanded.shots.flatMap(shot => shot.sourceIds.map(id => ({ ...shot, sourceIds: [id] })));
    expect(parse(expanded).shots.length).toBeGreaterThan(plan.shots.length);
  });
  it.each(['missing', 'repeat', 'reverse', 'foreign'])('拒绝源片段错误：%s', mode => {
    const body = response();
    if (mode === 'missing') body.shots[0].sourceIds.pop();
    if (mode === 'repeat') body.shots[0].sourceIds.push(body.shots[0].sourceIds[0]);
    if (mode === 'reverse') body.shots[0].sourceIds.reverse();
    if (mode === 'foreign') body.shots[0].sourceIds[0] = 'invented';
    expect(() => parse(body)).toThrow('遗漏、重复或乱序');
  });
  it('拒绝无导演决策、假空间与跨场打包；允许从紧邻前场取物到本场', () => {
    expect(() => assertDirectorForPlanning()).toThrow('导演解读');
    const body = response(); body.shots[1].openingSceneId = 'unknown'; expect(() => parse(body)).toThrow('起终空间');
    body.shots[1].openingSceneId = 'ep-scene-1'; expect(parse(body).shots[1].openingSceneId).toBe('ep-scene-1');
    const mixed = response(); mixed.shots[0].sourceIds.push(mixed.shots[1].sourceIds.shift()!); expect(() => parse(mixed)).toThrow('跨越剧本场次');
  });
  it('原文/导演重点/画幅变化使候选失效，恢复时拒绝篡改或缺切镜依据', () => {
    const plan = parse();
    expect(() => assertShotPlanCurrent(plan, source + '\n', director, '16:9')).toThrow('已变化');
    expect(() => assertShotPlanCurrent(plan, source, { ...director, characterArc: [] }, '16:9')).toThrow('已变化');
    expect(() => assertShotPlanCurrent(plan, source, director, '9:16')).toThrow('已变化');
    plan.shots[0].cutReason = ''; expect(() => assertShotPlanCurrent(plan, source, director, '16:9')).toThrow();
  });
  it('相邻标题下的取物可留在前场同镜，物理空间映射不可遗漏或冒用远场', () => {
    const body = response();
    const pickup = body.shots[1].sourceIds.shift()!;
    body.shots[0].sourceIds.push(pickup);
    const shots = body.shots.map(s => ({ ...s, sourceLocations: s.sourceIds.map(sourceId => ({ sourceId, sceneId: s.openingSceneId })) }));
    expect(parseShotPlan(JSON.stringify({ shots }), source, director, '16:9', 'cloud', 'p', '2026-12-05').shots).toHaveLength(2);
    shots[0].sourceLocations.pop(); expect(() => parseShotPlan(JSON.stringify({ shots }), source, director, '16:9', 'cloud', 'p', '2026-12-05')).toThrow('未完整对应');
  });
  it('纯观察镜可引用已建立的状态，但不重复发生原文事件或凭空引用', () => {
    const body = response(), observer = { ...body.shots[0], sourceIds: [], observationRefs: [body.shots[0].sourceIds[0]] };
    body.shots.splice(1, 0, observer);
    expect(parse(body).shots).toHaveLength(3);
    observer.observationRefs = ['invented']; expect(() => parse(body)).toThrow('观察镜引用');
  });
});
