import { useState } from 'react';
import { api } from '@/lib/api/client';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { getEpisodeScriptText } from '@/config/script/script-parser';
import { generateExecutionSplit } from '@/lib/execution-split-runner';
import { applyExecutionSplit, withdrawExecutionSplit } from '@/lib/execution-split-units';
import { splitBasis } from '@/lib/execution-split';
import { planningJsonKey } from '@/lib/planning-json-key';
import { captureProductionTail } from '@/lib/production-tail';
import { previousExecutionPart } from '@/lib/execution-continuation';
import type { Episode, UnitItem } from '@/types';
import type { SplitTextRequest } from '@/types/execution-split';

const locks = new Set<string>();
const sourceOf = (episode: Episode) => {
  const project = useProjectStore.getState().getProject(episode.projectId);
  return getEpisodeScriptText(episode, project?.sourceVersions ?? [], project?.currentSourceVersion ?? 1);
};

/** Reuses the approved production layout. Each paid text stage is saved and
 * read back before invocation; a reload cannot erase an uncertain submission. */
export function useExecutionSplit(episode: Episode, modelCode: string, onSelected: (id: string) => void) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  const begin = async (unitId: string) => {
    const lock = `${episode.id}:${unitId}`;
    if (locks.has(lock)) return;
    locks.add(lock); setBusy(true); setError(undefined);
    try {
      if (!modelCode) throw new Error('请选择可用文本模型规划长镜分段');
      const store = useEpisodeStore.getState();
      await store.loadFromServer(episode.projectId, true);
      const initial = store.getEpisode(episode.id);
      const unit = initial?.executableUnits?.find(u => u.id === unitId);
      const card = initial?.directing?.find(c => unit?.shotIds[0] === c.id);
      const production = initial?.production?.find(s => s.id === unitId);
      if (!initial || !unit || !card || unit.shotIds.length !== 1 || unit.executionSlice) throw new Error('请选择单个尚未分段的物理长镜');
      if (!initial.executionTarget?.confirmed) throw new Error('请先确认当前执行目标');
      if (production?.takeVideoUrl || production?.productionRequests?.some(r => r.kind === 'video' || ['submitting', 'unknown', 'running'].includes(r.status))) throw new Error('已有视频或未结束任务，不能替换计划；请先查询原任务');
      const capacity = Math.min(15, initial.executionTarget.maxUnitSeconds), source = sourceOf(initial), basis = splitBasis(card, source, capacity);
      const targetKey = planningJsonKey(initial.executionTarget);
      const assertCurrent = () => {
        const current = store.getEpisode(episode.id), currentCard = current?.directing?.find(c => c.id === card.id);
        if (!current || !currentCard || planningJsonKey(current.executionTarget) !== targetKey || sourceOf(current) !== source || Math.min(15, current.executionTarget?.maxUnitSeconds ?? 0) !== capacity
          || splitBasis(currentCard, source, capacity) !== basis) throw new Error('规划期间原文、调度或执行目标已变化，未替换生产计划');
        return current;
      };
      const persist = async (requests: SplitTextRequest[]) => {
        const current = assertCurrent();
        store.updateEpisode(episode.id, { executableUnits: current.executableUnits?.map(u => u.id === unitId ? { ...u, splitTextRequests: structuredClone(requests) } : u) });
        await store.saveToServer(episode.id);
        const server = await api.getEpisode(episode.projectId, episode.id);
        const units = Array.isArray(server.executable_units) ? server.executable_units as unknown as UnitItem[] : [];
        if (planningJsonKey(units.find(u => u.id === unitId)?.splitTextRequests) !== planningJsonKey(requests)) throw new Error('分段调用记录回读未确认，请重新读取，暂勿重复提交');
      };
      const plan = await generateExecutionSplit({ card, source, capacity, id: crypto.randomUUID(), requests: unit.splitTextRequests ?? [] }, async (prompt, request) => {
        assertCurrent();
        const response = await api.runModelTest(modelCode, { messages: [{ role: 'user', content: prompt }] });
        const gatewayRequestId = response.run?.extracted?.request_id;
        if (typeof gatewayRequestId === 'string' && /^[\w-]+$/.test(gatewayRequestId)) request.gatewayRequestId = gatewayRequestId;
        const content = response.run?.extracted?.['choices.0.message.content'];
        if (!response.ok || typeof content !== 'string' || !content.trim()) throw new Error('分段模型未返回可用正文，请核对原调用，未自动重发');
        return content;
      }, persist);
      await store.loadFromServer(episode.projectId, true);
      const current = assertCurrent();
      const patch = applyExecutionSplit(current, unitId, plan);
      store.updateEpisode(episode.id, patch);
      await store.saveToServer(episode.id);
      const saved = await api.getEpisode(episode.projectId, episode.id);
      if (planningJsonKey(saved.executable_units) !== planningJsonKey(patch.executableUnits) || planningJsonKey(saved.production) !== planningJsonKey(patch.production)) throw new Error('连续分段保存结果未确认，请重新读取；未提交视频，勿重复规划');
      const first = patch.executableUnits?.find(u => u.executionSlice?.plan.id === plan.id);
      if (first) onSelected(first.id);
    } catch (cause) { setError(cause instanceof Error ? cause.message : '长镜分段失败，请核对原调用记录'); }
    finally { locks.delete(lock); setBusy(false); }
  };
  const recoverTail = async (unitId: string) => {
    if (busy) return;
    setBusy(true); setError(undefined);
    try {
      const store = useEpisodeStore.getState();
      await store.loadFromServer(episode.projectId, true);
      const current = store.getEpisode(episode.id)!;
      const previous = previousExecutionPart(current, unitId);
      if (!previous) throw new Error('当前片段没有连续前段');
      await captureProductionTail(episode.id, previous.id);
      await store.loadFromServer(episode.projectId, true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : '重取尾帧失败'); }
    finally { setBusy(false); }
  };
  const withdraw = async (unitId: string) => {
    if (busy) return;
    setBusy(true); setError(undefined);
    try {
      const store = useEpisodeStore.getState();
      await store.loadFromServer(episode.projectId, true);
      const patch = withdrawExecutionSplit(store.getEpisode(episode.id)!, unitId);
      store.updateEpisode(episode.id, patch); await store.saveToServer(episode.id);
      const saved = await api.getEpisode(episode.projectId, episode.id);
      if (planningJsonKey(saved.executable_units) !== planningJsonKey(patch.executableUnits) || planningJsonKey(saved.production) !== planningJsonKey(patch.production)) throw new Error('撤回结果未确认，请重新读取，不要重复操作');
      const original = patch.executableUnits?.find(u => u.executionSplitHistory?.length);
      if (original) onSelected(original.id);
    } catch (cause) { setError(cause instanceof Error ? cause.message : '撤回未确认'); }
    finally { setBusy(false); }
  };
  return { busy, error, begin, recoverTail, withdraw };
}
