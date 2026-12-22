import { useRef, useState } from 'react';
import { assertShotBlocking } from '@/lib/shot-blocking';
import { sameJson } from '@/lib/scene-look-persistence';
import { toast } from 'sonner';
import type { Episode, ShotCard } from '@/types';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { useStageModel } from '@/features/comic/useGatewayModels';
import { getEpisodeScriptText } from '@/config/script/script-parser';
import { buildExecutableUnits } from '@/mocks/directing';
import { buildInterpretation } from '@/mocks/assets';
import { api } from '@/lib/api/client';
import { applyDirectingDesign, buildDirectingCorrectionPrompt, buildDirectingDesignPrompt, linkDirectingStates } from '@/lib/directing-design';
import { applyPropRegistry, buildPropRegistryCorrectionPrompt, buildPropRegistryPrompt, isClassifiedPropRegistry, preservePropIdentities, scriptSourceHash } from '@/lib/prop-registry';
import type { PropRegistry } from '@/types/prop-continuity';
import { assertDirectingSourceReview, buildDirectingSourceReviewPrompt } from '@/lib/directing-source-review';
import { assertShotPlanCurrent, materializeShotPlan } from '@/lib/shot-planning';
import { assertShotPlanReviewed } from '@/lib/shot-plan-review';
import { StoryboardReadbackError } from '@/lib/storyboard-persistence';
import { persistShotPlanning } from '@/lib/shot-planning-persistence';
import type { ShotPlan } from '@/types/shot-planning';
import { useAssetStore } from '@/stores/useAssetStore';
import { assertSpatialApproved, assertSpatialReferencesCurrent, sceneSpatialReferences } from '@/lib/scene-spatial';

