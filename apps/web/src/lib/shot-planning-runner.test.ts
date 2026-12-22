import { frameReferenceFixture } from './__fixtures__/frame-reference';
import { strategyCameraWireFixture } from './__fixtures__/strategy-camera';
import type { ShootingStrategy } from '@/types/shot-planning';
import { shotActionClaims, shotActionReviewEvidence } from './shot-action-evidence';
import { describe, expect, it, vi } from 'vitest';
import { createPlanningSession, generateReviewedShotPlan } from './shot-planning-runner';
import { assertShotPlanReviewed, buildShotPlanReviewPrompt, buildShotPlanReviewCorrectionPrompt, parseShotPlanReview, shotPlanReviewKey } from './shot-plan-review';
import { parseShootingStrategy } from './shooting-strategy';
import { planningSources } from './shot-planning';
import { semanticSiteCatalog } from './scene-site-catalog';
import { spatialSites } from './scene-occupancy';
import { sceneSpatialSchema } from './scene-spatial';
import { decodeReviewEvidence } from './review-evidence';

const source = '第1集\n1-1 内 店铺 夜\n人物：甲\n△甲放下怀表。\n甲：给你。';
const director = { themeAndConflict: { theme: '试探', coreConflict: '递交物证' }, keySceneFocus: [{ scene: '1-1', directorIntent: '连续观察' }], ruleSnapshot: { id: 'r', version: 2, name: '克制观察', content: '保持连续问答和动作，必要才切镜' } };
const input = { source, director, ratio: '16:9', modelCode: 'cloud', id: 'p1', createdAt: '2026-12-05T00:00:00Z' };
const strategy = { coveragePlan: [{ sourceIds: planningSources(source).map(s=>s.id), cutInReason:'建立视点', cameraStart:'桌侧', cameraEnd:'桌侧', route:'固定', occlusion:'手脸无遮挡' }], scenes: [{ sceneId: 'ep-scene-1', viewpoint: '客观', informationOrder: '放表后问话', performanceRhythm: '自然连续', coverage: '固定双人镜', cutPolicy: '仅改变观察位置才切' }] };
function plan() { return { shots: [{ sourceIds: planningSources(source).map(s => s.id), sourceLocations: planningSources(source).map(s => ({ sourceId: s.id, sceneId: s.sceneId })),
  openingSceneId: 'ep-scene-1', endSceneId: 'ep-scene-1', screenAction: '甲放下怀表后说给你，镜头不切', narrativeBeat: '交付与问话', purpose: '连续观察', audienceInfo: '物件交付', visualFocus: '双手与脸',
  cutReason: '开场建立视点', durationSeconds: 5, timingReason: '动作3秒对白2秒', camera: { shotSize: '中景', lens: '标准', movement: '固定', composition: '双人', cameraZone: '工作台侧方', movePurpose: '动作可见' } }] }; }
function review(body: Parameters<typeof shotActionClaims>[0] = { ...plan(), strategy }) { return { actionChecks: shotActionClaims(body).map(c => ({ claimId: c.id, verdict: 'supported' as const, sourceIds: c.allowedSourceIds.slice(0, 1), reason: '测试夹具：具体动作与静态摄影说明已人工对照原文；不作为模型效果证据' })), shotChecks: [{ shotIndex: 1, sourceQuote: '甲放下怀表。', expectedOpeningSceneId: 'ep-scene-1', expectedEndSceneId: 'ep-scene-1', cameraFeasible: true, stateConsistent: true, cutJustified: true, openingSpace: '店内', endingSpace: '店内', firstAction: '店内放表', stateContinuity: '手中表转移到桌面', cameraVisibility: '侧方手脸可见', cutNecessity: '开场后不切' }], checks: ['facts', 'orientation', 'props', 'sound', 'visibility', 'strategy'].map(category => ({ category, passed: true, evidence: 'S1放表后发声，固定中景可见手脸，无无理由切镜' })), issues: [] as { shotIndex: number; category: string; description: string; sourceQuote: string }[] }; }

