import { fixedAxisScope, fixedAxisPrompt, compileFixedAxis } from './fixed-axis-revision';
import { endAxisScope, endAxisPrompt, compileEndAxis } from './end-axis-revision';
import { readShotReviewBatches, ShotReviewBatchRejected, buildShotReviewBatchPrompt, parseShotReviewBatch, combineShotReviewBatches } from './shot-review-batches';
import { strategyNoteScope, strategyNotePrompt, compileStrategyNote, strategyCutInScope, strategyCutInPrompt, compileStrategyCutIn } from './strategy-note-revision';
import { strategyRhythmScope, strategyRhythmPrompt, compileStrategyRhythm } from './strategy-rhythm-revision';
import { actorNoteScope, actorNotePrompt, compileActorNote } from './actor-note-revision';
import { bindFrameIntents, buildReferencedFramePrompt } from './frame-intent-reference';
import { buildShootingStrategyPrompt, parseShootingStrategy } from './shooting-strategy';
import { assertShotPlanCurrent, buildShotPlanningPrompt, buildShotPlanningCorrectionPrompt, parseShotPlan } from './shot-planning';
import { assertShotPlanReviewed, buildShotPlanReviewPrompt, buildShotPlanReviewCorrectionPrompt, parseShotPlanReview } from './shot-plan-review';
import { shotPlanDiagnostics } from './shot-plan-diagnostics';
import { actorPreservationPrompt, assertActorPreservation, photographyPreservationPrompt, assertPhotographyPreservation, compareShotRevision, preserves } from './shot-revision';
import { assertRhythmRevision } from './shot-rhythm-revision';
import { shotActionClaims } from './shot-action-evidence';
import { buildBlockingProposalPrompt, parseBlockingProposal, buildFrameProposalPrompt, parseFrameProposal, proposalRoute, buildProposalCorrectionPrompt, FrameStrategyConflictError, type FrameProposal, type ShotSpatialProposal } from './shot-spatial-proposal';
import { cameraRevisionScope, scopedCameraPrompt, assertScopedCameraGroups, assertScopedCameras } from './scoped-camera-revision';
import { buildShotDetailsPrompt, compileShotDetails, assertPreservedShotDetails, compilePreservedShotDetails } from './shot-plan-details';
import type { DirectorInterpretation } from '@/types';
import type { ShotPlan } from '@/types/shot-planning';
import type { SpatialReference } from './scene-spatial';
import { describeSpatialSites, spatialSiteOptions } from './scene-occupancy';
import { describeFrameSites } from './frame-site-evidence';
import { cameraIntentOptions, strategyCameraEvidence, strategyRevisionContext } from './shooting-strategy-context';
import { assertStrategyOccupancy } from './strategy-camera-occupancy';
import { bindStrategyLayout, layoutReferencePrompt } from './strategy-layout-reference';
import { buildPlanningLayoutPrompt, parsePlanningLayout } from './planning-layout';
import { conditionalFraming, conditionalLensEvidence, assertConditionalFraming, previsConditionsSchema, type PrevisConditions } from './conditional-previs';

export interface PlanningSession {
  responses: Map<string, string>;
  unknown: Set<string>;
  rejected: Map<string, { content: string; reason: string }>;
}

export function createPlanningSession(): PlanningSession {
  return { responses: new Map(), unknown: new Set(), rejected: new Map() };
}

/** Planning failures require explicit revision. A returned malformed review may
 * be corrected once; network uncertainty never initiates another submission. */