export function useDirectingDesign(episode: Episode) {
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const validatedDesigns = useRef(new Map<string, ShotCard[]>());
  const structuralDesigns = useRef(new Map<string, { content: string; cards: ShotCard[] }>());
  const validatedRegistries = useRef(new Map<string, PropRegistry>());
  const rejectedDesigns = useRef(new Map<string, { content: string; reason: string }>());
  const rejectedRegistries = useRef(new Map<string, { content: string; reason: string }>());
  const inFlight = useRef(false);
  const { code } = useStageModel('directing', 'text', episode.id);
  const generate = async (onlyShotId?: string, plan?: ShotPlan) => {
    if (inFlight.current) return;
    if (!code) { setError('没有可用文本模型，请在模型配置启用'); return; }
    const project = useProjectStore.getState().getProject(episode.projectId);
    const source = getEpisodeScriptText(episode, project?.sourceVersions, project?.currentSourceVersion);
    const globalSource = project?.sourceVersions.find((v) => v.version === project.currentSourceVersion)?.text;
    if (!globalSource?.trim()) { setError('项目完整剧本尚未加载，无法建立跨集道具身份表，请加载项目后再生成'); return; }
    const registrySource = globalSource && episode.sourceSpan.end > episode.sourceSpan.start
      ? globalSource.slice(0, episode.sourceSpan.start) + source + globalSource.slice(episode.sourceSpan.end) : source;
    if (!source.trim()) { setError('没有剧本原文，无法生成分镜'); return; }
    if (!onlyShotId) {
      try {
        if (!plan || episode.interpretation?.shotPlanning?.candidate?.id !== plan.id) throw new Error('请先生成并评审镜头方案，再采纳设计调度');
        assertShotPlanCurrent(plan, source, episode.interpretation?.directorInterpretation, project?.aspectRatio ?? '9:16', plan.spatialReferences === undefined ? undefined : sceneSpatialReferences(useAssetStore.getState().assets, episode.projectId, episode.id));
        assertShotPlanReviewed(plan);
        assertSpatialApproved(plan.strategy?.spatialLayout ? { layout: plan.strategy.spatialLayout, approvedKey: plan.spatialApproval } : undefined);
      } catch (cause) { setError(cause instanceof Error ? cause.message : '镜头方案无效'); return; }
    }
    try {
      for (const card of (episode.directing ?? []).filter(card => card.id === onlyShotId)) {
        assertSpatialApproved(card.planning?.spatialBinding);
        assertSpatialReferencesCurrent(card.planning?.spatialBinding, useAssetStore.getState().assets);
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : '共享空间依据失效'); return; }
    inFlight.current = true;
    setGenerating(true);
    setError(null);
    let original = episode.directing;
    try {
      const readText = async (prompt: string, label = '分镜调度') => {
        const response = await api.runModelTest(code, { messages: [{ role: 'user', content: prompt }] });
        if (!response.ok) throw new Error(`${label}调用未成功，请核对调用记录`);
        const content = response.run?.extracted?.['choices.0.message.content'];
        if (typeof content !== 'string' || !content.trim()) throw new Error(`模型没有返回可用的${label}`);
        return content;
      };
      const registryPrompt = buildPropRegistryPrompt(registrySource);
      const registryKey = JSON.stringify([code, registryPrompt]);
      const sourceHash = await scriptSourceHash(registrySource);
      let registry = validatedRegistries.current.get(registryKey);
      if (!registry) {
        const known = useEpisodeStore.getState().episodes?.filter((e) => e.projectId === episode.projectId)
          .flatMap((e) => e.directing ?? []).flatMap(card => [card.propContinuity?.registry, card.storyboardReview?.designDraft?.registry])
          .filter(candidate => candidate?.sourceHash === sourceHash) ?? [];
        const saved = known.find(candidate => isClassifiedPropRegistry(candidate));
        const rejected = rejectedRegistries.current.get(registryKey);
        const content = saved && !rejected ? JSON.stringify({ props: saved.props.map(prop => ({ ...prop, appearanceFacts: prop.appearanceFacts ?? prop.appearance.split('；').filter(Boolean) })) }) : await readText(rejected
          ? buildPropRegistryCorrectionPrompt(registryPrompt, rejected.content, rejected.reason) : registryPrompt, '道具身份表');
        try {
          registry = preservePropIdentities(applyPropRegistry(registrySource, sourceHash, content), known[0]);
          if (!isClassifiedPropRegistry(registry)) throw new Error('身份表缺少资产归属assetRole，请按原文为每个实体分类');
        } catch (cause: unknown) {
          rejectedRegistries.current.set(registryKey, { content, reason: cause instanceof Error ? cause.message : '身份表内容校验失败' });
          throw cause;
        }
        validatedRegistries.current.set(registryKey, registry);
      }
      // Keep paid registry output across navigation even if a later shot is rejected.
      const registryCardId = onlyShotId;
      if (registryCardId) {
        const current = useEpisodeStore.getState().getEpisode(episode.id);
        const selected = current?.directing?.find(card => card.id === registryCardId);
        if (!selected || current!.directing !== original) throw new Error('生成期间镜头已变化，请重新核对');
        if (!sameJson(selected.storyboardReview?.designDraft?.registry, registry)) {
          await useEpisodeStore.getState().saveDirectingShot(episode.id, { ...selected, storyboardReview: { ...(selected.storyboardReview ?? { revisions: [] }), designDraft: { registry } } }, original!);
          original = useEpisodeStore.getState().getEpisode(episode.id)?.directing;
        }
      }
      const skeleton = onlyShotId ? (episode.directing ?? []).filter(card => card.id === onlyShotId)
        : materializeShotPlan(episode, plan!, source, project?.aspectRatio ?? '9:16');
      if (!skeleton.length) throw new Error('镜头不存在');
      const sceneIds = [...new Set(skeleton.map((card) => card.sceneId))];
      const designed: ShotCard[] = [];
      // 逐镜控制输出体积；重试只复用同模型、同完整提示词的已校验结果。
      // HTTP错误不自动重发，全部镜头校验通过后才替换旧镜头。
      for (const card of skeleton) {
        const cards = [card];
        let previous = designed.at(-1);
        if (onlyShotId && !previous) {
          const index = episode.directing!.findIndex(item => item.id === card.id);
          const candidate = episode.directing![index - 1];
          if (candidate) { try { assertShotBlocking([candidate]); previous = candidate; } catch { /* 默认调度不充当已知收尾。 */ } }
        }
        const basePrompt = buildDirectingDesignPrompt(source, cards, episode.interpretation?.directorInterpretation, previous, registry);
        const rejectedKey = JSON.stringify([code, basePrompt]);
        const rejected = rejectedDesigns.current.get(rejectedKey);
        const prompt = rejected ? buildDirectingCorrectionPrompt(basePrompt, rejected.content, rejected.reason) : basePrompt;
        const cacheKey = JSON.stringify([code, prompt]);
        const cached = validatedDesigns.current.get(cacheKey);
        if (cached) { designed.push(...cached); continue; }
        const structural = structuralDesigns.current.get(cacheKey);
        const content = structural?.content ?? await readText(prompt);
        let validated: ShotCard[];
        try {
          validated = structural?.cards ?? applyDirectingDesign(cards, content, registry, previous, source);
        } catch (cause: unknown) {
          rejectedDesigns.current.set(rejectedKey, { content, reason: cause instanceof Error ? cause.message : '分镜内容校验失败' });
          throw cause;
        }
        structuralDesigns.current.set(cacheKey, { content, cards: validated });
        const reviewPrompt = buildDirectingSourceReviewPrompt(registrySource, validated, previous);
        const reviewContent = await readText(reviewPrompt, '原文复核');
        try {
          assertDirectingSourceReview(registrySource, validated, reviewContent);
        } catch (cause: unknown) {
          rejectedDesigns.current.set(rejectedKey, { content, reason: cause instanceof Error ? cause.message : '原文复核失败' });
          throw cause;
        }
        validatedDesigns.current.set(cacheKey, validated);
        designed.push(...validated);
      }
      if (useEpisodeStore.getState().getEpisode(episode.id)?.directing !== original) {
        throw new Error('生成期间镜头已被编辑，本次结果未覆盖现有镜头');
      }
      const latest = useEpisodeStore.getState().getEpisode(episode.id);
      const latestProject = useProjectStore.getState().getProject(episode.projectId);
      if (!latest || getEpisodeScriptText(latest, latestProject?.sourceVersions, latestProject?.currentSourceVersion) !== source
        || latestProject?.currentSourceVersion !== project?.currentSourceVersion
        || !sameJson(latest.interpretation?.directorInterpretation, episode.interpretation?.directorInterpretation)
        || latestProject?.aspectRatio !== project?.aspectRatio) {
        throw new Error('生成期间剧本源文已变化，本次结果未覆盖现有镜头');
      }
      if (onlyShotId) {
        assertSpatialReferencesCurrent(designed[0].planning?.spatialBinding, useAssetStore.getState().assets);
        const changed = { ...designed[0], storyboardReview: latest?.directing?.find(card => card.id === onlyShotId)?.storyboardReview, status: 'AWAITING_USER' as const };
        if (!sameJson(changed.acting.dialog, skeleton[0].acting.dialog) || !sameJson(changed.event.steps, skeleton[0].event.steps)) throw new Error('镜头事实发生非预期变化');
        await useEpisodeStore.getState().saveDirectingShot(episode.id, changed, original!);
        toast.success('本镜调度已设计并保存，请核对朝向与动作起止；其他镜头和旧画面保留');
        return;
      }
      if (latest.interpretation?.shotPlanning?.candidate?.id !== plan!.id) throw new Error('候选方案已变化，本次调度未覆盖旧镜头');
      assertShotPlanCurrent(plan!, source, episode.interpretation?.directorInterpretation, project?.aspectRatio ?? '9:16', plan!.spatialReferences === undefined ? undefined : sceneSpatialReferences(useAssetStore.getState().assets, episode.projectId, episode.id));
      const base = { ...episode, directing: linkDirectingStates(designed) };
      const facts = buildInterpretation(episode, project, episode.executionTarget);
      await persistShotPlanning(latest!, {
        directing: base.directing,
        executableUnits: buildExecutableUnits(base, episode.executionTarget),
        interpretation: { ...latest!.interpretation!, facts: facts.facts, constraints: facts.constraints, rawFacts: facts.rawFacts, breakdown: facts.breakdown,
          shotPlanning: { candidateHistory: latest!.interpretation?.shotPlanning?.candidateHistory, applied: plan, history: [...(latest!.interpretation?.shotPlanning?.history ?? []), { at: new Date().toISOString(), plan: latest!.interpretation?.shotPlanning?.applied, cards: original ?? [], units: latest!.executableUnits }] } },
        counts: { scenes: sceneIds.length, characters: new Set(designed.flatMap((card) => card.world.characters.map((character) => character.name))).size, pendingReview: designed.length },
      });
      await useEpisodeStore.getState().loadFromServer(episode.projectId, true);
      toast.success('分镜调度已由文本模型生成，请检查人物朝向、道具与动作衔接');
    } catch (cause: unknown) {
      setError(cause instanceof StoryboardReadbackError ? cause.message
        : `${cause instanceof Error ? cause.message : '分镜生成失败'}。本次未替换旧镜头；重试可能新增模型调用。`);
    } finally { inFlight.current = false; setGenerating(false); }
  };
  return { generating, error, generatePlan: (plan: ShotPlan) => generate(undefined, plan), generateShot: (id: string) => generate(id) };
}
