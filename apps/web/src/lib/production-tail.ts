import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { extractLastFrameBlob, uploadBoundaryFrame } from './tail-frame';
import { api } from './api/client';
import { planningJsonKey } from './planning-json-key';
import type { Shot } from '@/types';
import { frameCastReviewKey } from './frame-cast';
import { nativeFrameModel } from './production-native-frames';

/** Extract only an accepted take and bind the uploaded frame to that exact
 * take. An in-flight retake or rejection cannot receive the old video's tail. */
export async function captureProductionTail(episodeId: string, shotId: string) {
  const store = useEpisodeStore.getState(), episode = store.getEpisode(episodeId);
  const shot = episode?.production?.find(s => s.id === shotId);
  if (!episode || !shot?.takeVideoUrl || shot.takeStatus !== 'accepted') throw new Error('请先核对并采纳前生成段的真实视频');
  const cast = frameCastReviewKey(shot.takeFrameCastReview);
  if ((nativeFrameModel(episode.executionTarget?.modelCode ?? '') || shot.takeFrameCastReview)
    && (!shot.takeFrameCastReview || cast !== frameCastReviewKey(shot.frameCastReview))) throw new Error('视频的人物核对来源缺失或已变化，不能抽尾帧续拍');
  const source = { videoUrl: shot.takeVideoUrl, sourcePrompt: shot.takeKeyframeSourcePrompt, referenceSource: shot.takeReferenceSource };
  const blob = await extractLastFrameBlob(shot.takeVideoUrl, window.location.origin);
  if (!blob) throw new Error('真实尾帧抽取失败，请重取尾帧；未生成替代图片');
  const url = await uploadBoundaryFrame({ projectId: episode.projectId, episodeId, shotIndex: shot.index, blob });
  if (!url) throw new Error('真实尾帧上传失败，请重取尾帧；未提交视频');
  const latest = store.getEpisode(episodeId), current = latest?.production?.find(s => s.id === shotId);
  if (current?.takeStatus !== 'accepted' || current.takeVideoUrl !== source.videoUrl || current.takeKeyframeSourcePrompt !== source.sourcePrompt || current.takeReferenceSource !== source.referenceSource || frameCastReviewKey(current.takeFrameCastReview) !== cast || (shot.takeFrameCastReview && frameCastReviewKey(current.frameCastReview) !== cast)) throw new Error('抽帧期间前段Take已变化，未绑定旧尾帧');
  store.updateEpisode(episodeId, { production: latest?.production?.map(s => s.id === shotId ? { ...s, tailFrameUrl: url, tailFrameSource: source } : s) });
  await store.saveToServer(episodeId);
  const saved = await api.getEpisode(episode.projectId, episodeId);
  const shots = Array.isArray(saved.production) ? saved.production as unknown as Shot[] : [];
  const returned = shots.find(s => s.id === shotId);
  if (returned?.takeStatus !== 'accepted' || returned.takeVideoUrl !== source.videoUrl || returned.tailFrameUrl !== url
    || planningJsonKey(returned.tailFrameSource) !== planningJsonKey(source)) throw new Error('尾帧保存回读未确认，请重新读取，暂勿提交后段');
  return url;
}
