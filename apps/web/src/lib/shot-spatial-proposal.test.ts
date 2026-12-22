import { frameReferenceFixture } from './__fixtures__/frame-reference';
import { compileEndAxis, endAxisScope } from './end-axis-revision';
import { compileFixedAxis, fixedAxisScope } from './fixed-axis-revision';
import { shotReviewScopes, buildShotReviewPartPrompt, parseShotReviewPart, combineShotReviewParts } from './shot-review-parts';
import { shotReviewBatches, readShotReviewBatches, ShotReviewBatchRejected, buildShotReviewBatchPrompt, parseShotReviewBatch, combineShotReviewBatches, type ReviewBatch } from './shot-review-batches';
import { compileStrategyCamera } from './strategy-camera-intent';
import { compileStrategyNote, strategyNoteScope } from './strategy-note-revision';
import { bindStrategyLayout } from './strategy-layout-reference';
import type { OpeningView } from './shot-camera-contract';
import { strategyCameraWireFixture } from './__fixtures__/strategy-camera';
import { describe, expect, it, vi } from 'vitest';
import { buildBlockingProposalPrompt, parseBlockingProposal, parseFrameProposal, type ShotSpatialProposal } from './shot-spatial-proposal';
import { compileShotDetails, compilePreservedShotDetails } from './shot-plan-details';
import { assertShotPlanCurrent, parseShotPlan, planningSources } from './shot-planning';
import { createPlanningSession, generateReviewedShotPlan } from './shot-planning-runner';
import { semanticSiteCatalog } from './scene-site-catalog';
import { spatialSites } from './scene-occupancy';
import { shotActionClaims } from './shot-action-evidence';
import { spatialActorCandidates } from './shot-spatial-continuity';
import { assertScopedCameras, cameraRevisionScope, scopedCameraPrompt } from './scoped-camera-revision';
import type { DirectorInterpretation } from '@/types';
import type { ShootingStrategy } from '@/types/shot-planning';

const source = '第一集\n1-1 店内 日 内\n人物：甲\n△甲放下杯子。\n△甲走向门口。';
const director: DirectorInterpretation = { themeAndConflict: { theme: '离开', coreConflict: '归还' }, keySceneFocus: [{ scene: '1-1', directorIntent: '连续观察' }] };
function fixture(policy: 'semantic-v2' | 'semantic-v3' | 'semantic-v4' | 'semantic-v5' = 'semantic-v3', script = source) {
  const facts = planningSources(script), sceneIds = [...new Set(facts.map(f => f.sceneId))];
  const strategy: ShootingStrategy = { scenes: sceneIds.map(sceneId => ({ sceneId, viewpoint: '侧面观察', informationOrder: '放杯后离开', performanceRhythm: '自然连续', coverage: '两个不同观看位置', cutPolicy: '改变观察位置才切' })),
    coveragePlan: facts.map((f, i) => ({ sourceIds: [f.id], cutInReason: i ? '换视点跟随离开' : '建立', cameraStart: '西侧', cameraEnd: '西侧', route: '固定', occlusion: '手与人物可见' })),
    spatialLayout: { geometryVersion: 2, siteSelection: policy, spaces: [{ id: 'room', name: '店', sceneIds }], floorAreas: [{ id: 'floor', spaceId: 'room', x: 0, y: 0, width: 100, height: 100, note: '设计地面' }], anchors: [], assumptions: ['非实测'] } };
  const sites = semanticSiteCatalog(strategy.spatialLayout!, spatialSites(strategy.spatialLayout!));
  const actors = sites.filter(s => s.role === 'actor' && s.x > 60), cameras = sites.filter(s => s.role === 'camera' && s.x < 40);
  const blocking = { groups: facts.map((f, i) => ({ groupIndex: i + 1, openingSceneId: f.sceneId, endSceneId: f.sceneId, sourceLocations: [{ sourceId: f.id, sceneId: f.sceneId }],
    actors: [{ name: '甲', presence: 'onsite' as const, openingSiteId: actors[0].selectionId, endingSiteId: actors[i].selectionId, sourceIds: [f.id], movementSourceIds: i ? [f.id] : [], note: f.text }] })) };
  const framing = { groups: facts.map((_, i) => ({ groupIndex: i + 1, cameraSiteIds: [cameras[i].selectionId], lookAtAnchorIds: [], visibleCharacters: ['甲'], note: '西侧朝东观察', openingView: { direction: '东' as OpeningView['direction'], visibleCharacters: ['甲'] }, endingView: { direction: '东' as OpeningView['direction'], visibleCharacters: ['甲'] }, camera: { shotSize: '全景' as const, lens: '35mm', movement: '固定', composition: '甲入画。', cameraZone: '镜头朝东', movePurpose: '看清动作' } })) };
  const details = { groups: facts.map((f, i) => ({ groupIndex: i + 1, screenAction: f.text, narrativeBeat: '放杯后离开', purpose: '观察', audienceInfo: '交接结束', visualFocus: '手与人', durationSeconds: 18, timingReason: '连续真实动作18秒，不为容量裁短', timingPlan: { totalSeconds: 18, beats: [{ sourceIds: [f.id], startSeconds: 0, endSeconds: 18, reason: f.text }] } })) };
  return { strategy, blocking, framing, details };
}

function layoutResponse(f: ReturnType<typeof fixture>) {
  const { siteSelection: _selection, ...layout } = f.strategy.spatialLayout!;
  return JSON.stringify({ version: 'planning-layout-v1', spatialLayout: layout });
}
async function boundStrategy(f: ReturnType<typeof fixture>, wire = strategyCameraWireFixture(f.strategy, f.framing.groups)) {
  const { spatialLayout: _layout, ...fields } = wire;
  return JSON.stringify({ ...fields, layoutRef: (await bindStrategyLayout(f.strategy.spatialLayout!)).reference });
}

function scheduledDetails(details: ReturnType<typeof fixture>['details']) {
  return { version: 'source-schedule-v1', groups: details.groups.map(({ durationSeconds: _duration, timingReason: _reason, ...g }) => ({ ...g,
    timingPlan: { totalSeconds: g.timingPlan.totalSeconds, beats: g.timingPlan.beats.map(b => ({ sourceRange: [1, 1], startSeconds: b.startSeconds, endSeconds: b.endSeconds })) },
  })) };
}
function parsed(scheduled = false, policy: 'semantic-v2' | 'semantic-v3' | 'semantic-v4' | 'semantic-v5' = 'semantic-v3', script = source) {
  const f = fixture(policy, script), blocking = parseBlockingProposal(JSON.stringify(f.blocking), script, f.strategy), framing = parseFrameProposal(JSON.stringify(f.framing), f.strategy, blocking);
  const proposal: ShotSpatialProposal = { version: 1, blocking, framing };
  const compiled = compileShotDetails(JSON.stringify(scheduled ? scheduledDetails(f.details) : f.details), f.strategy, proposal);
  const plan = parseShotPlan(JSON.stringify(compiled), script, director, '16:9', 'test', 'id', '2026-12-07', f.strategy, [], proposal);
  return { ...f, proposal, plan };
}
function review(plan: ReturnType<typeof parsed>['plan'], script = source) {
  return { actionChecks: shotActionClaims(plan).map(c => ({ claimId: c.id, verdict: 'supported', sourceIds: c.allowedSourceIds.slice(0, 1), reason: '测试夹具，不是生产验收' })),
    shotChecks: plan.shots.map((s, i) => ({ shotIndex: i + 1, sourceQuote: planningSources(script)[i].text, openingSpace: '店内', endingSpace: '店内', expectedOpeningSceneId: s.openingSceneId, expectedEndSceneId: s.endSceneId, cameraFeasible: true, stateConsistent: true, cutJustified: true, firstAction: '按原文', stateContinuity: '按原文', cameraVisibility: '西侧', cutNecessity: '换视点' })),
    checks: ['facts', 'orientation', 'props', 'sound', 'visibility', 'strategy'].map(category => ({ category, passed: true, evidence: '测试夹具' })), issues: [] };
}

