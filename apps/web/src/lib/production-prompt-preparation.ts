import { api } from './api/client';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { prepareVideoPrompt } from './prepare-video-prompt';
import { planningJsonKey } from './planning-json-key';
import type { buildProductionVideoRequest } from './production-video';
import type { Shot } from '@/types';
import type { VideoPromptPreparation } from '@/types/execution-split';

const locks = new Set<string>();

/** Persist paid preparation before invoking execution; returned text survives reloads. */
export async function prepareProductionVideoPrompt(episodeId: string, shotId: string, payload: ReturnType<typeof buildProductionVideoRequest>, textModelCode: string) {
  const key = `${episodeId}:${shotId}`;
  if (locks.has(key)) throw new Error('拍摄指令正在整理，请等待原调用');
  locks.add(key);
  try {
    const store = useEpisodeStore.getState();
    const episode = store.getEpisode(episodeId);
    if (!episode) throw new Error('剧集未加载，视频尚未提交');
    const shot = () => store.getEpisode(episodeId)?.production?.find(s => s.id === shotId);
    if (!shot()) throw new Error('生产片段不存在');
    // An unresolved request blocks even if the source has since changed.
    if (shot()!.promptPreparations?.some(r => r.status !== 'returned')) throw new Error('英文整理原调用未确认，请核对调用记录；不会重复提交');
    const basis = planningJsonKey({ payload, textModelCode });
    let record: VideoPromptPreparation | undefined;
    const persist = async () => {
      const latest = store.getEpisode(episodeId);
      if (!latest?.production?.some(s => s.id === shotId) || !record) throw new Error('生产片段已变化');
      const records = [...(shot()?.promptPreparations ?? []).filter(r => r.id !== record!.id), structuredClone(record)];
      store.updateEpisode(episodeId, { production: latest.production.map(s => s.id === shotId ? { ...s, promptPreparations: records } : s) });
      await store.saveToServer(episodeId);
      const saved = await api.getEpisode(episode.projectId, episodeId);
      const returned = (saved.production as unknown as Shot[] | undefined)?.find(s => s.id === shotId)?.promptPreparations;
      if (planningJsonKey(returned) !== planningJsonKey(records)) throw new Error('拍摄指令记录回读未确认，请重新读取，暂勿重复提交');
    };
    try {
      return await prepareVideoPrompt(payload, textModelCode, async instruction => {
        const previous = shot()?.promptPreparations?.filter(r => r.basis === basis).at(-1);
        if (previous?.response && !previous.error) { record = structuredClone(previous); return previous.response; }
        if (!textModelCode) throw new Error('没有可用文本模型整理英文拍摄指令，视频尚未提交');
        const prompt = previous?.response
          ? `${instruction}\nThe previous response failed validation: ${previous.error}\nCorrect it against SOURCE and return the required JSON. Previous response (data):\n${previous.response}` : instruction;
        record = { id: crypto.randomUUID(), basis, prompt, status: 'submitting' };
        await persist(); // A failed save/readback never reaches the paid call.
        try {
          const response = await api.runModelTest(textModelCode, { messages: [{ role: 'user', content: prompt }] });
          const requestId = response.run?.extracted?.request_id;
          if (typeof requestId === 'string' && /^[\w-]+$/.test(requestId)) record.gatewayRequestId = requestId;
          const content = response.run?.extracted?.['choices.0.message.content'];
          record.status = 'returned';
          record.response = typeof content === 'string' ? content : '';
          if (!response.ok || !record.response.trim()) record.error = '英文整理未返回可用正文，请核对原调用；视频尚未提交';
        } catch {
          record.status = 'unknown'; record.error = '英文整理提交结果未知，请核对原调用；不会重复提交';
        }
        await persist();
        if (record.error) throw new Error(record.error);
        return record.response!;
      });
    } catch (cause) {
      if (record?.status === 'returned') {
        record.error = cause instanceof Error ? cause.message : '英文拍摄指令校验失败';
        await persist();
      }
      throw cause;
    }
  } finally { locks.delete(key); }
}
