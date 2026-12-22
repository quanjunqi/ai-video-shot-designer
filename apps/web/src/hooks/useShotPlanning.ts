import { useRef, useState } from 'react';
import { api } from '@/lib/api/client';
import { useStageModel } from '@/features/comic/useGatewayModels';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { getEpisodeScriptText } from '@/config/script/script-parser';
import { assertDirectorForPlanning, shotPlanBasis } from '@/lib/shot-planning';
import { createPlanningSession, generateReviewedShotPlan } from '@/lib/shot-planning-runner';
import { persistShotPlanning } from '@/lib/shot-planning-persistence';
import { sameJson } from '@/lib/scene-look-persistence';
import { samePlanningJsonKey } from '@/lib/planning-json-key';
import { StoryboardReadbackError } from '@/lib/storyboard-persistence';
import type { Episode } from '@/types';
import type { ShotPlan } from '@/types/shot-planning';
import { useAssetStore } from '@/stores/useAssetStore';
import { sceneSpatialReferences } from '@/lib/scene-spatial';
import { planningMessages } from '@/lib/planning-messages';

export function useShotPlanning(episode: Episode) {
  const { code } = useStageModel('directing', 'text', episode.id);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const lock = useRef(false), delivered = useRef<ShotPlan | undefined>(undefined);
  const session = useRef(createPlanningSession());
  const saveUnknown = useRef(false);
  const saveExpected = useRef<Episode['interpretation']>(undefined);
  const generate = async (feedback?: string) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      if (saveUnknown.current) {
        const saved = await api.getEpisode(episode.projectId, episode.id);
        if (!saveExpected.current || !sameJson(saved.interpretation, saveExpected.current)) throw new Error('方案保存结果仍未确认，本次仅查询，未重新提交或调用模型');
        await useEpisodeStore.getState().loadFromServer(episode.projectId, true);
        saveUnknown.current = false; delivered.current = undefined; session.current = createPlanningSession(); return;
      }
      if (!code) throw new Error('没有可用文本模型');
      const project = useProjectStore.getState().getProject(episode.projectId);
      const source = getEpisodeScriptText(episode, project?.sourceVersions, project?.currentSourceVersion);
      const director = episode.interpretation?.directorInterpretation, ratio = project?.aspectRatio ?? '9:16';
      const spatialReferences = sceneSpatialReferences(useAssetStore.getState().assets, episode.projectId, episode.id);
      assertDirectorForPlanning(director);
      if (episode.directing?.some(c => c.storyboardReview?.generation && !c.storyboardReview.generation.published
        && [c.storyboardReview.generation.start, c.storyboardReview.generation.end].some(f => ['submitting', 'running', 'unknown'].includes(f.status)))) throw new Error('仍有图片任务进行中或提交未知，请先核对原任务');
      let plan = samePlanningJsonKey(delivered.current?.basis, shotPlanBasis(source, director, ratio, spatialReferences))
        && delivered.current.modelCode === code
        && (delivered.current.revision?.feedback ?? '') === (feedback?.trim() ?? '') ? delivered.current : undefined;
      if (!plan) {
        plan = await generateReviewedShotPlan({ source, director, ratio, spatialReferences, modelCode: code, id: crypto.randomUUID(), createdAt: new Date().toISOString(), previousPlan: episode.interpretation?.shotPlanning?.candidate, feedback }, async prompt => {
          const response = await api.runModelTest(code, { messages: planningMessages(prompt) });
          if (!response.ok) throw new Error('镜头规划调用未成功，请查调用记录，勿自动重发');
          const content = response.run?.extracted?.['choices.0.message.content'];
          if (typeof content !== 'string') throw new Error('镜头规划未返回文本');
          return content;
        }, session.current);
        delivered.current = plan;
      }
      const current = useEpisodeStore.getState().getEpisode(episode.id);
      const latestProject = useProjectStore.getState().getProject(episode.projectId);
      if (!current || !sameJson(current.directing, episode.directing) || !sameJson(current.interpretation, episode.interpretation)
        || !samePlanningJsonKey(plan.basis, shotPlanBasis(getEpisodeScriptText(current, latestProject?.sourceVersions, latestProject?.currentSourceVersion), current.interpretation?.directorInterpretation, latestProject?.aspectRatio ?? '9:16', sceneSpatialReferences(useAssetStore.getState().assets, episode.projectId, episode.id)))) throw new Error('生成期间创作依据已变化，候选未覆盖旧镜头');
      const prior = current.interpretation?.shotPlanning;
      const candidateHistory = [...(prior?.candidateHistory ?? []), ...(prior?.candidate && prior.candidate.id !== plan.id ? [prior.candidate] : [])];
      saveExpected.current = { ...current.interpretation!, shotPlanning: { ...prior, history: prior?.history ?? [], candidateHistory, candidate: plan } };
      await persistShotPlanning(current, { interpretation: saveExpected.current });
      await useEpisodeStore.getState().loadFromServer(episode.projectId, true);
      delivered.current = undefined;
      session.current = createPlanningSession();
    } catch (cause) {
      if (cause instanceof StoryboardReadbackError) saveUnknown.current = true;
      setError(cause instanceof Error ? cause.message : '镜头规划失败');
    }
    finally { lock.current = false; setBusy(false); }
  };
  return { generate, busy, error };
}