describe('分阶段人物与摄影提案', () => {
  it('固定光轴受限patch经正式链路，原人物/机位/数字/另一镜不变；未知不重发', async () => {
    const f = parsed(true);
    f.plan.strategy.cameraContract = 'camera-intent-v1';
    f.plan.strategy.coveragePlan!.forEach((g, i) => {
      const point = f.plan.shots[i].spatialRoute!.cameraPath[0];
      g.cameraIntent = { start: { ...point, direction: '东', visibleCharacters: ['甲'] }, end: { ...point, direction: '东', visibleCharacters: ['甲'] }, path: [point] };
      Object.assign(g, compileStrategyCamera(g.cameraIntent));
    });
    const feedback = '仅将第1镜改为固定光轴。保持共享布局不变。不挪人。';
    const patch = { version: 'fixed-axis-patch-v1', groupIndex: 1, textEdits: [{ field: 'camera.movement', before: '固定', after: '全程固定光轴朝东，不摇转、不移动' }] };
    const before = JSON.stringify(f.plan), changed = compileFixedAxis(JSON.stringify(patch), f.plan, 1);
    expect(compileFixedAxis('```json\n' + JSON.stringify(patch) + '\n```', f.plan, 1)).toEqual(changed);
    expect(JSON.stringify(f.plan)).toBe(before);
    expect(changed.strategy.coveragePlan![0].cameraIntent!.axisMode).toBe('fixed');
    const scenePatch = { version: 'fixed-axis-patch-v1', groupIndex: 1, textEdits: [{ field: 'scene.viewpoint', before: changed.strategy.scenes[0].viewpoint, after: '第1镜全程固定光轴观察；其他镜保留原拍法' }] };
    const sceneChanged = compileFixedAxis(JSON.stringify(scenePatch), changed, 1);
    expect(sceneChanged.strategy.scenes[0].viewpoint).toBe(scenePatch.textEdits[0].after);
    expect(sceneChanged.shots).toEqual(changed.shots);
    const missingScene = structuredClone(changed);
    missingScene.shots[0].sourceLocations = [];
    expect(() => compileFixedAxis(JSON.stringify(scenePatch), missingScene, 1)).toThrow('原文场次归属');
    expect(() => compileFixedAxis(JSON.stringify({ ...scenePatch, textEdits: [scenePatch.textEdits[0], scenePatch.textEdits[0]] }), changed, 1)).toThrow('重叠');
    expect(changed.shots[1]).toEqual(f.plan.shots[1]);
    expect(() => compileFixedAxis(JSON.stringify({ ...patch, direction: '南' }), f.plan, 1)).toThrow();
    expect(() => compileFixedAxis(JSON.stringify({ ...patch, groupIndex: 2 }), f.plan, 1)).toThrow('镜号');
    expect(() => compileFixedAxis(JSON.stringify({ ...patch, textEdits: [{ ...patch.textEdits[0], after: '固定机位，连续摇转跟随人物' }] }), f.plan, 1)).toThrow('矛盾');
    expect(() => fixedAxisScope(f.plan, feedback + '保持摄影机位不变。')).toThrow('冲突');
    const expected = parseShotPlan(JSON.stringify(compilePreservedShotDetails(changed, changed.spatialProposal!)), source, director, '16:9', 'test', 'fixed', '2026-12-10', changed.strategy, [], changed.spatialProposal);
    expect(() => parseShotPlan(JSON.stringify({ shots: expected.shots.map((s, i) => i ? s : { ...s, camera: { ...s.camera, movement: '机位固定，但光轴连续摇向门口' } }) }), source, director, '16:9', 'test', 'fixed', '2026-12-10', changed.strategy, [])).toThrow('固定光轴');
    const input = { source, director, ratio: '16:9', modelCode: 'test', id: 'fixed', createdAt: '2026-12-10', spatialReferences: [], previousPlan: f.plan, feedback };
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(patch)).mockResolvedValueOnce(JSON.stringify(review(expected)));
    const result = await generateReviewedShotPlan(input, read, createPlanningSession());
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[0][0]).toContain('你是固定光轴修订员');
    expect(result.shots).toEqual(expected.shots);
    expect(result.shots[0].spatialRoute!.actors).toEqual(f.plan.shots[0].spatialRoute!.actors);
    expect(result.shots[0].timingPlan).toEqual(f.plan.shots[0].timingPlan);
    const session = createPlanningSession(), unknown = vi.fn().mockRejectedValue(new Error('网络未知'));
    await expect(generateReviewedShotPlan(input, unknown, session)).rejects.toThrow('网络未知');
    await expect(generateReviewedShotPlan(input, unknown, session)).rejects.toThrow();
    expect(unknown).toHaveBeenCalledTimes(1);
  });
  it('长方案逐镜审阅保留全上下文，严格覆盖声明并合并真实失败；已返回轮复用、未知不重发', async () => {
    const f = parsed(true);
    f.plan.shots[0].camera.composition = Array.from({ length: 52 }, () => '固定构图。').join('');
    f.plan.spatialProposal!.framing.groups[0].camera.composition = f.plan.shots[0].camera.composition;
    expect(shotReviewScopes(f.plan)).toEqual([1, 2]);
    expect(shotReviewScopes(parsed(true).plan)).toEqual([undefined]);
    const sources = planningSources(source), whole = review(f.plan), claims = shotActionClaims(f.plan);
    const part = (shotIndex: number) => ({ version: 'review-rows-v1', actionRows: whole.actionChecks.flatMap((c, i) => claims[i].shotIndex === shotIndex
      ? [[i + 1, c.verdict, c.sourceIds.map(id => sources.findIndex(s => s.id === id) + 1), c.reason]] : []),
      shotChecks: whole.shotChecks.filter(c => c.shotIndex === shotIndex).map(c => ({ ...c, sourceId: f.plan.shots[shotIndex - 1].sourceIds[0] })), checks: whole.checks, issues: whole.issues });
    const one = part(1), two = part(2), parse = (p: typeof one, index: number) => parseShotReviewPart(JSON.stringify(p), source, f.plan, index);
    const first = parse(one, 1), second = parse(two, 2);
    const prompt = buildShotReviewPartPrompt(source, director, f.plan, 2);
    expect(prompt).toContain('review-scope-v1');
    expect(prompt).toContain(source);
    expect(prompt).toContain('只读上下文');
    expect(combineShotReviewParts([first, second], source, f.plan).actionChecks).toHaveLength(claims.length);
    expect(() => combineShotReviewParts([first], source, f.plan)).toThrow('未完成');
    expect(() => parse({ ...one, actionRows: one.actionRows.slice(1) }, 1)).toThrow('缺失');
    expect(() => parse({ ...one, actionRows: [...one.actionRows.slice(1), two.actionRows[0]] }, 1)).toThrow('越界');
    expect(() => parse({ ...one, actionRows: [...one.actionRows.slice(1), one.actionRows[1]] }, 1)).toThrow('重复');
    expect(() => parse({ ...one, shotChecks: two.shotChecks }, 1)).toThrow('镜号');
    expect(() => parse({ ...one, checks: whole.checks.slice(1) }, 1)).toThrow();
    const wrongReferences = structuredClone(one);
    wrongReferences.actionRows[0] = [1, 'supported', [2], 'Cannot borrow a future action'];
    expect(() => parse(wrongReferences, 1)).toThrow('不属于声明可用原文');
    wrongReferences.actionRows[0] = [1, 'inherited', [1], 'Current action is not inherited'];
    expect(() => parse(wrongReferences, 1)).toThrow('inherited仅可选前镜');
    wrongReferences.actionRows[0] = [1, 'supported', [], 'Missing source'];
    expect(() => parse(wrongReferences, 1)).toThrow('缺少原文依据');
    const failed = structuredClone(second);
    failed.checks.find(c => c.category === 'visibility')!.passed = false;
    failed.issues.push({ shotIndex: 2, category: 'visibility', description: 'S2取景仍需修改', sourceId: f.plan.shots[1].sourceIds[0], sourceQuote: '' });
    expect(combineShotReviewParts([first, failed], source, f.plan).checks.find(c => c.category === 'visibility')!.passed).toBe(false);
    const patch = { version: 'strategy-occlusion-patch-v1', groupIndex: 2, occlusion: f.plan.strategy.coveragePlan![1].occlusion };
    const input = { source, director, ratio: '16:9', modelCode: 'test', id: 'parts', createdAt: '2026-12-10', spatialReferences: [], previousPlan: f.plan, feedback: '仅修订第2镜的策略遮挡说明。保持共享布局不变。不挪人。' };
    const batches = shotReviewBatches(f.plan);
    expect(batches.every(b => b.claimIndexes.length <= 24)).toBe(true);
    expect(new Set(batches.flatMap(b => b.claimIndexes)).size).toBe(claims.length);
    expect(shotReviewScopes({ ...f.plan, shots: [f.plan.shots[0]] })).toEqual([1]);
    const batchPart = (batch: ReviewBatch) => ({ ...part(batch.shotIndex), actionRows: part(batch.shotIndex).actionRows.filter(row => batch.claimIndexes.includes(Number(row[0]))) });
    const returned = batches.map(batch => ({ batch, part: parseShotReviewBatch(JSON.stringify(batchPart(batch)), source, f.plan, batch) }));
    expect(combineShotReviewBatches(returned, source, f.plan).actionChecks).toHaveLength(claims.length);
    expect(() => combineShotReviewBatches(returned.slice(1), source, f.plan)).toThrow('缺失');
    expect(() => combineShotReviewBatches([returned[0], ...returned.slice(0, -1)], source, f.plan)).toThrow('重复');
    expect(() => buildShotReviewBatchPrompt(source, director, f.plan, { ...batches[0], claimIndexes: [999] })).toThrow('manifest');
    expect(() => parseShotReviewBatch(JSON.stringify(one), source, f.plan, batches[0])).toThrow('越界');
    const conflict = structuredClone(returned);
    conflict[1].part.shotChecks[0].expectedEndSceneId = 'ep-scene-conflict';
    expect(() => combineShotReviewBatches(conflict, source, f.plan)).toThrow('空间结论');
    const badQuote = structuredClone(batchPart(batches[0]));
    badQuote.shotChecks[0].sourceQuote = '不是原文';
    expect(() => parseShotReviewBatch(JSON.stringify(badQuote), source, f.plan, batches[0])).toThrow('引文');
    const rejected = structuredClone(returned);
    rejected[0].part.checks.find(c => c.category === 'visibility')!.passed = false;
    rejected[0].part.shotChecks[0].cameraFeasible = false;
    rejected[0].part.shotChecks[0].cameraVisibility = '需要调整机位以免遮挡';
    rejected[0].part.issues.push({ shotIndex: 1, category: 'visibility', description: '须调整', sourceId: f.plan.shots[0].sourceIds[0], sourceQuote: '' });
    expect(combineShotReviewBatches(rejected, source, f.plan).checks.find(c => c.category === 'visibility')!.passed).toBe(false);
    const answer = async (p: string) => {
      if (p.startsWith('你是策略说明修订员')) return JSON.stringify(patch);
      const manifest = JSON.parse(p.split('【声明输出批次review-batch-v1】')[1].split('\n')[0]) as ReviewBatch;
      return JSON.stringify(batchPart(manifest));
    };
    const read = vi.fn(answer).mockResolvedValueOnce(JSON.stringify(patch));
    const failedAnswer = { ...batchPart(batches[0]), checks: rejected[0].part.checks,
      shotChecks: rejected[0].part.shotChecks.map(c => ({ ...c, sourceQuote: c.sourceQuote || undefined })),
      issues: rejected[0].part.issues.map(c => ({ ...c, sourceQuote: c.sourceQuote || undefined })) };
    const failingRead = vi.fn(answer).mockResolvedValueOnce(JSON.stringify(patch))
      .mockResolvedValueOnce(JSON.stringify(failedAnswer));
    const failedSession = createPlanningSession();
    await expect(generateReviewedShotPlan(input, failingRead, failedSession)).rejects.toThrow('后续批次未提交');
    expect(failingRead).toHaveBeenCalledTimes(2);
    expect(failedSession.unknown.size).toBe(0);
    expect(failedSession.responses.size).toBe(2);
    const readAll = vi.fn(async (batch: ReviewBatch) => returned.find(r => JSON.stringify(r.batch) === JSON.stringify(batch))!.part);
    expect(await readShotReviewBatches(f.plan, readAll)).toEqual(returned);
    expect(readAll).toHaveBeenCalledTimes(batches.length);
    const unsupported = structuredClone(returned[0].part);
    unsupported.actionRows[0][1] = 'unsupported';
    const stopRead = vi.fn().mockResolvedValueOnce(unsupported);
    await expect(readShotReviewBatches(f.plan, stopRead)).rejects.toBeInstanceOf(ShotReviewBatchRejected);
    expect(stopRead).toHaveBeenCalledTimes(1);
    const unknownRead = vi.fn().mockRejectedValueOnce(new Error('提交未知'));
    await expect(readShotReviewBatches(f.plan, unknownRead)).rejects.toThrow('提交未知');
    expect(unknownRead).toHaveBeenCalledTimes(1);
    const completed = createPlanningSession();
    const result = await generateReviewedShotPlan(input, read, completed);
    expect(result.review!.actionChecks).toHaveLength(claims.length);
    await generateReviewedShotPlan(input, read, completed);
    expect(read).toHaveBeenCalledTimes(batches.length + 1);
    const badReferences = structuredClone(batchPart(batches[0]));
    badReferences.actionRows[0] = [1, 'supported', [2], 'Wrong group evidence'];
    const referenceRepair = vi.fn(answer).mockResolvedValueOnce(JSON.stringify(patch))
      .mockResolvedValueOnce(JSON.stringify(badReferences));
    const referenceSession = createPlanningSession();
    await generateReviewedShotPlan(input, referenceRepair, referenceSession);
    await generateReviewedShotPlan(input, referenceRepair, referenceSession);
    expect(referenceRepair).toHaveBeenCalledTimes(batches.length + 2);
    expect(referenceRepair.mock.calls[2][0]).toContain('不属于声明可用原文');
    const repaired = vi.fn(answer).mockResolvedValueOnce(JSON.stringify(patch)).mockResolvedValueOnce('{broken');
    const repairSession = createPlanningSession();
    await generateReviewedShotPlan(input, repaired, repairSession);
    await generateReviewedShotPlan(input, repaired, repairSession);
    expect(repaired).toHaveBeenCalledTimes(batches.length + 2);
    const twiceBad = vi.fn().mockResolvedValueOnce(JSON.stringify(patch)).mockResolvedValueOnce('{broken').mockResolvedValueOnce('{still-broken');
    const badSession = createPlanningSession();
    await expect(generateReviewedShotPlan(input, twiceBad, badSession)).rejects.toThrow();
    await expect(generateReviewedShotPlan(input, twiceBad, badSession)).rejects.toThrow();
    expect(twiceBad).toHaveBeenCalledTimes(3);
    const session = createPlanningSession(), interrupted = vi.fn().mockResolvedValueOnce(JSON.stringify(patch)).mockResolvedValueOnce(JSON.stringify(batchPart(batches[0]))).mockRejectedValueOnce(new Error('提交未知'));
    await expect(generateReviewedShotPlan(input, interrupted, session)).rejects.toThrow('提交未知');
    await expect(generateReviewedShotPlan(input, interrupted, session)).rejects.toThrow('未重复发送');
    expect(interrupted).toHaveBeenCalledTimes(3);
  });
  it('收尾光轴补丁联动结构与文字，保留原机位/人物/焦距/时间；拒绝多余字段与非唯一或重叠匹配', async () => {
    const f = parsed(true);
    f.plan.strategy.cameraContract = 'camera-intent-v1';
    f.plan.strategy.coveragePlan!.forEach((g, i) => {
      const point = f.plan.shots[i].spatialRoute!.cameraPath[0];
      g.cameraIntent = { start: { ...point, direction: '东', visibleCharacters: ['甲'] }, end: { ...point, direction: '东', visibleCharacters: ['甲'] }, path: [point] };
      Object.assign(g, compileStrategyCamera(g.cameraIntent));
    });
    const patch = { version: 'end-axis-patch-v1', groupIndex: 2, direction: '东偏北', textEdits: [
      { field: 'camera.movement', before: '固定', after: '固定机位，光轴从东连续摇向东偏北，收尾镜头朝东偏北' },
      { field: 'camera.cameraZone', before: '镜头朝东', after: '开拍镜头朝东，收尾镜头朝东偏北' },
      { field: 'frame.note', before: '西侧朝东观察', after: '西侧固定机位，开拍镜头朝东，收尾镜头朝东偏北' },
    ] };
    const before = JSON.stringify(f.plan), changed = compileEndAxis(JSON.stringify(patch), f.plan, 2);
    expect(JSON.stringify(f.plan)).toBe(before);
    expect(changed.strategy.coveragePlan![1].cameraIntent!.end.direction).toBe('东偏北');
    expect(changed.strategy.coveragePlan![1].cameraIntent!.path).toEqual(f.plan.strategy.coveragePlan![1].cameraIntent!.path);
    const expected = parseShotPlan(JSON.stringify(compilePreservedShotDetails(changed, changed.spatialProposal!)), source, director, '16:9', 'test', 'axis', '2026-12-10', changed.strategy, [], changed.spatialProposal);
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(patch)).mockResolvedValueOnce(JSON.stringify(review(expected)));
    const input = { source, director, ratio: '16:9', modelCode: 'test', id: 'axis', createdAt: '2026-12-10', spatialReferences: [], previousPlan: f.plan, feedback: '仅调整第2镜的收尾光轴。保持共享布局不变。不挪人。' };
    const result = await generateReviewedShotPlan(input, read, createPlanningSession());
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[0][0]).toContain('你是收尾光轴修订员');
    expect(read.mock.calls[1][0]).toContain('你是独立分镜审阅员');
    expect(result.shots).toEqual(expected.shots);
    expect(result.shots[0]).toEqual(f.plan.shots[0]);
    expect(result.shots[1].camera.lens).toBe(f.plan.shots[1].camera.lens);
    expect(result.shots[1].timingPlan).toEqual(f.plan.shots[1].timingPlan);
    expect(result.revision?.comparison?.changes.some(c => c.field === 'strategy.cameraIntents')).toBe(true);
    expect(() => compileEndAxis(JSON.stringify({ ...patch, path: [] }), f.plan, 2)).toThrow();
    expect(() => compileEndAxis(JSON.stringify(patch), f.plan, 1)).toThrow('镜号');
    expect(() => compileEndAxis(JSON.stringify({ ...patch, textEdits: [{ field: 'screenAction', before: '不存在', after: '新内容' }] }), f.plan, 2)).toThrow('唯一逐字');
    expect(() => compileEndAxis(JSON.stringify({ ...patch, textEdits: [patch.textEdits[0], patch.textEdits[0]] }), f.plan, 2)).toThrow('重叠');
    const sceneBase = structuredClone(changed);
    const sceneId = sceneBase.shots[1].sourceLocations![0].sceneId;
    const scene = sceneBase.strategy.scenes.find(s => s.sceneId === sceneId)!;
    sceneBase.strategy.scenes.push({ ...scene, sceneId: 'ending-only', viewpoint: '另一空间不改' });
    sceneBase.shots[1].endSceneId = 'ending-only';
    const scenePatch = { version: 'end-axis-patch-v1', groupIndex: 2, direction: '东偏北', textEdits: [
      { field: 'scene.viewpoint', before: scene.viewpoint, after: '本镜收尾朝东偏北，其他镜原拍法保留' },
      { field: 'scene.coverage', before: scene.coverage, after: '本镜同机位收尾朝东偏北' },
    ] };
    const synced = compileEndAxis(JSON.stringify(scenePatch), sceneBase, 2);
    expect(synced.shots).toEqual(sceneBase.shots);
    expect(synced.spatialProposal).toEqual(sceneBase.spatialProposal);
    expect(synced.strategy.spatialLayout).toEqual(sceneBase.strategy.spatialLayout);
    expect(synced.strategy.scenes.find(s => s.sceneId === sceneId)?.viewpoint).toBe(scenePatch.textEdits[0].after);
    expect(synced.strategy.scenes.find(s => s.sceneId === 'ending-only')?.viewpoint).toBe('另一空间不改');
    expect(scene.viewpoint).not.toBe(scenePatch.textEdits[0].after);
    const missing = structuredClone(sceneBase); missing.shots[1].sourceLocations = undefined;
    expect(() => compileEndAxis(JSON.stringify(scenePatch), missing, 2)).toThrow('原文场次归属');
    const multiple = structuredClone(sceneBase); multiple.shots[1].sourceIds.push('other-owned');
    multiple.shots[1].sourceLocations!.push({ sourceId: 'other-owned', sceneId: 'ending-only' });
    expect(() => compileEndAxis(JSON.stringify(scenePatch), multiple, 2)).toThrow('原文场次归属');
    expect(() => compileEndAxis(JSON.stringify({ ...scenePatch, textEdits: [scenePatch.textEdits[0], scenePatch.textEdits[0]] }), sceneBase, 2)).toThrow('重叠');
    expect(() => endAxisScope(f.plan, '仅调整第99镜的收尾光轴。')).toThrow('越界');
    expect(() => endAxisScope(f.plan, '仅调整第2镜的收尾光轴。保持摄影机位不变。')).toThrow('冲突');
    const session = createPlanningSession(), unknown = vi.fn().mockRejectedValue(new Error('提交未知'));
    await expect(generateReviewedShotPlan(input, unknown, session)).rejects.toThrow('提交未知');
    await expect(generateReviewedShotPlan(input, unknown, session)).rejects.toThrow('未重复发送');
    expect(unknown).toHaveBeenCalledTimes(1);
  });
  it('策略遮挡文字补丁只改声明组，严格拒绝混入字段和错误镜号', () => {
    const f = parsed(true), before = JSON.stringify(f.plan);
    const patch = { version: 'strategy-occlusion-patch-v1', groupIndex: 2, occlusion: '从侧面观察，手部遮挡待预演。' };
    const strategy = compileStrategyNote(JSON.stringify(patch), f.plan, 2);
    const expected = structuredClone(f.plan.strategy); expected.coveragePlan![1].occlusion = patch.occlusion;
    expect(strategy).toEqual(expected);
    expect(JSON.stringify(f.plan)).toBe(before);
    expect(() => compileStrategyNote(JSON.stringify({ ...patch, camera: {} }), f.plan, 2)).toThrow();
    expect(() => compileStrategyNote(JSON.stringify(patch), f.plan, 1)).toThrow('镜号');
    expect(() => strategyNoteScope(f.plan, '仅修订第99镜的策略遮挡说明。')).toThrow('越界');
    expect(() => strategyNoteScope(f.plan, '仅修订第2镜的策略。')).toThrow('格式');
  });
  it('策略说明修订仅调用补丁和审阅，旧摄影/人物/逐拍细化不重写；未知不重发', async () => {
    const f = parsed(true), input = { source, director, ratio: '16:9', modelCode: 'test', id: 'note', createdAt: '2026-12-09', spatialReferences: [], previousPlan: f.plan, feedback: '仅修订第2镜的策略遮挡说明。保持共享布局不变。保持摄影机位不变。不挪人。' };
    const patch = JSON.stringify({ version: 'strategy-occlusion-patch-v1', groupIndex: 2, occlusion: '从侧面观察，手部遮挡待预演。' });
    const expected = structuredClone(f.plan); expected.strategy.coveragePlan![1].occlusion = '从侧面观察，手部遮挡待预演。';
    const read = vi.fn().mockResolvedValueOnce(patch).mockResolvedValueOnce(JSON.stringify(review(expected)));
    const plan = await generateReviewedShotPlan(input, read, createPlanningSession());
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[0][0]).toContain('你是策略遮挡说明修订员');
    expect(read.mock.calls[1][0]).toContain('你是独立分镜审阅员');
    expect(plan.shots).toEqual(f.plan.shots);
    expect(plan.spatialProposal).toEqual(f.plan.spatialProposal);
    expect(plan.strategy).toEqual(expected.strategy);
    expect(plan.revision?.comparison?.changes.some(c => c.field === 'strategy.coverageOcclusion')).toBe(true);
    const session = createPlanningSession(), unknown = vi.fn().mockRejectedValue(new Error('提交未知'));
    await expect(generateReviewedShotPlan(input, unknown, session)).rejects.toThrow('提交未知');
    await expect(generateReviewedShotPlan(input, unknown, session)).rejects.toThrow('未重复发送');
    expect(unknown).toHaveBeenCalledTimes(1);
  });
  it.each(['frame', 'strategy'])('送审前拒绝%s的可辨强断言，退回实际拥有字段的阶段且未知不重发', async owner => {
    const f = fixture('semantic-v5');
    if (owner === 'frame') f.framing.groups[0].note = '交接手部全程可读。';
    else f.strategy.coveragePlan![0].occlusion = '交接手部全程可读。';
    const input = { source, director, ratio: '16:9', modelCode: 'test', id: 'id', createdAt: '2026-12-09', spatialReferences: [] };
    const read = vi.fn().mockResolvedValueOnce(layoutResponse(f)).mockResolvedValueOnce(await boundStrategy(f)).mockResolvedValueOnce(JSON.stringify(f.blocking))
      .mockResolvedValueOnce(await frameReferenceFixture(source, f.strategy, f.blocking, f.framing)).mockResolvedValueOnce(JSON.stringify(scheduledDetails(f.details)));
    const session = createPlanningSession();
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('可辨性强断言');
    expect(read).toHaveBeenCalledTimes(5);
    expect([...session.rejected.keys()].some(p => p.startsWith(owner === 'frame' ? '你是摄影机位规划员' : '你是短剧场景导演'))).toBe(true);
    read.mockRejectedValueOnce(new Error('测试修订提交未知'));
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('提交未知');
    expect(read.mock.calls[5][0]).toContain(owner === 'frame' ? '你是摄影机位规划员' : '你是短剧场景导演');
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('未重复发送');
    expect(read).toHaveBeenCalledTimes(6);
  });
  it('明确保持布局的新策略只引用本轮快照，混写在人物收费前拒绝；未知继续不重发', async () => {
    const f = parsed(true), binding = await bindStrategyLayout(f.plan.strategy.spatialLayout!);
    const full = strategyCameraWireFixture(f.strategy, f.framing.groups);
    const { spatialLayout: _layout, ...fields } = full;
    const payload = JSON.stringify({ ...fields, layoutRef: binding.reference });
    const input = { source, director, ratio: '16:9', modelCode: 'test', id: 'reuse', createdAt: '2026-12-08', spatialReferences: [], previousPlan: f.plan, feedback: '保持共享布局不变。不挪人。重新设计摄影。' };
    const wrong = vi.fn().mockResolvedValue(JSON.stringify({ ...full, layoutRef: binding.reference }));
    await expect(generateReviewedShotPlan(input, wrong, createPlanningSession())).rejects.toThrow('混写spatialLayout');
    expect(wrong).toHaveBeenCalledTimes(1);
    const session = createPlanningSession(), read = vi.fn().mockResolvedValueOnce(payload).mockRejectedValueOnce(new Error('人物提交未知'));
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('人物提交未知');
    expect(read.mock.calls[0][0]).toContain('layout-ref-v1');
    expect([...session.responses.values()]).toContain(payload);
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('未知');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('策略端点背面在摄影收费前退回策略；保留人物响应且未知修订不重发', async () => {
    const f = fixture('semantic-v5'), wire = strategyCameraWireFixture(f.strategy, f.framing.groups);
    wire.coveragePlan![0].cameraIntent.start.direction = '西';
    const strategyResponse = await boundStrategy(f, wire), blockingResponse = JSON.stringify(f.blocking);
    const read = vi.fn().mockResolvedValueOnce(layoutResponse(f)).mockResolvedValueOnce(strategyResponse).mockResolvedValueOnce(blockingResponse);
    const session = createPlanningSession();
    const input = { source, director, ratio: '16:9', modelCode: 'test', id: 'preflight', createdAt: '2026-12-08', spatialReferences: [] };
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('策略机位与人物起止占位前置核对未通过');
    expect(read).toHaveBeenCalledTimes(3);
    expect([...session.responses.values()]).toContain(blockingResponse);
    expect([...session.rejected.keys()]).toEqual([expect.stringContaining('你是短剧场景导演')]);
    expect([...session.rejected.values()][0].reason).toContain('forward=');
    expect(strategyResponse).toBe(await boundStrategy(f, wire));
    read.mockRejectedValueOnce(new Error('修订提交未知'));
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('修订提交未知');
    expect(read.mock.calls[3][0]).toContain('逐人候选起止依据');
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('未知');
    expect(read).toHaveBeenCalledTimes(4);
  });

  it('只反转结束方向不能掩盖固定机位位于演员起止连线内部，侧机位可继续校验', () => {
    const f = fixture('semantic-v3', '第一集\n1-1 店内 日 内\n人物：甲\n△甲走向门口。');
    f.strategy.spatialLayout!.siteSelection = undefined; // Classic safe lattice remains supported.
    const actor = f.blocking.groups[0].actors[0];
    actor.openingSiteId = 'site-50-45'; actor.endingSiteId = 'site-50-15'; actor.movementSourceIds = actor.sourceIds;
    const g = f.framing.groups[0]; g.cameraSiteIds = ['site-50-40']; g.camera.movement = '固定机位连续摇转';
    g.camera.cameraZone = '镜头朝北；收尾镜头朝南';
    const frame = { ...g, openingView: { direction: '北', visibleCharacters: ['甲'] }, endingView: { direction: '南', visibleCharacters: ['甲'] } };
    const before = JSON.stringify(frame);
    expect(() => parseFrameProposal(JSON.stringify({ groups: [frame] }), f.strategy, f.blocking, true)).toThrow('固定机位位于人物起止连线内部');
    expect(JSON.stringify(frame)).toBe(before);
    frame.cameraSiteIds = ['site-45-40']; frame.openingView.direction = '东'; frame.endingView.direction = '东'; frame.camera.cameraZone = '镜头朝东；收尾镜头朝东';
    expect(() => parseFrameProposal(JSON.stringify({ groups: [frame] }), f.strategy, f.blocking, true)).not.toThrow();
  });
  it('仅改焦距不能新增、删除或改变端点方向/入画职责；修订提示保留端点依据', async () => {
    const f = parsed(true), plan = f.plan;
    plan.spatialProposal!.framing.groups.forEach(g => {
      g.openingView = { direction: '东', visibleCharacters: ['甲'] };
      g.endingView = { direction: '东', visibleCharacters: ['甲'] };
    });
    const feedback = '仅修改第2镜的焦距。', scope = cameraRevisionScope(plan, feedback);
    const snapshots = plan.shots.map((s, i) => ({ camera: { ...s.camera }, cameraPath: s.spatialRoute!.cameraPath, frameNote: s.spatialRoute!.note,
      lookAtAnchorIds: s.spatialRoute!.lookAtAnchorIds, visibleCharacters: plan.spatialProposal!.framing.groups[i].visibleCharacters,
      openingView: plan.spatialProposal!.framing.groups[i].openingView, endingView: plan.spatialProposal!.framing.groups[i].endingView }));
    snapshots[1].camera.lens = '28mm';
    expect(() => assertScopedCameras(plan, snapshots, scope)).not.toThrow();
    const changed = structuredClone(snapshots); changed[1].endingView!.direction = '东北';
    expect(() => assertScopedCameras(plan, changed, scope)).toThrow('endingView');
    delete changed[1].endingView;
    expect(() => assertScopedCameras(plan, changed, scope)).toThrow('endingView');
    const hidden = structuredClone(snapshots); hidden[0].openingView!.visibleCharacters = [];
    expect(() => assertScopedCameras(plan, hidden, scope)).toThrow('openingView');
    expect(scopedCameraPrompt(plan, scope)).toContain('"endingView":{"direction":"东"');
    const response = structuredClone(plan.spatialProposal!.framing); response.groups[1].camera.lens = '28mm'; response.groups[1].endingView!.direction = '东北';
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(response));
    await expect(generateReviewedShotPlan({ source, director, ratio: '16:9', modelCode: 'test', id: 'scope-endpoint', createdAt: '2026-12-08', spatialReferences: [], previousPlan: plan, feedback }, read, createPlanningSession())).rejects.toThrow('endingView');
    expect(read).toHaveBeenCalledTimes(1);
  });
  it('摄影解析拒绝收尾方向与实际文字矛盾，不能等到收费独立审阅才发现', () => {
    const f = fixture();
    const next = { groups: f.framing.groups.map(g => ({ ...g, openingView: { direction: '东', visibleCharacters: ['甲'] }, endingView: { direction: '东', visibleCharacters: ['甲'] } })) };
    next.groups[0].camera.movement = '固定机位连续摇转';
    next.groups[0].camera.cameraZone = '镜头朝东；收尾镜头朝东北';
    const before = JSON.stringify(next);
    expect(() => parseFrameProposal(before, f.strategy, f.blocking, true)).toThrow('endingView.东');
    expect(JSON.stringify(next)).toBe(before);
    next.groups[0].camera.cameraZone = '镜头朝东；收尾镜头朝东';
    expect(() => parseFrameProposal(JSON.stringify(next), f.strategy, f.blocking, true)).not.toThrow();
  });
  it('固定位置的摇转必须准确表达，不能只填固定并让文字偷偷转光轴', () => {
    const f = fixture(); f.framing.groups[0].camera.cameraZone = '镜头朝东，收尾镜头朝东北'; f.framing.groups[0].note = '固定位置连续摇转';
    expect(() => parseFrameProposal(JSON.stringify(f.framing), f.strategy, f.blocking, true)).toThrow('位置固定不等于光轴固定');
    f.framing.groups[0].camera.cameraZone = '镜头朝东';
    f.framing.groups[0].note = '固定位置，不摇转，不作横摇，没有任何纵摇';
    expect(() => parseFrameProposal(JSON.stringify(f.framing), f.strategy, f.blocking, true)).not.toThrow();
    f.framing.groups[0].note = '不移动但连续摇转';
    expect(() => parseFrameProposal(JSON.stringify(f.framing), f.strategy, f.blocking, true)).toThrow('位置固定不等于光轴固定');
  });
  it('长冲突报告不误走成功groups解析，混合成功/冲突仍拒绝且保留原文', () => {
    const f = fixture(), reason = '须核对起止光轴，不据程序未证明就断言不可拍。'.repeat(50);
    const conflict = JSON.stringify({ status: 'strategy_conflict', groupIndex: 1, reason });
    expect(() => parseFrameProposal(conflict, f.strategy, f.blocking)).toThrow('摄影提案报告策略不可执行');
    expect(() => parseFrameProposal(JSON.stringify({ status: 'strategy_conflict', groupIndex: 1, reason, groups: f.framing.groups }), f.strategy, f.blocking)).toThrow('冲突报告字段');
    expect(() => parseFrameProposal(JSON.stringify({ status: 'strategy_conflict', groupIndex: 1, reason: 'x'.repeat(4001) }), f.strategy, f.blocking)).toThrow('不按成功groups解析');
  });
  it('新摇转须声明开拍光轴，旧提案兼容读取但不能冒充新协议', () => {
    const f = fixture(); f.framing.groups[0].camera.movement = '固定机位连续摇转';
    const legacy = structuredClone(f.framing);
    for (const g of legacy.groups) { Reflect.deleteProperty(g, 'openingView'); Reflect.deleteProperty(g, 'endingView'); }
    const content = JSON.stringify(legacy);
    expect(() => parseFrameProposal(content, f.strategy, f.blocking)).not.toThrow();
    expect(() => parseFrameProposal(content, f.strategy, f.blocking, true)).toThrow('openingView');
    const next = { groups: f.framing.groups.map(g => ({ ...g, openingView: { direction: '东', visibleCharacters: ['甲'] }, endingView: { direction: '东', visibleCharacters: ['甲'] } })) };
    expect(() => parseFrameProposal(JSON.stringify({ groups: next.groups.map(({ endingView: _ending, ...g }) => g) }), f.strategy, f.blocking, true)).toThrow('endingView');
    expect(() => parseFrameProposal(JSON.stringify(next), f.strategy, f.blocking, true)).not.toThrow();
    const wrongEnd = structuredClone(next); wrongEnd.groups[0].endingView.direction = '西';
    expect(() => parseFrameProposal(JSON.stringify(wrongEnd), f.strategy, f.blocking, true)).toThrow('收尾时点');
    next.groups[0].openingView.direction = '西';
    expect(() => parseFrameProposal(JSON.stringify(next), f.strategy, f.blocking, true)).toThrow('开拍时点');
    next.groups[0].openingView.visibleCharacters = [];
    expect(() => parseFrameProposal(JSON.stringify(next), f.strategy, f.blocking, true)).toThrow('cameraZone唯一光轴');
  });
  it('合法C编号仍拒绝偏离策略明确坐标，旧地标文字不被猜成数字', () => {
    const f = parsed(true), path = f.plan.shots[0].spatialRoute!.cameraPath, original = JSON.stringify(f.framing);
    f.strategy.coveragePlan![0].cameraStart = `取坐标x=${path[0].x + 5},y=${path[0].y}`;
    expect(() => parseFrameProposal(original, f.strategy, f.blocking)).toThrow('策略明确机位坐标');
    f.strategy.coveragePlan![0].cameraStart = `取坐标x=${path[0].x},y=${path[0].y}`;
    expect(() => parseFrameProposal(original, f.strategy, f.blocking)).not.toThrow();
    expect(JSON.stringify(f.framing)).toBe(original);
  });
  it('完整修订策略接收无编号坐标表与历史坐标，原方案C编号和占位不被改写', async () => {
    const f = parsed(true);
    f.plan.strategy!.coveragePlan![0].cameraStart = f.framing.groups[0].cameraSiteIds[0];
    const original = JSON.stringify(f.plan);
    const read = vi.fn().mockRejectedValueOnce(new Error('测试策略请求未知'));
    const input = { source, director, ratio: '16:9', modelCode: 'test', id: 'next', createdAt: '2026-12-08', spatialReferences: [], previousPlan: f.plan,
      feedback: '保持共享布局不变。不挪人。重新设计摄影。' };
    await expect(generateReviewedShotPlan(input, read, createPlanningSession())).rejects.toThrow('未知');
    const prompt = read.mock.calls[0][0];
    const historical = JSON.parse(prompt.split('【上版策略的只读坐标对照，历史C按原目录展开，完整原响应保留】')[1].split('\n')[0]);
    expect(historical.coveragePlan[0].cameraStart).toMatch(/^历史机位坐标/);
    const current = JSON.parse(prompt.split('【本轮共享布局生成的无编号机位表】')[1].split('\n')[0]);
    expect(current[0]).toHaveProperty('position');
    expect(current[0]).toHaveProperty('nextPositions');
    expect(prompt).not.toMatch(/"id":"C\d+"/);
    const evidence = JSON.parse(prompt.split('【本轮机位程序设施方位，改布局后须重算，非可拍证明】')[1].split('\n')[0]);
    expect(evidence.version).toBe('strategy-site-table-v1');
    expect(evidence.sites.map((s: { position: [number, number] }) => ({ x: s.position[0], y: s.position[1] }))).toEqual(current.map((s: { position: { x: number; y: number } }) => s.position));
    expect(JSON.stringify(f.plan)).toBe(original);
    expect(read).toHaveBeenCalledTimes(1);
  });
  it('审阅起止空间错误退回人物阶段，继续不重做策略且未知人物请求不重发', async () => {
    const script = '第一集\n1-1 店内 日 内\n人物：甲\n△甲推门走到门外。\n1-2 门外 日 外\n人物：甲\n△甲走向路口。';
    const f = parsed(true, 'semantic-v5', script), r = review(f.plan, script);
    r.shotChecks[0].expectedEndSceneId = 'ep-scene-2';
    r.shotChecks[0].endingSpace = '原文移动收尾在另一空间，须核对人物提案';
    const input = { source: script, director, ratio: '16:9', modelCode: 'test', id: 'id', createdAt: '2026-12-07', spatialReferences: [] };
    const read = vi.fn().mockResolvedValueOnce(layoutResponse(f)).mockResolvedValueOnce(await boundStrategy(f)).mockResolvedValueOnce(JSON.stringify(f.blocking))
      .mockResolvedValueOnce(await frameReferenceFixture(script, f.strategy, f.blocking, f.framing)).mockResolvedValueOnce(JSON.stringify(scheduledDetails(f.details))).mockResolvedValueOnce(JSON.stringify(r));
    const session = createPlanningSession();
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('首末动作实际空间');
    expect(read.mock.calls[5][0]).toContain('sourceLocations只登记动作开始地');
    expect(read.mock.calls[5][0]).toContain('若实际镜头选择留在门厅看送别');
    const rejection = [...session.rejected.entries()].find(([p]) => p.startsWith('你是人物站位规划员'));
    expect(rejection?.[1].reason).toContain('起止空间差异须回到人物阶段');
    expect(rejection?.[1].content).toBe(JSON.stringify(f.proposal.blocking));
    expect([...session.rejected.keys()].some(p => p.startsWith('你是短剧场景导演'))).toBe(false);
    read.mockRejectedValueOnce(new Error('测试人物修订未知'));
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('未知');
    expect(read.mock.calls[6][0]).toContain('你是人物站位规划员');
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('未重复发送');
    expect(read).toHaveBeenCalledTimes(7);
  });
  it('跨门动作的开始空间与目的地分离，按组给出合法引用且不补齐模型引用', () => {
    const { strategy } = fixture();
    const crossing = '第一集\n1-1 门厅 夜 内\n人物：甲\n△甲推门走到门外。\n1-2 门外 夜 外\n人物：甲\n△甲取出手机。';
    const facts = planningSources(crossing);
    strategy.coveragePlan = facts.map(f => ({ sourceIds: [f.id], cutInReason: '换观看重点', cameraStart: '固定', cameraEnd: '固定', route: '固定', occlusion: '待核对' }));
    const prompt = buildBlockingProposalPrompt(crossing, strategy);
    const groups = JSON.parse(prompt.split('【逐组事件开始空间目录，只能引用本组事件；前组在场依据另按继承规则核对】')[1]);
    expect(groups).toEqual([
      { groupIndex: 1, sources: [{ sourceId: facts[0].id, scriptSceneId: 'ep-scene-1', allowedStartSceneIds: ['ep-scene-1'], kind: 'action', text: facts[0].text }] },
      { groupIndex: 2, sources: [{ sourceId: facts[1].id, scriptSceneId: 'ep-scene-2', allowedStartSceneIds: ['ep-scene-2', 'ep-scene-1'], kind: 'action', text: facts[1].text }] },
    ]);
    expect(prompt).toContain('每个事件只登记开始位置，不登记目的地');
    expect(prompt).toContain('所有sourceLocations仍须由你完整输出，程序不补齐引用');
  });
  it('越组原文归属返回定位诊断，保留原响应且不自动删改', () => {
    const f = fixture(), original = structuredClone(f.blocking);
    f.blocking.groups[0].sourceLocations.push(...f.blocking.groups[1].sourceLocations);
    expect(() => parseBlockingProposal(JSON.stringify(f.blocking), source, f.strategy)).toThrow(`覆盖组1：应有1条，实际2条；缺少[]；越组或未知["${original.groups[1].sourceLocations[0].sourceId}"]`);
    expect(f.blocking.groups[0].sourceLocations).toHaveLength(2);
    f.blocking.groups[0].sourceLocations = [];
    expect(() => parseBlockingProposal(JSON.stringify(f.blocking), source, f.strategy)).toThrow(`缺少["${original.groups[0].sourceLocations[0].sourceId}"]`);
    f.blocking.groups[0].sourceLocations = [...original.groups[0].sourceLocations, ...original.groups[0].sourceLocations];
    expect(() => parseBlockingProposal(JSON.stringify(f.blocking), source, f.strategy)).toThrow('须严格同序且不重复');
    f.blocking.groups[0].sourceLocations = structuredClone(original.groups[0].sourceLocations);
    f.blocking.groups[0].sourceLocations[0].sceneId = 'ep-scene-99';
    expect(() => parseBlockingProposal(JSON.stringify(f.blocking), source, f.strategy)).toThrow('跨门移动的收尾场次用endSceneId单独表达');
  });
  it.each(['semantic-v2', 'semantic-v3'] as const)('局部焦距修订保持%s目录，拦其他镜漂移且继续仅修摄影', async policy => {
    const f = parsed(true, policy), input = { source, director, ratio: '16:9', modelCode: 'test', id: 'next', createdAt: '2026-12-07', spatialReferences: [], previousPlan: f.plan, feedback: '仅修改第2镜的焦距。' };
    const wrong = structuredClone(f.framing); wrong.groups[0].camera.lens = '85mm'; wrong.groups[1].camera.lens = '28mm';
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(wrong));
    const session = createPlanningSession();
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('未允许变化');
    expect(read).toHaveBeenCalledTimes(1);
    expect([...session.rejected.keys()].every(p => p.startsWith('你是摄影机位规划员'))).toBe(true);
    const corrected = structuredClone(f.framing); corrected.groups[1].camera.lens = '28mm';
    const reviewedPlan = structuredClone(f.plan); reviewedPlan.shots[1].camera.lens = '28mm';
    read.mockResolvedValueOnce(JSON.stringify(corrected)).mockResolvedValueOnce(JSON.stringify(review(reviewedPlan)));
    const result = await generateReviewedShotPlan(input, read, session);
    expect(read).toHaveBeenCalledTimes(3);
    expect(read.mock.calls[1][0]).toContain('camera.lens');
    expect(result.shots[0].camera).toEqual(f.plan.shots[0].camera);
    expect(result.shots[1].camera.lens).toBe('28mm');
    expect(result.strategy?.spatialLayout?.siteSelection).toBe(policy);
    expect(result.shots.map(s => s.spatialRoute?.cameraPath)).toEqual(f.plan.shots.map(s => s.spatialRoute?.cameraPath));
    expect(read.mock.calls.some(([prompt]) => prompt.includes('你是分镜画面细化导演'))).toBe(false);
    expect(result.shots.map(({ camera: _camera, ...rest }) => rest)).toEqual(f.plan.shots.map(({ camera: _camera, ...rest }) => rest));
    const invalid = vi.fn();
    await expect(generateReviewedShotPlan({ ...input, feedback: '仅修改第99镜的焦距' }, invalid, createPlanningSession())).rejects.toThrow('越界');
    expect(invalid).not.toHaveBeenCalled();
  });
  it('仅改摄影缺少旧逐拍时间时在收费前拒绝，不补新时间表', async () => {
    const f = parsed(true);
    f.plan.shots[0].timingPlan = undefined;
    const read = vi.fn();
    await expect(generateReviewedShotPlan({ source, director, ratio: '16:9', modelCode: 'test', id: 'next', createdAt: '2026-12-07', spatialReferences: [], previousPlan: f.plan, feedback: '仅修改第1镜的构图。' }, read, createPlanningSession())).rejects.toThrow('缺少原文节拍估时');
    expect(read).not.toHaveBeenCalled();
  });
  it.each(['unsupported', 'supported', 'staging'] as const)('用途说明新增转身，%s仍退回摄影，正确策略人物阶段不重复收费', async verdict => {
    const f = parsed(false, 'semantic-v5');
    f.framing.groups[0].camera.movePurpose = '甲转身后放杯。';
    f.plan.shots[0].camera.movePurpose = '甲转身后放杯。';
    const r = review(f.plan);
    const check = r.actionChecks.find(c => c.claimId === 'shots.0.camera.movePurpose:1')!;
    check.verdict = verdict; if (verdict !== 'supported') check.sourceIds = []; check.reason = '原文没有甲转身';
    const read = vi.fn().mockResolvedValueOnce(layoutResponse(f)).mockResolvedValueOnce(await boundStrategy(f)).mockResolvedValueOnce(JSON.stringify(f.blocking))
      .mockResolvedValueOnce(await frameReferenceFixture(source, f.strategy, f.blocking, f.framing)).mockResolvedValueOnce(JSON.stringify(scheduledDetails(f.details))).mockResolvedValueOnce(JSON.stringify(r));
    const session = createPlanningSession(), input = { source, director, ratio: '16:9', modelCode: 'test', id: 'id', createdAt: '2026-12-07', spatialReferences: [] };
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow(/镜头方案.*复核未通过/);
    expect([...session.rejected.keys()].some(p => p.startsWith('你是摄影机位规划员'))).toBe(true);
    expect([...session.rejected.keys()].some(p => p.startsWith('你是短剧场景导演') || p.startsWith('你是人物站位规划员'))).toBe(false);
    read.mockRejectedValueOnce(new Error('测试摄影提交未知'));
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('未知');
    expect(read.mock.calls[6][0]).toContain('你是摄影机位规划员');
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('未重复发送');
    expect(read).toHaveBeenCalledTimes(7);
  });
  it.each(['actor', 'details'] as const)('继承判定掩盖新增动作时，%s问题只退回拥有字段的阶段', async owner => {
    const f = parsed(true, 'semantic-v5'), text = '甲转身后走向门口。';
    if (owner === 'actor') {
      f.blocking.groups[1].actors[0].note = text;
      f.plan.shots[1].spatialRoute!.actors[0].note = text;
    } else {
      f.details.groups[1].screenAction = text;
      f.plan.shots[1].screenAction = text;
    }
    const r = review(f.plan), field = owner === 'actor' ? 'shots.1.actors.0.note' : 'shots.1.screenAction';
    const check = r.actionChecks.find(c => c.claimId === `${field}:1`)!;
    check.verdict = 'inherited'; check.sourceIds = f.plan.shots[0].sourceIds; check.reason = '测试：错误地将新转身当作前镜持续状态';
    const read = vi.fn().mockResolvedValueOnce(layoutResponse(f)).mockResolvedValueOnce(await boundStrategy(f)).mockResolvedValueOnce(JSON.stringify(f.blocking))
      .mockResolvedValueOnce(await frameReferenceFixture(source, f.strategy, f.blocking, f.framing)).mockResolvedValueOnce(JSON.stringify(scheduledDetails(f.details))).mockResolvedValueOnce(JSON.stringify(r));
    const original = JSON.stringify(f), session = createPlanningSession();
    await expect(generateReviewedShotPlan({ source, director, ratio: '16:9', modelCode: 'test', id: 'id', createdAt: '2026-12-07', spatialReferences: [] }, read, session)).rejects.toThrow('明确人物动作变化');
    expect([...session.rejected.keys()].some(p => p.startsWith('你是人物站位规划员'))).toBe(owner === 'actor');
    expect([...session.rejected.keys()].some(p => p.startsWith('你是摄影机位规划员') || p.startsWith('你是短剧场景导演'))).toBe(false);
    expect(read).toHaveBeenCalledTimes(6);
    expect(JSON.stringify(f)).toBe(original);
    expect(session.unknown.size).toBe(0);
  });
  it('正式新输出不接受旧估时字段，原文/机位不变且总时长单源编译', () => {
    const f = parsed(), wire = scheduledDetails(f.details);
    const compiled = compileShotDetails(JSON.stringify(wire), f.strategy, f.proposal, true);
    expect(compiled.shots.map(s => s.durationSeconds)).toEqual([18, 18]);
    expect(compiled.shots[0].screenAction).toBe(f.details.groups[0].screenAction);
    expect(compiled.shots[0].camera).toEqual(f.plan.shots[0].camera);
    expect(() => compileShotDetails(JSON.stringify(f.details), f.strategy, f.proposal, true)).toThrow('source-schedule-v1');
    expect(() => compileShotDetails(JSON.stringify({ ...wire, groups: wire.groups.map(g => ({ ...g, durationSeconds: 15 })) }), f.strategy, f.proposal, true)).toThrow();
    expect(() => compileShotDetails(JSON.stringify({ ...wire, version: 'wrong' }), f.strategy, f.proposal)).toThrow();
  });
  it('新细化原文范围与旧ID契约编译为同源镜头，混用字段或漏范围不能自动恢复', () => {
    const f = parsed();
    const ranged = { groups: f.details.groups.map(g => ({ ...g, timingPlan: { totalSeconds: g.durationSeconds,
      beats: [{ sourceRange: [1, 1], startSeconds: 0, endSeconds: g.durationSeconds, reason: g.timingPlan.beats[0].reason }] } })) };
    expect(compileShotDetails(JSON.stringify(ranged), f.strategy, f.proposal)).toEqual(compileShotDetails(JSON.stringify(f.details), f.strategy, f.proposal));
    ranged.groups[0].timingPlan.beats[0].sourceRange = [2, 2];
    expect(() => compileShotDetails(JSON.stringify(ranged), f.strategy, f.proposal)).toThrow('sourceRange');
    const mixed = { groups: f.details.groups.map(g => ({ ...g, timingPlan: { ...g.timingPlan, beats: g.timingPlan.beats.map(b => ({ ...b, sourceRange: [1, 1] })) } })) };
    expect(() => compileShotDetails(JSON.stringify(mixed), f.strategy, f.proposal)).toThrow();
  });
  it('人物提示显式列现场候选，电话声音保留原文但不分配占位，null不被恢复成有效值', () => {
    const { strategy, blocking } = fixture();
    const voiceSource = '第一集\n1-1 店内 日 内\n人物：甲、乙（仅手机语音）\n△甲放下杯子。\n乙（手机语音）：门口等你。';
    const prompt = buildBlockingProposalPrompt(voiceSource, strategy);
    const candidates = JSON.parse(prompt.split('【各场现场候选，不包含仅声音身份；同布景前组仍在场者须另保留】')[1].split('\n')[0]);
    expect(candidates).toEqual([{ sceneId: 'ep-scene-1', characters: ['甲'] }]);
    expect(prompt).toContain('乙（手机语音）：门口等你。');
    expect(prompt).toContain('第一组没有前镜');
    expect(prompt).toContain('必须省略字段，禁止null');
    const malformed: unknown = { groups: blocking.groups.map((g, i) => i ? g : { ...g, actors: g.actors.map(a => ({ ...a, openingSiteId: null })) }) };
    expect(() => parseBlockingProposal(JSON.stringify(malformed), source, strategy)).toThrow();
    const parsed = parseBlockingProposal(JSON.stringify(blocking), source, strategy);
    expect(parsed.groups[0].actors[0].openingSiteId).toMatch(/^site-\d+-\d+$/);
    expect(parsed.groups[0].actors[0].sourceIds).toEqual(blocking.groups[0].actors[0].sourceIds);
  });
  it('摄影显式策略冲突停止当前链路，下次明确继续先修策略而不重复细化', async () => {
    const f = parsed(false, 'semantic-v5'), input = { source, director, ratio: '16:9', modelCode: 'test', id: 'id', createdAt: '2026-12-07', spatialReferences: [] };
    const conflict = { status: 'strategy_conflict', groupIndex: 1, reason: '原策略固定光轴无法覆盖人物从门内到门外的动作，需要重订覆盖路线' };
    const read = vi.fn().mockResolvedValueOnce(layoutResponse(f)).mockResolvedValueOnce(await boundStrategy(f)).mockResolvedValueOnce(JSON.stringify(f.blocking)).mockResolvedValueOnce(JSON.stringify(conflict));
    const session = createPlanningSession();
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('须先修订策略');
    expect(read).toHaveBeenCalledTimes(4);
    expect(session.unknown.size).toBe(0);
    expect([...session.rejected.entries()].find(([p]) => p.startsWith('你是短剧场景导演'))?.[1].reason).toContain('重订覆盖路线');
    read.mockRejectedValueOnce(new Error('测试策略提交未知'));
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('未知');
    expect(read.mock.calls[4][0]).toContain('你是短剧场景导演');
    expect(read.mock.calls[4][0]).toContain('重订覆盖路线');
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('未重复发送');
    expect(read).toHaveBeenCalledTimes(5);
    expect(() => parseFrameProposal(JSON.stringify({ ...conflict, groupIndex: 99 }), f.strategy, f.proposal.blocking)).toThrow('未知覆盖组');
    expect(() => parseFrameProposal(JSON.stringify({ ...conflict, groups: f.framing.groups }), f.strategy, f.proposal.blocking)).toThrow();
  });
  it('同一联合布景切场保留仍在场者，换到不同布景不继承，也不提前加入未来人物', () => {
    const f = parsed(), layout = structuredClone(f.strategy.spatialLayout!);
    const facts = planningSources('第一集\n1-1 门厅 日 内\n人物：甲、乙\n△甲放下杯子。\n1-2 门外 日 外\n人物：甲\n△甲走到门外。\n1-3 另一房间 日 内\n人物：丙\n△丙坐着。');
    const previous = { ...f.plan.shots[0], spatialRoute: { ...f.plan.shots[0].spatialRoute!, actors: [{ ...f.plan.shots[0].spatialRoute!.actors![0], name: '乙' }] } };
    layout.spaces[0].sceneIds.push('ep-scene-2');
    layout.spaces.push({ id: 'other', name: '另一布景', sceneIds: ['ep-scene-3'] });
    expect(spatialActorCandidates(layout, facts, 'ep-scene-2', previous)).toEqual(['甲', '乙']);
    expect(spatialActorCandidates(layout, facts, 'ep-scene-3', previous)).toEqual(['丙']);
    expect(spatialActorCandidates(layout, facts, 'ep-scene-1')).toEqual(['甲', '乙']);
  });
  it('同源编译并持久化提案，长镜时长保持；恢复时重检，改相机或删提案不能蒙混', () => {
    const f = parsed();
    expect(f.plan.shots.map(s => s.durationSeconds)).toEqual([18, 18]);
    expect(() => assertShotPlanCurrent(f.plan, source, director, '16:9')).not.toThrow();
    const changed = structuredClone(f.plan); changed.shots[0].camera.lens = '85mm';
    expect(() => assertShotPlanCurrent(changed, source, director, '16:9')).toThrow('偏离');
    delete changed.spatialProposal;
    expect(() => assertShotPlanCurrent(changed, source, director, '16:9')).toThrow('缺少分阶段');
  });
  it('人物阶段拒绝未来引用、错用C编号、无动作移动；本镜动作不能洗白开拍瞬移', () => {
    for (const mode of ['future', 'role', 'movement', 'teleport']) {
      const f = fixture();
      if (mode === 'future') f.blocking.groups[0].actors[0].sourceIds = [planningSources(source)[1].id];
      if (mode === 'role') f.blocking.groups[0].actors[0].openingSiteId = f.framing.groups[0].cameraSiteIds[0];
      if (mode === 'movement') f.blocking.groups[1].actors[0].movementSourceIds = [];
      if (mode === 'teleport') f.blocking.groups[1].actors[0].openingSiteId = f.blocking.groups[1].actors[0].endingSiteId;
      expect(() => parseBlockingProposal(JSON.stringify(f.blocking), source, f.strategy)).toThrow();
    }
  });
  it('摄影阶段不能向西拍东侧人物或写入人物字段；细化不允许偷偷另写camera', () => {
    const f = parsed(), framing = structuredClone(f.framing);
    framing.groups[0].camera.cameraZone = '镜头朝西';
    framing.groups[0].openingView.direction = '西';
    framing.groups[0].endingView.direction = '西';
    expect(() => parseFrameProposal(JSON.stringify(framing), f.strategy, f.proposal.blocking)).toThrow('背面');
    expect(() => parseFrameProposal(JSON.stringify({ groups: [{ ...f.framing.groups[0], actors: [] }, f.framing.groups[1]] }), f.strategy, f.proposal.blocking)).toThrow();
    expect(() => compileShotDetails(JSON.stringify({ groups: [{ ...f.details.groups[0], camera: f.framing.groups[0].camera }, f.details.groups[1]] }), f.strategy, f.proposal)).toThrow();
    for (const zone of ['侧方', '镜头朝东略偏北', '镜头朝东，镜头朝南']) {
      framing.groups[0].camera.cameraZone = zone;
      expect(() => parseFrameProposal(JSON.stringify(framing), f.strategy, f.proposal.blocking)).toThrow('光轴');
    }
  });
  it('正式链路六阶段，人物阶段未知不进入后续、不重发；显式继续只修返回的失败阶段', async () => {
    const f = parsed(true, 'semantic-v5'), input = { source, director, ratio: '16:9', modelCode: 'test', id: 'id', createdAt: '2026-12-07', spatialReferences: [] };
    const read = vi.fn().mockResolvedValueOnce(layoutResponse(f)).mockResolvedValueOnce(await boundStrategy(f)).mockRejectedValueOnce(new Error('提交未知'));
    const session = createPlanningSession();
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('未知');
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('未重复发送');
    expect(read).toHaveBeenCalledTimes(3);
    const wrong = structuredClone(f.blocking); wrong.groups[0].actors[0].openingSiteId = 'C999';
    const resumed = createPlanningSession();
    const next = vi.fn().mockResolvedValueOnce(layoutResponse(f)).mockResolvedValueOnce(await boundStrategy(f)).mockResolvedValueOnce(JSON.stringify(wrong));
    await expect(generateReviewedShotPlan(input, next, resumed)).rejects.toThrow('候选');
    expect(next).toHaveBeenCalledTimes(3);
    next.mockResolvedValueOnce(JSON.stringify(f.blocking)).mockResolvedValueOnce(await frameReferenceFixture(source, f.strategy, f.blocking, f.framing)).mockResolvedValueOnce(JSON.stringify(scheduledDetails(f.details))).mockResolvedValueOnce(JSON.stringify(review(f.plan)));
    const plan = await generateReviewedShotPlan(input, next, resumed);
    expect(next).toHaveBeenCalledTimes(7);
    expect(next.mock.calls[3][0]).toContain('本阶段定向修订');
    expect(plan.spatialProposal).toEqual(f.proposal);
  });
});