export async function generateReviewedShotPlan(input: { source: string; director?: DirectorInterpretation; ratio: string; modelCode: string; id: string; createdAt: string; previousPlan?: ShotPlan; feedback?: string; spatialReferences?: SpatialReference[]; previsConditions?: PrevisConditions },
  readText: (prompt: string) => Promise<string>, session: PlanningSession): Promise<ShotPlan> {
  const { source, director, ratio, modelCode, id, createdAt } = input;
  const declaredConditions = input.previsConditions ?? input.previousPlan?.previsConditions;
  const previsConditions = declaredConditions ? previsConditionsSchema.parse(declaredConditions) : undefined;
  if (previsConditions) {
    const [width, height] = ratio.split(':').map(Number);
    if (!width || !height || Math.abs(width / height - previsConditions.aspectRatio) > 1e-6) throw new Error('条件预演画幅与本轮画幅不一致，未提交模型');
  }
  async function stage<T>(basePrompt: string, parse: (content: string) => T, correction?: (prompt: string, content: string, reason: string) => string): Promise<T> {
    const rejected = session.rejected.get(basePrompt);
    const prompt = rejected ? correction?.(basePrompt, rejected.content, rejected.reason)
      ?? `${basePrompt}\n【上次响应已返回但未通过复核；本次只修订此阶段】\n${rejected.reason}\n【被拒绝输出】${rejected.content}\n保留正确内容，修正所列问题，不补剧情。` : basePrompt;
    const key = JSON.stringify([modelCode, prompt]);
    if (session.unknown.has(key)) throw new Error('该阶段提交结果未知，请先核对调用记录；未重复发送');
    if (session.unknown.size) throw new Error('已有阶段提交结果未知，请先核对原请求；未重复发送或开启新阶段');
    let content = session.responses.get(key);
    if (content === undefined) {
      session.unknown.add(key);
      content = await readText(prompt);
      session.responses.set(key, content);
      session.unknown.delete(key);
    }
    try { return parse(content); }
    catch (cause) {
      session.rejected.set(basePrompt, { content, reason: cause instanceof Error ? cause.message : '内容校验未通过' });
      throw cause;
    }
  }
  if (input.feedback?.trim()) {
    if (!input.previousPlan?.strategy) throw new Error('没有可修订的候选方案，请先生成方案');
    assertShotPlanCurrent(input.previousPlan, source, director, ratio, input.spatialReferences);
  }
  const cameraScope = input.feedback?.trim() && input.previousPlan ? cameraRevisionScope(input.previousPlan, input.feedback.trim()) : undefined;
  const noteScope = input.feedback?.trim() && input.previousPlan ? strategyNoteScope(input.previousPlan, input.feedback.trim()) : undefined;
  const rhythmScope = input.feedback?.trim() && input.previousPlan ? strategyRhythmScope(input.previousPlan, input.feedback.trim()) : undefined;
  const actorScope = input.feedback?.trim() && input.previousPlan ? actorNoteScope(input.previousPlan, input.feedback.trim()) : undefined;
  const cutInScope = input.feedback?.trim() && input.previousPlan ? strategyCutInScope(input.previousPlan, input.feedback.trim()) : undefined;
  const proseScope = Boolean(noteScope || rhythmScope || actorScope || cutInScope);
  const endScope = input.feedback?.trim() && input.previousPlan ? endAxisScope(input.previousPlan, input.feedback.trim()) : undefined;
  const fixedScope = input.feedback?.trim() && input.previousPlan ? fixedAxisScope(input.previousPlan, input.feedback.trim()) : undefined;
  const axisScope = fixedScope || endScope;
  if ([noteScope, rhythmScope, actorScope, cutInScope, cameraScope, endScope, fixedScope].filter(Boolean).length > 1) throw new Error('策略说明、节奏说明、人物说明、切入说明、摄影字段和收尾光轴范围不能同时修订');
  let axisRevision: ShotPlan | undefined;
  const reuseSpatial = Boolean(cameraScope || proseScope || axisScope);
  const cameraProtection = proseScope ? { targets: [] } : cameraScope;
  if (reuseSpatial && (!input.previousPlan?.spatialProposal || input.spatialReferences === undefined)) throw new Error('旧方案缺少可重核的空间提案，无法仅修摄影字段');
  if (reuseSpatial) assertPreservedShotDetails(input.previousPlan!);
  const preservation = input.feedback?.trim() && input.previousPlan ? actorPreservationPrompt(input.previousPlan, input.feedback.trim())
    + photographyPreservationPrompt(input.previousPlan, input.feedback.trim(), Boolean(cameraScope)) + scopedCameraPrompt(input.previousPlan, cameraScope) : '';
  let layoutBinding = !reuseSpatial && input.spatialReferences !== undefined && input.previousPlan?.strategy.spatialLayout && preserves(input.feedback ?? '', '共享布局')
    ? await bindStrategyLayout(input.previousPlan.strategy.spatialLayout) : undefined;
  if (!reuseSpatial && input.spatialReferences !== undefined && !layoutBinding) {
    const layout = await stage(buildPlanningLayoutPrompt(source, director, ratio, input.spatialReferences), content => parsePlanningLayout(content, source));
    layoutBinding = await bindStrategyLayout(layout);
  }
  const baseStrategyPrompt = buildShootingStrategyPrompt(source, director, ratio, input.spatialReferences)
    + (previsConditions ? `\n【本轮显式设计条件】${JSON.stringify(previsConditions)}。按这些设计假设选择光轴与入画职责，摄影阶段还将按实际mm焦距验算水平光轴取景。不是实测，不证明人物/门扇/伞面遮挡已解决；不得改变假设迁就错误机位。` : '');
  const strategyPrompt = rhythmScope ? strategyRhythmPrompt(input.previousPlan!, rhythmScope, input.feedback!, source) : axisScope ? (fixedScope ? fixedAxisPrompt : endAxisPrompt)(input.previousPlan!, axisScope, input.feedback!, source) : noteScope ? strategyNotePrompt(input.previousPlan!, noteScope, input.feedback!, source) : (layoutBinding ? layoutReferencePrompt(baseStrategyPrompt, layoutBinding) : baseStrategyPrompt)
    + (layoutBinding ? `\n【本轮共享布局生成的无编号机位表】${JSON.stringify(cameraIntentOptions(layoutBinding.layout))}\ncameraIntent的全部坐标只能从position选取，连续路径遵循nextPositions。不改变layoutRef或布局来迁就路径。端点与连接检查不证明FOV或动态遮挡。\n【本轮实际人物候选】${JSON.stringify(spatialSiteOptions(layoutBinding.layout).filter(site => site.role === 'actor'))}\n策略中的人物位置意图必须能由本表落实，不假设目录外坐标；后续人物阶段才填写A编号。隔门对望或展示手持物须同时检查人物之间的观看关系，摄影机看到两人不证明两人互见。` : '')
    + (input.feedback?.trim() && input.previousPlan?.strategy?.coveragePlan ? `\n【人工修订意见】${input.feedback.trim()}\n【上版策略的只读坐标对照，历史C按原目录展开，完整原响应保留】${JSON.stringify(strategyRevisionContext(input.previousPlan.strategy, layoutBinding?.layout))}\n先重新检查连续覆盖组与路径，保留正确安排，不改变剧情事实。${preservation}` : '')
    + (input.feedback?.trim() && input.previousPlan?.strategy?.spatialLayout ? `\n【本轮机位程序设施方位，改布局后须重算，非可拍证明】${JSON.stringify(strategyCameraEvidence(layoutBinding?.layout ?? { ...input.previousPlan.strategy.spatialLayout,
      siteSelection: reuseSpatial ? input.previousPlan.strategy.spatialLayout.siteSelection : 'semantic-v5' }, input.previousPlan.strategy.scenes.map(s => s.sceneId)))}\n按columns读取表格，relations的anchorIndex从0开始指向anchors。此阶段无人位置输入，演员射线/穿越证据均为空，后续人物与摄影阶段另核。方位相对设施矩形，x东/y北，含marker；范围内或边界不推断外侧。这是坐标依据，不得用相反方位文字掩盖坐标，不证明画面左右、FOV或动态遮挡。` : '')
    + (!layoutBinding && input.previousPlan?.strategy?.spatialLayout?.geometryVersion === 2 ? `\n【修订前布局的本轮无编号机位坐标及连接】${JSON.stringify(cameraIntentOptions({ ...input.previousPlan.strategy.spatialLayout,
      siteSelection: reuseSpatial ? input.previousPlan.strategy.spatialLayout.siteSelection : 'semantic-v5' }))}\n策略阶段只写地标、实际坐标与连接路径，不输出C编号；摄影阶段才从同版目录选择C。若保持共享布局不变，cameraIntent.start/end及path坐标须从本表position选取，移动按nextPositions，不抄本表没有的历史坐标；改布局后必须重算。nextPositions只表示已声明地面/静态实体检查通过，不证明FOV、人体/门扇动态遮挡或全程可拍。` : '');
  const validateStrategy = (content: string) => {
      const strategy = parseShootingStrategy(content, source, true, input.spatialReferences !== undefined,
        reuseSpatial ? input.previousPlan?.strategy?.spatialLayout?.siteSelection : 'semantic-v5', input.spatialReferences !== undefined && !reuseSpatial, layoutBinding);
      if (input.previousPlan) assertScopedCameraGroups(input.previousPlan, strategy, cameraProtection);
      if (previsConditions && strategy.coveragePlan?.length !== previsConditions.cameraHeightsMeters.length) throw new Error('条件预演相机高度须逐组完整声明，不能猜测');
      assertRhythmRevision(source, input.feedback ?? '', { strategy });
      if (input.feedback && input.previousPlan) assertPhotographyPreservation(input.previousPlan, { strategy }, input.feedback);
      return strategy;
  };
  const strategy = cutInScope ? await stage(strategyCutInPrompt(input.previousPlan!, cutInScope, input.feedback!, source),
    content => validateStrategy(JSON.stringify(compileStrategyCutIn(content, input.previousPlan!, cutInScope))))
    : rhythmScope ? await stage(strategyPrompt, content => validateStrategy(JSON.stringify(compileStrategyRhythm(content, input.previousPlan!, rhythmScope))))
    : axisScope ? await stage(strategyPrompt, content => {
    const revised = (fixedScope ? compileFixedAxis : compileEndAxis)(content, input.previousPlan!, axisScope);
    const checked = validateStrategy(JSON.stringify(revised.strategy));
    axisRevision = { ...revised, strategy: checked };
    return checked;
  }) : noteScope ? await stage(strategyPrompt, content => validateStrategy(JSON.stringify(compileStrategyNote(content, input.previousPlan!, noteScope))))
    : cameraScope || actorScope ? validateStrategy(JSON.stringify(input.previousPlan!.strategy))
    : input.feedback?.trim() && input.previousPlan?.strategy && !input.previousPlan.strategy.coveragePlan && input.spatialReferences === undefined
      ? parseShootingStrategy(JSON.stringify(input.previousPlan.strategy), source) : await stage(strategyPrompt, validateStrategy);
  if (previsConditions && (strategy.spatialLayout?.geometryVersion !== 2 || !strategy.coveragePlan || input.spatialReferences === undefined)) throw new Error('条件预演必须有正式空间规划依据，不能回退无取景检查的路径');
  const revision = input.feedback?.trim() && input.previousPlan ? { previousPlanId: input.previousPlan.id, feedback: input.feedback.trim() } : undefined;
  let spatialProposal: ShotSpatialProposal | undefined;
  let blockingPrompt: string | undefined, framingPrompt: string | undefined;
  if (strategy.coveragePlan && strategy.spatialLayout?.geometryVersion === 2 && input.spatialReferences !== undefined) {
    const feedback = input.feedback?.trim() ? `\n【修订意见】${input.feedback.trim()}${preservation}` : '';
    blockingPrompt = buildBlockingProposalPrompt(source, strategy) + feedback;
    const validateBlocking = (content: string) => {
      const blocking = parseBlockingProposal(content, source, strategy);
      assertRhythmRevision(source, input.feedback ?? '', { blocking });
      return blocking;
    };
    const blocking = actorScope ? await stage(actorNotePrompt(input.previousPlan!, actorScope, input.feedback!, source),
      content => validateBlocking(JSON.stringify(compileActorNote(content, input.previousPlan!, actorScope))))
      : reuseSpatial ? validateBlocking(JSON.stringify(input.previousPlan!.spatialProposal!.blocking))
      : await stage(blockingPrompt, validateBlocking, buildProposalCorrectionPrompt);
    let endpointEvidence;
    try { endpointEvidence = assertStrategyOccupancy(strategy, blocking); }
    catch (cause) {
      if (!reuseSpatial) session.rejected.set(strategyPrompt, { content: JSON.stringify(strategy),
        reason: `${cause instanceof Error ? cause.message : '策略与人物端点不一致'}。已返回人物阶段保留，不由程序替你修改。逐人候选起止依据（各端分别看，空墙体不证明可拍）：${JSON.stringify(blocking.groups.map(g => ({ groupIndex: g.groupIndex,
          cameras: describeFrameSites(strategy.spatialLayout!, g.actors, [g.openingSceneId, g.endSceneId]).map(({ id: _id, anchors: _anchors, actorRayOverlaps: _overlaps, actorCameraCrossings: _crossings, ...site }) => site) })))}` });
      throw cause;
    }
    const intentBinding = strategy.cameraContract === 'camera-intent-v1' ? await bindFrameIntents(strategy, blocking) : undefined;
    framingPrompt = (intentBinding ? buildReferencedFramePrompt(source, strategy, blocking, intentBinding) : buildFrameProposalPrompt(source, strategy, blocking)) + feedback;
    if (previsConditions) framingPrompt += `\n【显式条件预演】${JSON.stringify(previsConditions)}。单位与传感器均为本轮设计假设，不是剧本实测。按水平光轴/相机高度及人物矩形包络验算实际mm焦距；全景需两端全身在画幅，其他景别仍不能把入画人物中心放在水平画外。动态门扇/伞面/人体另验，不把正forward当画幅。`;
    if (previsConditions && intentBinding) {
      const lensEvidence = intentBinding.groups.map((bound, i) => {
        // Probe-only frame: the model has not selected creative camera fields.
        const probe: FrameProposal['groups'][number] = { ...bound.frame, groupIndex: bound.groupIndex,
          lookAtAnchorIds: [], visibleCharacters: [], note: '只读条件试算，非摄影提案',
          camera: { shotSize: '全景', lens: '1mm', movement: '', composition: '', cameraZone: '', movePurpose: '' } };
        return { groupIndex: bound.groupIndex, ...conditionalLensEvidence(strategy.spatialLayout!, proposalRoute(blocking.groups[i], probe, strategy.spatialLayout!), probe, previsConditions, bound.groupIndex) };
      });
      framingPrompt += `\n【同版条件取景数值依据】${JSON.stringify(lensEvidence)}。焦距上限已包含实际光轴深度、偏心和相机高度，不使用到人物的斜距或默认人物垂直居中重算。此表不选择焦距、不保证手部/伞面可见；不能以微调俯仰假装满足本轮水平光轴条件。若自然焦段与策略的全身职责冲突，报告strategy_conflict重订拍法，不机械选极端焦段或改景别绕过目标。`;
    }
    if (endpointEvidence.length) framingPrompt += `\n【本轮策略与人物端点联合核对】${JSON.stringify(endpointEvidence)}。forward为声明方向点积，正值只证明在前半平面，不是FOV；right为同一光轴画面横向投影，正值在右、负值在左，接近零不定左右，两端分别读取。opening与ending分别对应两端，不交换墙体列表，不把空表说成全部可拍。`;
    let framing: FrameProposal;
    const validateFraming = (content: string) => {
      const parsed = parseFrameProposal(content, strategy, blocking, !proseScope && !axisScope, proseScope || axisScope ? undefined : intentBinding);
      if (previsConditions) parsed.groups.forEach((g, i) => assertConditionalFraming(conditionalFraming(strategy.spatialLayout!, proposalRoute(blocking.groups[i], g, strategy.spatialLayout!), g, previsConditions, i + 1), g.camera.shotSize));
      if (input.previousPlan) assertScopedCameras(input.previousPlan, parsed.groups.map((g, i) => {
        const route = proposalRoute(blocking.groups[i], g, strategy.spatialLayout!);
        return { camera: g.camera, cameraPath: route.cameraPath, frameNote: route.note, lookAtAnchorIds: route.lookAtAnchorIds, visibleCharacters: g.visibleCharacters, openingView: g.openingView, endingView: g.endingView };
      }), cameraProtection);
      return parsed;
    };
    try { framing = proseScope || axisScope ? validateFraming(JSON.stringify((axisRevision ?? input.previousPlan)!.spatialProposal!.framing))
      : await stage(framingPrompt, validateFraming, buildProposalCorrectionPrompt); }
    catch (cause) {
      if (cause instanceof FrameStrategyConflictError) session.rejected.set(strategyPrompt, { content: JSON.stringify(strategy),
        reason: `${cause.message}。该报告是模型提出的待核对冲突，不是程序证明所有机位不可拍；先核对完整候选表是否遗漏侧面机位，再决定是否调整连续光轴/路线或有依据的切点。不能为模型容量拆镜、挪人或删除原文。当前同版候选表：${describeSpatialSites(strategy.spatialLayout!)}。逐人起止取景依据（只查起止、不证明全程/FOV；不要求全部在场者入画）：${JSON.stringify(blocking.groups.map(g => ({ groupIndex: g.groupIndex, cameras: describeFrameSites(strategy.spatialLayout!, g.actors, [g.openingSceneId, g.endSceneId]) })))}` });
      throw cause;
    }
    spatialProposal = { version: 1, blocking, framing };
  }
  const planPrompt = (spatialProposal ? buildShotDetailsPrompt(source, director, ratio, strategy, spatialProposal) : buildShotPlanningPrompt(source, director, ratio, strategy))
    + preservation
    + (revision ? `\n【人工审阅意见】${revision.feedback}\n【上版待修方案】${JSON.stringify(input.previousPlan!.shots)}\n只修正被指出的问题；保留正确事实与拍法，重新完整输出方案并接受独立复核。` : '');
  let detailsContent: string | undefined;
  const validatePlan = (planContent: string) => {
    const parsed = parseShotPlan(planContent, source, director, ratio, modelCode, id, createdAt, strategy, input.spatialReferences, spatialProposal);
    if (revision) assertActorPreservation(input.previousPlan!, parsed, revision.feedback);
    if (revision) assertPhotographyPreservation(input.previousPlan!, parsed, revision.feedback);
    if (input.previousPlan) assertScopedCameras(input.previousPlan, parsed.shots.map((s, i) => ({ camera: s.camera, cameraPath: s.spatialRoute?.cameraPath ?? [],
      frameNote: s.spatialRoute?.note, lookAtAnchorIds: s.spatialRoute?.lookAtAnchorIds, visibleCharacters: parsed.spatialProposal?.framing.groups[i]?.visibleCharacters,
      openingView: parsed.spatialProposal?.framing.groups[i]?.openingView, endingView: parsed.spatialProposal?.framing.groups[i]?.endingView })), cameraProtection);
    assertRhythmRevision(source, input.feedback ?? '', parsed);
    const diagnostics = shotPlanDiagnostics(parsed);
    if (diagnostics.length) {
      const reason = `送审前发现镜头矛盾：${diagnostics.map(issue => `S${issue.shotIndex} ${issue.description}`).join('；')}`;
      // Details cannot edit a frame/strategy-owned note. Return the explicit
      // diagnostic to its owning stage before any paid independent review.
      if (framingPrompt && spatialProposal && diagnostics.some(issue => /camera\.|spatialRoute\.note|^spatialProposal\.framing\./.test(issue.field ?? ''))) {
        session.rejected.set(framingPrompt, { content: JSON.stringify(spatialProposal.framing), reason });
      }
      if (diagnostics.some(issue => /^(?:coveragePlan|scenes)\./.test(issue.field ?? ''))) session.rejected.set(strategyPrompt, { content: JSON.stringify(strategy), reason });
      throw new Error(reason);
    }
    return parsed;
  };
  const plan = reuseSpatial && spatialProposal
    ? validatePlan(JSON.stringify(compilePreservedShotDetails(axisRevision ?? input.previousPlan!, spatialProposal, strategy)))
    : await stage(planPrompt, content => {
      detailsContent = content;
      return validatePlan(spatialProposal ? JSON.stringify(compileShotDetails(content, strategy, spatialProposal, true)) : content);
    }, spatialProposal ? buildProposalCorrectionPrompt : buildShotPlanningCorrectionPrompt);
  const candidate = { ...plan, ...(previsConditions ? { previsConditions } : {}), ...(revision ? { revision: { ...revision, comparison: compareShotRevision(input.previousPlan!, plan) } } : {}) };
  // stage records returned parse failures separately from in-flight unknowns.
  // Each independent review scope gets at most one format repair. Successful
  // scopes stay cached; an unknown blocks all further paid stages.
  async function reviewOnce<T>(prompt: string, parse: (content: string) => T) {
    const repairPrefix = `${prompt}\n【上次响应已返回但未通过复核；本次只修订此阶段】`;
    const cachedRepairs = [...session.responses].filter(([key]) => {
      const [model, message] = JSON.parse(key) as [string, string];
      return model === modelCode && message.startsWith(repairPrefix);
    });
    // A continuation must reuse the one returned repair, including its failure;
    // changing the latest parse error cannot manufacture another paid repair.
    if (cachedRepairs.length > 1) throw new Error('该审阅阶段已有多份格式恢复记录，请核对原响应；未再次发送');
    if (cachedRepairs.length) return parse(cachedRepairs[0][1]);
    const run = () => stage(prompt, parse, buildShotPlanReviewCorrectionPrompt);
    try { return await run(); }
    catch (cause) {
      if (!session.rejected.has(prompt) || session.unknown.size) throw cause;
      return run();
    }
  }
  type Review = NonNullable<ShotPlan['review']>;
  function rejectCandidate(review: Pick<Review, 'issues' | 'shotChecks'> & {
    actionChecks?: Pick<NonNullable<Review['actionChecks']>[number], 'claimId' | 'verdict' | 'reason'>[];
  }, reason: string) {
    if (!reuseSpatial) session.rejected.set(planPrompt, { content: detailsContent ?? JSON.stringify({ shots: plan.shots }), reason });
    const claims = shotActionClaims(candidate);
    // review-rows uses global manifest indexes, even in a single-shot batch.
    const reportedIssues = review.issues.map(issue => {
      const numbered = /^claim ([1-9]\d*)(?=[\s（(:：『「])/i.exec(issue.description);
      const claim = numbered ? claims[Number(numbered[1]) - 1]
        : claims.find(c => ['『', '「', '：', ':', ' '].some(delimiter => issue.description.startsWith(`${c.id}${delimiter}`)));
      return { issue, claim: claim?.shotIndex === issue.shotIndex ? claim : undefined };
    });
    // Program-generated facts failures can override supported/staging/inherited.
    // Match the exact declaration, not arbitrary prose mentioning a camera/actor.
    const failedDeclarations = claims.filter(claim => review.issues.some(issue => issue.category === 'facts'
      && issue.shotIndex === claim.shotIndex && issue.description.startsWith(`${claim.field}「${claim.text}」：`)));
    if (spatialProposal && blockingPrompt && framingPrompt) {
      const fields = [...failedDeclarations.map(claim => claim.field), ...reportedIssues.flatMap(({ claim }) => claim ? [claim.field] : []),
        ...(review.actionChecks ?? []).filter(c => c.verdict === 'unsupported').map(c => claims.find(claim => claim.id === c.claimId)?.field ?? '')];
      const spaceDifferences = review.shotChecks.filter(check => check.expectedOpeningSceneId !== candidate.shots[check.shotIndex - 1].openingSceneId
        || check.expectedEndSceneId !== candidate.shots[check.shotIndex - 1].endSceneId);
      if (fields.some(field => /\.actors\./.test(field)) || spaceDifferences.length) session.rejected.set(blockingPrompt, { content: JSON.stringify(spatialProposal.blocking),
        reason: `${reason}${spaceDifferences.length ? `；独立审阅的起止空间差异须回到人物阶段核对，细化阶段不能修改此字段：${JSON.stringify(spaceDifferences.map(c => ({ groupIndex: c.shotIndex, expectedOpeningSceneId: c.expectedOpeningSceneId, expectedEndSceneId: c.expectedEndSceneId, openingSpace: c.openingSpace, endingSpace: c.endingSpace })))}` : ''}` });
      if (fields.some(field => /camera\.|spatialRoute\.(?:note|camera)/.test(field)) || review.issues.some(issue => issue.category === 'orientation' || issue.category === 'visibility')) session.rejected.set(framingPrompt, { content: JSON.stringify(spatialProposal.framing), reason });
    }
    const strategyDeclarations = claims.filter(claim => /^(?:scenes|coveragePlan)\./.test(claim.field));
    const strategyClaims = new Set(strategyDeclarations.map(claim => claim.id));
    const strategyReasons = [...review.issues.filter(issue => issue.category === 'strategy').map(issue => `S${issue.shotIndex} ${issue.description}`),
      // Review categories describe the failure, not the field's owner.
      ...reportedIssues.filter(({ claim }) => claim && strategyClaims.has(claim.id)).map(({ issue }) => issue.description),
      // A program-rejected staging/inherited verdict is still a failed strategy
      // declaration. Details cannot repair the upstream field that owns it.
      ...review.issues.filter(issue => issue.category === 'facts' && strategyDeclarations.some(claim =>
        issue.shotIndex === claim.shotIndex && issue.description.startsWith(`${claim.field}「${claim.text}」：`))).map(issue => issue.description),
      ...(review.actionChecks ?? []).filter(check => check.verdict === 'unsupported' && strategyClaims.has(check.claimId)).map(check => `${check.claimId}：${check.reason}`)];
    if (strategy.coveragePlan && strategyReasons.length) {
      session.rejected.set(strategyPrompt, { content: JSON.stringify(strategy), reason: [...new Set(strategyReasons)].join('；') });
    }
  }
  let returned;
  try {
    returned = await readShotReviewBatches(candidate, batch =>
      reviewOnce(buildShotReviewBatchPrompt(source, director, candidate, batch), content => parseShotReviewBatch(content, source, candidate, batch)));
  } catch (cause) {
    if (cause instanceof ShotReviewBatchRejected) {
      const { part } = cause.returned, claims = shotActionClaims(candidate);
      rejectCandidate({
        issues: part.issues, shotChecks: part.shotChecks,
        actionChecks: part.actionRows.map(row => ({ claimId: claims[row[0] - 1].id, verdict: row[1], reason: row[3] })),
      }, cause.message);
    }
    throw cause;
  }
  const review = returned.length ? combineShotReviewBatches(returned, source, candidate)
    : await reviewOnce(buildShotPlanReviewPrompt(source, director, candidate), content => parseShotPlanReview(content, source, candidate));
  const reviewed = { ...candidate, review };
  try { assertShotPlanReviewed(reviewed); }
  catch (cause) {
    rejectCandidate(review, cause instanceof Error ? cause.message : '事实或导演策略未通过');
    throw cause;
  }
  return reviewed;
}