describe('策略、物理镜头与独立复核', () => {
  it('分批引用组直接展开前镜权限及全局索引，不改变候选或扩展引用范围', async () => {
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(review()));
    const candidate = await generateReviewedShotPlan(input, read, createPlanningSession());
    const facts = planningSources(source), original = candidate.shots[0];
    candidate.shots = facts.map(fact => ({ ...original, sourceIds: [fact.id], sourceLocations: [{ sourceId: fact.id, sceneId: fact.sceneId }] }));
    const evidence = shotActionReviewEvidence(candidate, facts), all = evidence.claims.map((claim, i) => ({ ...claim, claimIndex: i + 1 }));
    const selected = all.find(claim => claim.shotIndex === 2)!;
    const before = JSON.stringify(candidate);
    const prompt = buildShotPlanReviewPrompt(source, director, candidate, 2, [selected.claimIndex]);
    const wire = JSON.parse(prompt.split('【程序声明清单与允许引用分组】')[1].split('\n')[0]);
    const group = evidence.groups.find(group => group.id === selected.evidenceGroupId)!;
    expect(wire.version).toBe('review-citations-v1');
    expect(wire.claims).toEqual([{ ...selected, actor: selected.actor ?? null }]);
    expect(wire.groups).toEqual([{ ...group, localSourceIndexes: group.localSourceIds.map(id => facts.findIndex(fact => fact.id === id) + 1),
      priorSourceIndexes: group.priorSourceIds.map(id => facts.findIndex(fact => fact.id === id) + 1) }]);
    expect(wire.groups[0].priorSourceIds).toContain(facts[0].id);
    expect(wire.groups[0].localSourceIndexes).toEqual([2]);
    expect(JSON.stringify(wire)).not.toContain('$node');
    expect(JSON.stringify(candidate)).toBe(before);
    candidate.shots[0].endSceneId = 'unrelated-space';
    const separated = buildShotPlanReviewPrompt(source, director, candidate, 2, [selected.claimIndex]);
    const separatedWire = JSON.parse(separated.split('【程序声明清单与允许引用分组】')[1].split('\n')[0]);
    expect(separatedWire.groups[0].priorSourceIds).toEqual([]);
    expect(separatedWire.groups[0].priorSourceIndexes).toEqual([]);
  });
  it('review-rows-v1逐项按显式目录展开；缺失/重复/未知序号及混用格式拒绝', async () => {
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(review()));
    const candidate = await generateReviewedShotPlan(input, read, createPlanningSession());
    const old = review(), sources = planningSources(source);
    const { actionChecks, ...body } = old;
    const wire = { ...body, version: 'review-rows-v1', actionRows: actionChecks.map((c, i) => [i + 1, c.verdict, c.sourceIds.map(id => sources.findIndex(s => s.id === id) + 1), c.reason]) };
    const parsed = parseShotPlanReview(JSON.stringify(wire), source, candidate);
    expect(parsed.actionChecks).toEqual(parseShotPlanReview(JSON.stringify(old), source, candidate).actionChecks);
    expect(() => assertShotPlanReviewed({ ...candidate, review: parsed })).not.toThrow();
    expect(() => parseShotPlanReview(JSON.stringify({ ...wire, actionRows: wire.actionRows.slice(1) }), source, candidate)).toThrow();
    expect(() => parseShotPlanReview(JSON.stringify({ ...wire, actionRows: [...wire.actionRows.slice(0, -1), wire.actionRows[0]] }), source, candidate)).toThrow();
    expect(() => parseShotPlanReview(JSON.stringify({ ...wire, actionRows: [[9999, 'supported', [1], '越界']] }), source, candidate)).toThrow();
    expect(() => parseShotPlanReview(JSON.stringify({ ...wire, actionRows: [[1, 'supported', [9999], '越界'], ...wire.actionRows.slice(1)] }), source, candidate)).toThrow();
    expect(() => parseShotPlanReview(JSON.stringify({ ...wire, actionChecks }), source, candidate)).toThrow();
  });
  it('模型六类全过仍不能放行未验证可辨性强断言，程序保留具体拒绝字段', async () => {
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(review()));
    const candidate = await generateReviewedShotPlan(input, read, createPlanningSession());
    candidate.shots[0].spatialRoute = { cameraPath: [], lookAtAnchorIds: [], note: '交接手部全程可读。' };
    const payload = review(candidate);
    expect(payload.checks.every(c => c.passed)).toBe(true);
    const parsed = parseShotPlanReview(JSON.stringify(payload), source, candidate);
    expect(parsed.issues.some(i => i.category === 'visibility' && i.description.includes('shots.0.spatialRoute.note'))).toBe(true);
    expect(parsed.checks.find(c => c.category === 'visibility')?.passed).toBe(false);
    expect(() => assertShotPlanReviewed({ ...candidate, review: parsed })).toThrow('可辨性强断言');
  });
  it('审阅输入包含固定设施相对人物两端的真实方向，不把世界方位等同画面背景', async () => {
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(review()));
    const candidate = await generateReviewedShotPlan(input, read, createPlanningSession());
    candidate.strategy!.spatialLayout = { spaces: [{ id: 'room', name: '店铺', sceneIds: ['ep-scene-1'] }],
      anchors: [{ id: 'edge', name: '滴水线', spaceId: 'room', kind: 'marker', x: 35, y: 22, width: 30, height: 0, blocksSight: false, provenance: 'design', sourceIds: [], note: '标记' }], assumptions: [] };
    candidate.shots[0].spatialRoute = { cameraPath: [{ x: 70, y: 20 }], lookAtAnchorIds: [], note: '测试',
      actors: [{ name: '甲', presence: 'onsite', openingSiteId: 'site-50-45', endingSiteId: 'site-50-15', sourceIds: [], note: '测试' }] };
    const before = JSON.stringify(candidate);
    const prompt = buildShotPlanReviewPrompt(source, director, candidate);
    const pointer = JSON.parse(prompt.split('【固定设施相对人物两端的世界方位】')[1].split('。anchorXRelativeToActor')[0]);
    const sections = decodeReviewEvidence(JSON.parse(prompt.split('【共享复核证据review-evidence-v1】')[1]));
    expect(Array.isArray(sections)).toBe(true);
    const evidence = (sections as { endpoints: { anchors: { anchorYRelativeToActor: string }[] }[] }[][])[pointer.evidenceSection - 1];
    expect(evidence[0].endpoints.map((e: { anchors: { anchorYRelativeToActor: string }[] }) => e.anchors[0].anchorYRelativeToActor)).toEqual(['南', '北']);
    expect(prompt).toContain('即使双端相同也不证明中途全程同侧');
    expect(prompt).toContain('世界南北不能直接写画面背景/前景');
    expect(shotPlanReviewKey(candidate)).toContain('grounded-review-v45-fixed-optical-axis');
    expect(JSON.stringify(candidate)).toBe(before);
  });
  it('独立审阅区分最低必见名单与实际可见性，电话听取与现场答话分时核对', async () => {
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(review()));
    const candidate = await generateReviewedShotPlan(input, read, createPlanningSession());
    const before = JSON.stringify(candidate);
    const prompt = buildShotPlanReviewPrompt(source, director, candidate);
    expect(prompt).toContain('【审阅职责与分时声音契约 review-duty-v1】');
    expect(prompt).toContain('最低必见要求，不是排他入画名单');
    expect(prompt).toContain('不能因未列名就推定出画');
    expect(prompt).toContain('听电话时不配口型，不代表随后不能按原文答话');
    expect(prompt).toContain('总证据须与逐项声明及原文一致');
    expect(JSON.stringify(candidate)).toBe(before);
    expect(candidate.review).toBeDefined();
    expect(() => assertShotPlanReviewed({ ...candidate, review: { ...candidate.review!, inputKey: shotPlanReviewKey(candidate).replace('v45-fixed-optical-axis', 'v44-rhythm-source-owner') } })).toThrow('当前版本');
  });
  it('条件画幅不匹配在收费前停止；条件变化不能复用原审阅', async () => {
    const conditions = { version: 'conditional-design-v1' as const, assumption: '显式测试设计，非实测', metersPerUnit: .1,
      sensorWidthMm: 36, aspectRatio: 1, actorHeightMeters: 1.65, actorHalfWidthMeters: .225, cameraHeightsMeters: [.9], walkingSpeedMps: [.8, 1.4] as [number, number] };
    const read = vi.fn();
    await expect(generateReviewedShotPlan({ ...input, previsConditions: conditions }, read, createPlanningSession())).rejects.toThrow('画幅');
    expect(read).not.toHaveBeenCalled();
    read.mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(review()));
    const candidate = await generateReviewedShotPlan(input, read, createPlanningSession());
    expect(() => assertShotPlanReviewed(candidate)).not.toThrow();
    expect(() => assertShotPlanReviewed({ ...candidate, previsConditions: conditions })).toThrow('当前版本');
    const inheritedRead = vi.fn();
    await expect(generateReviewedShotPlan({ ...input, previousPlan: { ...candidate, previsConditions: conditions }, feedback: '继续修订' }, inheritedRead, createPlanningSession())).rejects.toThrow('画幅');
    expect(inheritedRead).not.toHaveBeenCalled();
    const incomplete = { ...candidate, previsConditions: conditions };
    incomplete.review = { ...candidate.review!, inputKey: shotPlanReviewKey(incomplete) };
    expect(() => assertShotPlanReviewed(incomplete)).toThrow('完整布局');
  });
  it.each(['strategy', 'details'])('程序否决%s的staging动作时，只将策略自身声明退回策略', async owner => {
    const s = structuredClone(strategy), p = plan();
    if (owner === 'strategy') s.coveragePlan[0].occlusion = '甲停顿后，摄影机保持固定。';
    else p.shots[0].screenAction = '甲停顿后放下怀表。';
    const r = review({ ...p, strategy: s });
    r.actionChecks = r.actionChecks.map(c => c.claimId === (owner === 'strategy' ? 'coveragePlan.0.occlusion:1' : 'shots.0.screenAction:1')
      ? { ...c, verdict: 'staging' as typeof c.verdict, sourceIds: [], reason: '错误当作摄影设计' } : c);
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(s)).mockResolvedValueOnce(JSON.stringify(p)).mockResolvedValueOnce(JSON.stringify(r));
    const session = createPlanningSession();
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('明确人物动作变化');
    expect(read).toHaveBeenCalledTimes(3);
    expect([...session.rejected.keys()].some(key => key.startsWith('你是短剧场景导演'))).toBe(owner === 'strategy');
    read.mockRejectedValueOnce(new Error('提交未知'));
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('未知');
    expect(read.mock.calls[3][0].startsWith('你是短剧场景导演')).toBe(owner === 'strategy');
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('未重复发送');
    expect(read).toHaveBeenCalledTimes(4);
  });
  it.each(['coveragePlan.0.occlusion:1', 'shots.0.camera.composition:1', 'coveragePlan.0.occlusion:99'])(
    '可见性问题按已枚举声明%s退回所属阶段，不把类别当字段归属', async claimId => {
      const r = review();
      r.checks.find(c => c.category === 'visibility')!.passed = false;
      r.issues.push({ shotIndex: 1, category: 'visibility', description: `${claimId}『旧取景说明』与当前摄影矛盾`,
        sourceQuote: '甲放下怀表。' });
      const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy))
        .mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(r));
      const session = createPlanningSession();
      await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('旧取景说明');
      expect(read).toHaveBeenCalledTimes(3);
      const rejectedStrategy = [...session.rejected].find(([prompt]) => prompt.startsWith('你是短剧场景导演'));
      expect(Boolean(rejectedStrategy)).toBe(claimId === 'coveragePlan.0.occlusion:1');
      if (rejectedStrategy) expect(rejectedStrategy[1].reason).toContain(claimId);
    },
  );
  it.each(['strategy', 'details', 'unknown', 'embedded', 'decimal'] as const)(
    '编号审阅问题仅按本轮全局目录解析%s，不凭数字提及修订策略', async owner => {
      const claims = shotActionClaims({ ...plan(), strategy });
      const index = claims.findIndex(c => c.id === (owner === 'details' ? 'shots.0.camera.composition:1' : 'coveragePlan.0.occlusion:1')) + 1;
      expect(index).toBeGreaterThan(0);
      const description = owner === 'unknown' ? `claim ${claims.length + 1}（occlusion:1）旧取景说明矛盾`
        : owner === 'embedded' ? `下游说明与claim ${index}矛盾`
          : owner === 'decimal' ? `claim ${index}.5（occlusion:1）旧取景说明矛盾`
            : `claim ${index}（occlusion:1）旧取景说明矛盾`;
      const r = review();
      r.checks.find(c => c.category === 'visibility')!.passed = false;
      r.issues.push({ shotIndex: 1, category: 'visibility', description, sourceQuote: '甲放下怀表。' });
      const original = JSON.stringify(r);
      const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy))
        .mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(original);
      const session = createPlanningSession();
      await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('矛盾');
      expect(read).toHaveBeenCalledTimes(3);
      expect(session.unknown.size).toBe(0);
      expect([...session.responses.values()]).toContain(original);
      const rejectedStrategy = [...session.rejected].find(([prompt]) => prompt.startsWith('你是短剧场景导演'));
      expect(Boolean(rejectedStrategy)).toBe(owner === 'strategy');
      if (rejectedStrategy) expect(rejectedStrategy[1].reason).toContain(description);
    },
  );
  it('估时设计允许staging，真实新增等待仍否决；复核提示不要求原文给出秒数', async () => {
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(review()));
    const candidate = await generateReviewedShotPlan(input, read, createPlanningSession());
    const payload = review();
    payload.actionChecks = payload.actionChecks.map(c => c.claimId.startsWith('shots.0.timingReason:')
      ? { ...c, verdict: 'staging' as typeof c.verdict, sourceIds: [], reason: '根据放物与台词进行估时，不声称原文写秒数' } : c);
    const parsed = parseShotPlanReview(JSON.stringify(payload), source, candidate);
    expect(() => assertShotPlanReviewed({ ...candidate, review: parsed })).not.toThrow();
    const prompt = buildShotPlanReviewPrompt(source, director, candidate);
    expect(prompt).toContain('不要求剧本逐字给出秒数');
    expect(prompt).toContain('不能重复扣算');
    expect(prompt).toContain('静态事实被引用不代表它额外占时');
    expect(prompt).toContain('不要求机械拆为0秒初态加动作两段');
    const rejected = review();
    rejected.actionChecks = rejected.actionChecks.map(c => c.claimId.startsWith('shots.0.timingReason:')
      ? { ...c, verdict: 'unsupported' as typeof c.verdict, sourceIds: [], reason: '另加等待四秒，原文没有该动作' } : c);
    expect(() => assertShotPlanReviewed({ ...candidate, review: parseShotPlanReview(JSON.stringify(rejected), source, candidate) })).toThrow('另加等待四秒');
  });
  it('缺少类别问题时保留拒绝并定位原分类与解释，不自动改为通过或合成问题', async () => {
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(review()));
    const candidate = await generateReviewedShotPlan(input, read, createPlanningSession());
    const payload = review();
    payload.checks.find(c => c.category === 'sound')!.passed = false;
    payload.checks.find(c => c.category === 'sound')!.evidence = 'S1声音判断待核对，但没有列出声源问题';
    const original = JSON.stringify(payload);
    expect(() => parseShotPlanReview(original, source, candidate)).toThrow('sound：S1声音判断待核对');
    expect(JSON.stringify(payload)).toBe(original);
  });
  it('策略节奏被判事实错误时也先修策略，规划反馈保留具体拒绝原因', async () => {
    const wrong = { ...strategy, scenes: [{ ...strategy.scenes[0], performanceRhythm: '甲等待五秒再放表。' }] };
    const initialReview = review({ ...plan(), strategy: wrong });
    const rejected = { ...initialReview, actionChecks: initialReview.actionChecks.map(c => c.claimId === 'scenes.0.performanceRhythm:1'
      ? { ...c, verdict: 'unsupported' as const, reason: '原文没有甲等待五秒，删除等待并重估时长', sourceIds: [] } : c) };
    const check = rejected.actionChecks.find(c => c.claimId === 'scenes.0.performanceRhythm:1')!;
    rejected.checks.find(c => c.category === 'facts')!.passed = false;
    rejected.issues.push({ shotIndex: 1, category: 'facts', description: check.reason, sourceQuote: '甲放下怀表。' });
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(wrong)).mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(rejected));
    const session = createPlanningSession();
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('原文没有甲等待五秒');
    const rejectedStrategy = [...session.rejected.entries()].find(([prompt]) => prompt.startsWith('你是短剧场景导演'))!;
    expect(rejectedStrategy[1].reason).toContain('scenes.0.performanceRhythm:1');
    read.mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(review()));
    await expect(generateReviewedShotPlan(input, read, session)).resolves.toBeDefined();
    expect(read.mock.calls[3][0]).toContain('原文没有甲等待五秒');
    expect(read.mock.calls[3][0]).toContain('本次只修订此阶段');
  });
  it('明确删除停顿时拒绝策略残留，保留响应且不继续收费规划', async () => {
    const first = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(review()));
    const previousPlan = await generateReviewedShotPlan(input, first, createPlanningSession());
    const wrong = { ...strategy, scenes: [{ ...strategy.scenes[0], performanceRhythm: '动作之后留出沉默' }] };
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(wrong));
    const session = createPlanningSession();
    await expect(generateReviewedShotPlan({ ...input, previousPlan, feedback: '删除无依据停顿' }, read, session)).rejects.toThrow('performanceRhythm');
    expect(read).toHaveBeenCalledTimes(1);
    expect([...session.responses.values()]).toContain(JSON.stringify(wrong));
    expect(session.unknown.size).toBe(0);
  });
  it('策略已改但镜头仍保留停顿估时，拒绝继续付费审阅', async () => {
    const first = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(review()));
    const previousPlan = await generateReviewedShotPlan(input, first, createPlanningSession());
    const wrong = plan(); wrong.shots[0].timingReason = '动作3秒，沉默停顿4秒';
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(wrong));
    await expect(generateReviewedShotPlan({ ...input, previousPlan, feedback: '删除无依据停顿' }, read, createPlanningSession())).rejects.toThrow('timingReason');
    expect(read).toHaveBeenCalledTimes(2);
  });
  it('明确不挪人但旧方案无占位依据时，在新增模型调用之前拒绝', async () => {
    const first = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(review()));
    const previousPlan = await generateReviewedShotPlan(input, first, createPlanningSession());
    const read = vi.fn();
    await expect(generateReviewedShotPlan({ ...input, previousPlan, feedback: '只改动作，不挪人。' }, read, createPlanningSession())).rejects.toThrow('缺少人物占位依据');
    expect(read).not.toHaveBeenCalled();
  });
  it('恢复审阅保留原候选输入，压缩重复解释，完整原响应仍由会话缓存保存', () => {
    const content = JSON.stringify({ ...review(), actionChecks: [{ claimId: 'c1', verdict: 'unsupported', sourceIds: [], reason: '重复解释'.repeat(1000) }] });
    const corrected = buildShotPlanReviewCorrectionPrompt('不可变原文和候选', content, '证据缺失');
    expect(corrected).toContain('不可变原文和候选'); expect(corrected).toContain('c1'); expect(corrected).toContain('unsupported');
    expect(corrected).not.toContain('重复解释'); expect(corrected.length).toBeLessThan(content.length);
  });
  it('新入口先布局再按实际机位表规划；穿障碍在画面细化前停止', async () => {
    const spatialLayout = { geometryVersion: 2, floorAreas: [{ id: 'floor', spaceId: 'room', x: 0, y: 0, width: 100, height: 100, note: '地面' }], spaces: [{ id: 'room', name: '店铺', sceneIds: ['ep-scene-1'] }], anchors: [{ id: 'table', spaceId: 'room', name: '桌', kind: 'solid', x: 40, y: 40, width: 20, height: 20, blocksSight: false, provenance: 'design', sourceIds: [], note: '桌的位置为设计' }], assumptions: ['尺寸为设计'] };
    const spatialPlan = plan();
    const layout = sceneSpatialSchema.parse({ ...spatialLayout, siteSelection: 'semantic-v5' });
    const sites = semanticSiteCatalog(layout, spatialSites(layout));
    const left = sites.find(s => s.role === 'camera' && s.x === 5 && s.y === 45)!.selectionId;
    const right = sites.find(s => s.role === 'camera' && s.x === 95 && s.y === 45)!.selectionId;
    const actor = sites.find(s => s.role === 'actor')!.selectionId;
    Object.assign(spatialPlan.shots[0], { spatialRoute: { cameraSiteIds: [left], actors: [{ name: '甲', presence: 'onsite', openingSiteId: actor, endingSiteId: actor, sourceIds: [planningSources(source)[0].id], note: '放物' }], lookAtAnchorIds: ['table'], note: '桌侧固定' } });
    spatialPlan.shots[0].camera.cameraZone = '镜头朝南';
    const s = spatialPlan.shots[0];
    const route = s as typeof s & { spatialRoute: { cameraSiteIds: string[]; actors: unknown[]; lookAtAnchorIds: string[]; note: string } };
    const blocking = { groups: [{ groupIndex: 1, openingSceneId: s.openingSceneId, endSceneId: s.endSceneId, sourceLocations: s.sourceLocations, actors: route.spatialRoute.actors }] };
    const framing = { groups: [{ groupIndex: 1, cameraSiteIds: [left], lookAtAnchorIds: ['table'], note: '桌侧固定', visibleCharacters: [], openingView: { direction: '南' as const, visibleCharacters: [] }, endingView: { direction: '南' as const, visibleCharacters: [] }, camera: s.camera }] };
    const { screenAction, narrativeBeat, purpose, audienceInfo, visualFocus, durationSeconds } = s;
    const timingPlan = { totalSeconds: durationSeconds, beats: [{ sourceIds: s.sourceIds, startSeconds: 0, endSeconds: durationSeconds, reason: '甲放下怀表后说给你。' }] };
    Object.assign(s, { timingPlan });
    const details = { version: 'source-schedule-v1', groups: [{ groupIndex: 1, screenAction, narrativeBeat, purpose, audienceInfo, visualFocus,
      timingPlan: { totalSeconds: durationSeconds, beats: [{ sourceRange: [1, s.sourceIds.length], startSeconds: 0, endSeconds: durationSeconds }] } }] };
    const frameResponse = await frameReferenceFixture(source, { ...strategy, spatialLayout: layout } as ShootingStrategy, blocking, framing);
    const { bindStrategyLayout } = await import('./strategy-layout-reference');
    const binding = await bindStrategyLayout(layout);
    const { spatialLayout: _wireLayout, ...wireStrategy } = strategyCameraWireFixture({ ...strategy, spatialLayout } as ShootingStrategy, framing.groups);
    const layoutResponse = JSON.stringify({ version: 'planning-layout-v1', spatialLayout });
    const strategyResponse = JSON.stringify({ ...wireStrategy, layoutRef: binding.reference });
    const read = vi.fn().mockResolvedValueOnce(layoutResponse).mockResolvedValueOnce(strategyResponse).mockResolvedValueOnce(JSON.stringify(blocking)).mockResolvedValueOnce(frameResponse).mockResolvedValueOnce(JSON.stringify(details)).mockResolvedValueOnce(JSON.stringify(review({ ...spatialPlan, strategy })));
    const conditionalRead = vi.fn().mockResolvedValueOnce(layoutResponse).mockResolvedValueOnce(strategyResponse)
      .mockResolvedValueOnce(JSON.stringify(blocking)).mockResolvedValueOnce(frameResponse);
    const conditionalSession = createPlanningSession();
    await expect(generateReviewedShotPlan({ ...input, spatialReferences: [], previsConditions: { version: 'conditional-design-v1', assumption: '测试显式水平光轴',
      metersPerUnit: .1, sensorWidthMm: 36, aspectRatio: 16 / 9, actorHeightMeters: 1.65, actorHalfWidthMeters: .225, cameraHeightsMeters: [.9], walkingSpeedMps: [.8, 1.4] } },
    conditionalRead, conditionalSession)).rejects.toThrow('尚缺焦距');
    expect(conditionalRead).toHaveBeenCalledTimes(4); // No details or paid independent review.
    expect(conditionalRead.mock.calls[1][0]).toContain('本轮显式设计条件');
    const numericEvidence = JSON.parse(conditionalRead.mock.calls[3][0].split('【同版条件取景数值依据】')[1].split('。焦距上限')[0]);
    expect(numericEvidence[0]).toMatchObject({ groupIndex: 1, status: 'unresolved' }); // Empty visibility must not fabricate a lens.
    expect(conditionalSession.unknown.size).toBe(0);
    expect([...conditionalSession.responses.values()]).toContain(frameResponse);
    const result = await generateReviewedShotPlan({ ...input, spatialReferences: [] }, read, createPlanningSession());
    expect(read).toHaveBeenCalledTimes(6);
    expect(read.mock.calls[0][0]).toContain('planning-layout-v1');
    expect(read.mock.calls[1][0]).toContain('本轮共享布局生成的无编号机位表');
    expect(read.mock.calls[1][0]).toContain('【本轮实际人物候选】');
    expect(read.mock.calls[1][0]).toContain(`"id":"${actor}"`);
    expect(read.mock.calls[3][0]).not.toContain('【同版条件取景数值依据】');
    expect(result.strategy?.spatialLayout).toEqual({ ...spatialLayout, siteSelection: 'semantic-v5' });
    const waitingBlocking = structuredClone(blocking);
    waitingBlocking.groups[0].actors = [{ name: '甲', presence: 'onsite', openingSiteId: actor,
      endingSiteId: actor, sourceIds: [planningSources(source)[0].id], note: '等待下一组转身' }];
    const waitingResponse = JSON.stringify(waitingBlocking);
    const waitingRead = vi.fn().mockResolvedValueOnce(layoutResponse).mockResolvedValueOnce(strategyResponse)
      .mockResolvedValueOnce(waitingResponse);
    const waitingSession = createPlanningSession();
    await expect(generateReviewedShotPlan({ ...input, spatialReferences: [], previousPlan: result,
      feedback: '不新增停顿。' }, waitingRead, waitingSession)).rejects.toThrow('S1.甲.note');
    expect(waitingRead).toHaveBeenCalledTimes(3);
    expect(waitingSession.unknown.size).toBe(0);
    expect([...waitingSession.responses.values()]).toContain(waitingResponse);
    expect(waitingSession.rejected.get(waitingRead.mock.calls[2][0])?.content).toBe(waitingResponse);
    const actorRead = vi.fn().mockResolvedValueOnce(JSON.stringify({
      version: 'actor-note-patch-v1', groupIndex: 1, actorName: '甲', note: '甲按原文放物。',
    })).mockImplementationOnce(async (prompt: string) => {
      expect(prompt).toContain('甲按原文放物');
      throw new Error('人物说明已编译，独立审阅前停止');
    });
    const actorSession = createPlanningSession();
    const actorInput = { ...input, spatialReferences: [], previousPlan: result, feedback: '仅修订第1镜的人物说明【甲】。保持原动作' };
    await expect(generateReviewedShotPlan(actorInput, actorRead, actorSession)).rejects.toThrow('独立审阅前停止');
    expect(actorRead).toHaveBeenCalledTimes(2);
    const cutInRead = vi.fn().mockResolvedValueOnce(JSON.stringify({
      version: 'strategy-cut-in-patch-v1', groupIndex: 1, cutInReason: '开场连续观察5秒',
    })).mockImplementationOnce(async (prompt: string) => {
      expect(prompt).toContain('开场连续观察5秒');
      expect(prompt).toContain('"cutReason":"开场连续观察5秒"');
      throw new Error('切入说明已编译，独立审阅前停止');
    });
    await expect(generateReviewedShotPlan({ ...input, spatialReferences: [], previousPlan: result,
      feedback: '仅修订第1镜的切入说明。统一估时' }, cutInRead, createPlanningSession())).rejects.toThrow('独立审阅前停止');
    expect(cutInRead).toHaveBeenCalledTimes(2);
    expect(cutInRead.mock.calls[0][0]).toContain('strategy-cut-in-patch-v1');
    expect(actorRead.mock.calls[0][0]).toContain('actor-note-patch-v1');
    await expect(generateReviewedShotPlan(actorInput, actorRead, actorSession)).rejects.toThrow('未重复发送');
    expect(actorRead).toHaveBeenCalledTimes(2);
    const rhythmRead = vi.fn().mockResolvedValueOnce(JSON.stringify({
      version: 'strategy-rhythm-patch-v1', sceneId: 'ep-scene-1', performanceRhythm: '连续5秒',
    })).mockRejectedValueOnce(new Error('测试在独立审阅前停止'));
    const rhythmSession = createPlanningSession();
    await expect(generateReviewedShotPlan({ ...input, spatialReferences: [], previousPlan: result,
      feedback: '仅修订第1场的节奏说明。统一估时为5秒' }, rhythmRead, rhythmSession)).rejects.toThrow('测试在独立审阅前停止');
    expect(rhythmRead).toHaveBeenCalledTimes(2);
    expect(rhythmRead.mock.calls[0][0]).toContain('strategy-rhythm-patch-v1');
    expect(rhythmRead.mock.calls[1][0]).toContain('你是独立分镜审阅员');
    await expect(generateReviewedShotPlan({ ...input, spatialReferences: [], previousPlan: result,
      feedback: '仅修订第1场的节奏说明。统一估时为5秒' }, rhythmRead, rhythmSession)).rejects.toThrow('未重复发送');
    expect(rhythmRead).toHaveBeenCalledTimes(2);
    const conflicting = vi.fn();
    await expect(generateReviewedShotPlan({ ...input, spatialReferences: [], previousPlan: result,
      feedback: '仅修订第1场的节奏说明。仅修订第1镜的策略遮挡说明' }, conflicting, createPlanningSession())).rejects.toThrow('不能同时修订');
    expect(conflicting).not.toHaveBeenCalled();
    const missing = vi.fn().mockResolvedValue(JSON.stringify(strategy));
    await expect(generateReviewedShotPlan({ ...input, spatialReferences: [] }, missing, createPlanningSession())).rejects.toThrow();
    expect(missing).toHaveBeenCalledTimes(1);
    Object.assign(spatialPlan.shots[0], { spatialRoute: { cameraSiteIds: [left, right], actors: [], lookAtAnchorIds: [], note: '穿桌' } });
    const blocked = vi.fn().mockResolvedValueOnce(layoutResponse).mockResolvedValueOnce(strategyResponse).mockResolvedValueOnce(JSON.stringify(blocking)).mockResolvedValueOnce(JSON.stringify({ groups: [{ ...framing.groups[0], cameraSiteIds: [left, right] }] }));
    await expect(generateReviewedShotPlan({ ...input, spatialReferences: [] }, blocked, createPlanningSession())).rejects.toThrow('camera-intent-ref-v1');
    expect(blocked).toHaveBeenCalledTimes(4);
  });
  it('坏审阅只自动恢复一次，原始响应保留，不重新规划', async () => {
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan()))
      .mockResolvedValueOnce('坏JSON').mockResolvedValueOnce(JSON.stringify(review()));
    const session = createPlanningSession();
    const result = await generateReviewedShotPlan(input, read, session);
    expect(read).toHaveBeenCalledTimes(4);
    expect(read.mock.calls[3][0]).toContain('本次只修订此阶段');
    expect(read.mock.calls[3][0]).toContain('坏JSON');
    expect([...session.responses.values()]).toContain('坏JSON');
    expect(result.shots).toEqual(expect.arrayContaining([expect.objectContaining({ screenAction: plan().shots[0].screenAction })]));
    expect(() => assertShotPlanReviewed(result)).not.toThrow();
  });
  it('二次审阅仍坏则停止，恢复请求未知也不重发', async () => {
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan()))
      .mockResolvedValueOnce('坏JSON').mockResolvedValueOnce('仍坏');
    await expect(generateReviewedShotPlan(input, read, createPlanningSession())).rejects.toThrow('格式错误');
    expect(read).toHaveBeenCalledTimes(4);
    const unknown = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan()))
      .mockResolvedValueOnce('坏JSON').mockRejectedValueOnce(new Error('提交未知'));
    const session = createPlanningSession();
    await expect(generateReviewedShotPlan(input, unknown, session)).rejects.toThrow('未知');
    await expect(generateReviewedShotPlan(input, unknown, session)).rejects.toThrow('未重复发送');
    expect(unknown).toHaveBeenCalledTimes(4);
  });
  it('审阅false却明确说成立时只重审，true却说必须修改不能放行', async () => {
    const contradictory = review(); contradictory.shotChecks[0].cutJustified = false;
    contradictory.shotChecks[0].cutNecessity = '本镜为第一场首个镜头，该连续镜头成立，切点符合策略';
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan()))
      .mockResolvedValueOnce(JSON.stringify(contradictory)).mockResolvedValueOnce(JSON.stringify(review()));
    const valid = await generateReviewedShotPlan(input, read, createPlanningSession());
    expect(read).toHaveBeenCalledTimes(4);
    expect(read.mock.calls[3][0]).toContain('审阅自身矛盾');
    const inconsistent = review(); inconsistent.shotChecks[0].cameraVisibility = '机位无法看清袋内内容，必须调整构图';
    expect(() => parseShotPlanReview(JSON.stringify(inconsistent), source, valid)).toThrow('审阅自身矛盾');
    const legitimate = review(); legitimate.shotChecks[0].cameraVisibility = '机位无法看清袋内内容，符合隐藏物件的安排，无需调整';
    expect(() => parseShotPlanReview(JSON.stringify(legitimate), source, valid)).not.toThrow();
  });
  it('确定性的构图矛盾在收费审阅前拦住', async () => {
    const impossible = plan(); Object.assign(impossible.shots[0], { purpose: '证明两人看向便签', camera: { ...impossible.shots[0].camera, shotSize: '特写', composition: '手与便签占满画面' } });
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(impossible));
    const session = createPlanningSession();
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('送审前');
    expect(read).toHaveBeenCalledTimes(2); expect(session.rejected.size).toBe(1);
  });
  it('损坏JSON与字段错误有可读阶段和定位，不静默猜值', () => {
    expect(() => parseShootingStrategy('坏JSON', source)).toThrow('拍摄策略格式错误');
    expect(() => parseShootingStrategy('{"scenes":[{}]}', source)).toThrow('scenes.0.sceneId');
    expect(() => parseShotPlanReview('{"shotChecks":"坏字段"}', source, { ...plan(), id: 'p', createdAt: input.createdAt, modelCode: 'cloud', basis: '', sourceExcerpts: [] })).toThrow('shotChecks');
    expect(() => parseShotPlanReview('坏JSON', source, { ...plan(), id: 'p', createdAt: input.createdAt, modelCode: 'cloud', basis: '', sourceExcerpts: [] })).toThrow('分镜审阅格式错误');
  });
  it('复核用独立原文ID回填证据，未知ID或矛盾引文不能放行', async () => {
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(review()));
    const valid = await generateReviewedShotPlan(input, read, createPlanningSession());
    const sourceId = planningSources(source)[0].id;
    const payload = { ...review(), shotChecks: [{ ...review().shotChecks[0], sourceId, sourceQuote: undefined }] };
    expect(() => parseShotPlanReview(JSON.stringify({ ...payload, shotChecks: [{ ...payload.shotChecks[0], sourceId: undefined }] }), source, valid)).toThrow('复核引文无效');
    expect(parseShotPlanReview(JSON.stringify(payload), source, valid).shotChecks[0].sourceQuote).toBe(planningSources(source)[0].text);
    expect(() => parseShotPlanReview(JSON.stringify({ ...payload, shotChecks: [{ ...payload.shotChecks[0], sourceId: 's99-l1-p1' }] }), source, valid)).toThrow('证据ID无效');
    expect(() => parseShotPlanReview(JSON.stringify({ ...payload, shotChecks: [{ ...payload.shotChecks[0], sourceQuote: '甲拿起怀表。' }] }), source, valid)).toThrow('不一致');
  });
  it('完整规则进入策略，策略进入规划；成功三个阶段，保存版本绑定复核', async () => {
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(review()));
    const result = await generateReviewedShotPlan(input, read, createPlanningSession());
    expect(read).toHaveBeenCalledTimes(3);
    expect(read.mock.calls[0][0]).toContain(director.ruleSnapshot.content);
    expect(read.mock.calls[1][0]).toContain(JSON.stringify(parseShootingStrategy(JSON.stringify(strategy), source)));
    expect(read.mock.calls[2][0]).toContain('独立分镜审阅员');
    expect(result.review?.inputKey).toBe(shotPlanReviewKey(result)); expect(() => assertShotPlanReviewed(result)).not.toThrow();
    result.shots[0].screenAction = '重新拿起怀表'; expect(() => assertShotPlanReviewed(result)).toThrow('当前版本');
  });
  it.each(['props', 'orientation', 'strategy'])('引用完整但%s复核未过时拒绝；显式继续仅修订规划与复核', async category => {
    const rejected = review(); rejected.checks.find(c => c.category === category)!.passed = false;
    rejected.issues.push({ shotIndex: 1, category, description: '已放下却重新拿起怀表', sourceQuote: '甲放下怀表。' });
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(rejected));
    const session = createPlanningSession(); await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('重新拿起');
    const corrected = plan(); corrected.shots[0].screenAction = '怀表放桌后始终留桌，甲说话';
    if (category === 'strategy') read.mockResolvedValueOnce(JSON.stringify(strategy));
    read.mockResolvedValueOnce(JSON.stringify(corrected)).mockResolvedValueOnce(JSON.stringify(review()));
    await generateReviewedShotPlan(input, read, session); expect(read).toHaveBeenCalledTimes(category === 'strategy' ? 6 : 5);
    expect(read.mock.calls[3][0]).toContain('已放下却重新拿起');
  });
  it('网络未知不自动重发，显式重复执行也只提示核对原请求', async () => {
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockRejectedValueOnce(new Error('提交未知'));
    const session = createPlanningSession(); await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('未知');
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('未重复发送'); expect(read).toHaveBeenCalledTimes(2);
  });
  it('结构缺陷先拦截，缺场次与复核漏项/假引文/矛盾结论均不通过', async () => {
    expect(() => parseShootingStrategy(JSON.stringify({ scenes: [] }), source)).toThrow();
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce('{"shots":[]}');
    await expect(generateReviewedShotPlan(input, read, createPlanningSession())).rejects.toThrow(); expect(read).toHaveBeenCalledTimes(2);
    const validRead = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(review()));
    const valid = await generateReviewedShotPlan(input, validRead, createPlanningSession());
    const missing = review(); missing.checks.pop(); expect(() => parseShotPlanReview(JSON.stringify(missing), source, valid)).toThrow();
    const contradictory = review(); contradictory.issues.push({ shotIndex: 1, category: 'props', description: '重新拿表', sourceQuote: '甲放下怀表。' });
    expect(parseShotPlanReview(JSON.stringify(contradictory), source, valid).checks.find(c => c.category === 'props')?.passed).toBe(false);
    contradictory.issues[0].sourceQuote = '不存在的引文'; expect(() => parseShotPlanReview(JSON.stringify(contradictory), source, valid)).toThrow('引用');
  });
  it('逐镜实际空间或机位判断与通过总结冲突时，程序强制否决', async () => {
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(review()));
    const valid = await generateReviewedShotPlan(input, read, createPlanningSession());
    const inconsistent = review(); inconsistent.shotChecks[0].expectedOpeningSceneId = 'ep-scene-2'; inconsistent.shotChecks[0].cameraFeasible = false;
    inconsistent.shotChecks[0].cameraVisibility = '机位隔着门帘看不到桌上动作';
    const parsed = parseShotPlanReview(JSON.stringify(inconsistent), source, valid);
    expect(parsed.issues.map(i => i.category)).toEqual(['facts', 'visibility']);
    expect(() => assertShotPlanReviewed({ ...valid, review: parsed })).toThrow('看不到');
  });
  it('人工审阅有覆盖组时先修订策略再规划复核；过期方案不收费', async () => {
    const initial = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(review()));
    const previousPlan = await generateReviewedShotPlan(input, initial, createPlanningSession());
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(review()));
    const updated = await generateReviewedShotPlan({ ...input, id: 'p2', previousPlan, feedback: '保持表在台面，不重复拿起' }, read, createPlanningSession());
    expect(read).toHaveBeenCalledTimes(3); expect(read.mock.calls[0][0]).toContain('保持表在台面'); expect(read.mock.calls[2][0]).toContain('人工审阅修订要求');
    expect(updated.revision?.previousPlanId).toBe('p1'); expect(updated.review?.inputKey).toBe(shotPlanReviewKey(updated));
    expect(updated.revision?.comparison?.changes).toEqual([]);
    expect(read.mock.calls[2][0]).toContain('"layoutGeometryChanged":false');
    expect(read.mock.calls[2][0]).not.toContain('"baselineKey"');
    read.mockClear(); await expect(generateReviewedShotPlan({ ...input, source: source + '\n', previousPlan, feedback: '修改' }, read, createPlanningSession())).rejects.toThrow('已变化'); expect(read).not.toHaveBeenCalled();
  });
  it('数据库重排嵌套字段后复核仍有效，真实画面改动仍失效', async () => {
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(review()));
    const valid = await generateReviewedShotPlan(input, read, createPlanningSession());
    const readback = JSON.parse(JSON.stringify(valid, (_, item: unknown) => item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).reverse()) : item));
    expect(() => assertShotPlanReviewed(readback)).not.toThrow();
    readback.shots[0].screenAction = '改成另一动作';
    expect(() => assertShotPlanReviewed(readback)).toThrow('当前版本');
  });
  it('已返回的重复事件只在显式继续时修订，反馈给原句和镜号，修后仍受完整校验', async () => {
    const duplicate = plan(), ids = duplicate.shots[0].sourceIds;
    ids.push(ids.at(-1)!);
    const read = vi.fn().mockResolvedValueOnce(JSON.stringify(strategy)).mockResolvedValueOnce(JSON.stringify(duplicate));
    const session = createPlanningSession();
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow(/只保留一次/);
    expect(read).toHaveBeenCalledTimes(2);
    read.mockResolvedValueOnce(JSON.stringify(plan())).mockResolvedValueOnce(JSON.stringify(review()));
    const result = await generateReviewedShotPlan(input, read, session);
    expect(read).toHaveBeenCalledTimes(4);
    expect(read.mock.calls[2][0]).toContain('给你。');
    expect(read.mock.calls[2][0]).toContain('出现于S1、S1');
    expect(read.mock.calls[2][0]).toContain('不得把重复事件全部删除');
    expect(result.shots[0].sourceIds).toEqual(planningSources(source).map(s => s.id));
    expect(() => assertShotPlanReviewed(result)).not.toThrow();
  });
});

