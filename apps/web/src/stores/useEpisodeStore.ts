// 剧集（剧集 ≠ 场次 ≠ Shot ≠ Unit；拆集候选可编辑，锁定后为正式）
import { persistEpisodeScript, scriptDigest, type ScriptEditRequest } from '@/lib/script-persistence';
import { shotReviewToken } from '@/lib/storyboard-review';
import { persistStoryboard, StoryboardReadbackError } from '@/lib/storyboard-persistence';
import type { StoryboardReview } from '@/types/storyboard-review';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Episode, Interpretation, SceneLookBinding, ShotCard } from '@/types';
import { persistSceneLook, sameJson, SceneLookReadbackError } from '@/lib/scene-look-persistence';
import { INITIAL_EPISODES, buildSplitCandidates, buildEpisodesFromCandidates, type SplitCandidate } from '@/mocks/episodes';
import { useProjectStore } from '@/stores/useProjectStore';
import { useAssetStore } from '@/stores/useAssetStore';
import { mockHash } from '@/lib/hash';
import { api, ApiError, type ServerEpisode } from '@/lib/api/client';

/**
 * 清洗持久化的剧集数据。
 *
 * 历史数据里出现过两类畸形：
 * - 数组里混进 null（`executableUnits: [null]`、`performance: [null]`），
 *   阶段门槛 `.every((u) => u.assets...)` / `.status` 当场抛 TypeError，整页被 error boundary 吃掉；
 * - 单元缺 `assets` / `prompt`，同样会在门槛或单元页崩。
 *
 * 只丢脏元素、补空数组，不伪造业务内容。
 */
const EPISODE_ARRAY_FIELDS = ['performance', 'sceneVariants', 'directing', 'executableUnits', 'production'] as const;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function sanitizeEpisode(episode: Episode): Episode {
  const next: Episode = { ...episode };
  for (const field of EPISODE_ARRAY_FIELDS) {
    const value = next[field];
    if (value === undefined || value === null) continue;
    if (!Array.isArray(value)) {
      delete next[field];
      continue;
    }
    const cleaned = value.filter(isObject);
    if (field === 'executableUnits') {
      next.executableUnits = cleaned.map((unit) => {
        const item = unit as unknown as import('@/types').UnitItem;
        return {
          ...item,
          assets: Array.isArray(item.assets) ? item.assets.filter(isObject) : [],
        };
      });
    } else {
      (next as unknown as Record<string, unknown>)[field] = cleaned;
    }
  }
  return next;
}


interface EpisodeState {
  saveDirectingShot(id: string, shot: ShotCard, expected: ShotCard[]): Promise<void>;
  saveStoryboardReview(id: string, shotId: string, review: StoryboardReview): Promise<void>;
  refreshStoryboard(id: string): Promise<void>;
  saveSceneLook(id: string, sceneId: string, binding: SceneLookBinding): Promise<void>;
  refreshSceneLookSettings(id: string): Promise<void>;
  episodes: Episode[];
  splitToCandidates(projectId: string, candidates: SplitCandidate[]): void;
  updateCandidate(id: string, patch: { title?: string; summary?: string; sourceSpan?: { start: number; end: number }; scriptDraft?: string }): void;
  confirmSplit(projectId: string): Promise<string[]>; // 锁定候选为正式剧集，返回 episodeIds
  updateEpisode(id: string, patch: Partial<Episode>): void;
  /**
   * 插入剧集并并入源剧本（产生新版本留档）：
   * - 在「第 afterIndex 集之后」插入（0=最前，N=末尾追加）
   * - 内容并入源版本 → 新版本 v+1，插入点之后的剧集 sourceSpan 自动偏移 +insertLen
   * - 插入点之后的剧集 index 自动 +1 顺延（id 不变，稳定身份）
   * 返回新集 id
   */
  insertEpisode(projectId: string, input: { afterIndex: number; title: string; content: string }): string;
  /**
   * 删除剧集（与插入对称）：
   * - 本集内容从源剧本移除 → 新版本 v+1（含插入时的 \n\n 分隔）
   * - 被删集之后的剧集 sourceSpan 前移 -deletedLen、index -1 顺延
   * - 本集资产（角色/道具/场景）级联删除
   */
  deleteEpisode(episodeId: string): void;
  /**
   * 修订单集剧本（与插入/删除对称）：
   * - 用新内容替换源版本中该集 sourceSpan 区间 → 新版本 v+1
   * - 该集 span 更新为新长度，后续剧集 sourceSpan 自动偏移 delta
   * - 清空该集 scriptDraft（已合并入源版本）
   */
  reviseEpisodeScript(episodeId: string, newScript: string): Promise<void>;
  saveScriptDraft(episodeId: string, newScript: string): Promise<void>;
  clearScriptDraft(episodeId: string): Promise<void>;
  editScript(episodeId: string, action: ScriptEditRequest['action'], content: string): Promise<void>;
  setInterpretation(id: string, interpretation: Interpretation): void;
  getEpisodesByProject(projectId: string): Episode[];
  getEpisode(id: string): Episode | undefined;
  removeEpisodesByProject(projectId: string): void;
  // 后端同步
  loadFromServer(projectId: string, strict?: boolean): Promise<void>;
  saveToServer(id: string): Promise<void>;
  createOnServer(projectId: string, episodeId: string): Promise<void>;
  deleteFromServer(projectId: string, episodeId: string): Promise<void>;
}

export const useEpisodeStore = create<EpisodeState>()(
  persist(
    (set, get) => ({
      episodes: INITIAL_EPISODES,

      splitToCandidates(projectId, candidates) {
        const fresh = buildEpisodesFromCandidates(projectId, candidates);
        set((s) => {
          const rest = s.episodes.filter((e) => e.projectId !== projectId);
          return { episodes: [...rest, ...fresh] };
        });
      },

      updateCandidate(id, patch) {
        set((s) => ({
          episodes: s.episodes.map((e) => (e.id === id ? { ...e, ...patch } : e)),
        }));
      },

      async confirmSplit(projectId) {
        const eps = get().getEpisodesByProject(projectId);
        const project = useProjectStore.getState().getProject(projectId);
        const source = project?.sourceVersions.find(v => v.version === project.currentSourceVersion)?.text;
        if (!source?.trim() || eps.length === 0) throw new Error('源剧本或分集候选缺失，请重新读取后核对');
        let cursor = 0;
        for (const ep of eps) {
          const { start, end } = ep.sourceSpan;
          // 手工插集的两字符空白分隔符不归任何集；只允许真实空白，不能吞正文。
          const separator = start > cursor && cursor > 0 && start - cursor <= 2 && !source.slice(cursor, start).trim();
          if (!Number.isInteger(start) || !Number.isInteger(end) || (start !== cursor && !separator) || end <= start || end > source.length) {
            throw new Error('分集原文范围存在重叠、缺口或越界，请重新拆集并核对');
          }
          cursor = end;
        }
        if (cursor !== source.length) throw new Error('分集未覆盖完整原文，请重新拆集并核对');
        const ids = eps.map((e) => e.id);
        const saved = await api.listEpisodes(projectId);
        if (saved.items.some(ep => !ids.includes(ep.id))) {
          throw new Error('服务端仍有旧分集，请先核对并移除旧剧集，或新建项目复验；本次未覆盖旧记录');
        }
        // 锁定拆集时，将剧集创建到后端（如果还不存在）
        await Promise.all(eps.map((ep) => get().createOnServer(projectId, ep.id)));
        return ids;
      },

      updateEpisode(id, patch) {
        if (patch.directing && (storyboardWrites.has(id) || storyboardUnknown.has(id))) throw new Error('镜头画面正在保存或结果未知，请先重新读取镜头');
        set((s) => ({
          episodes: s.episodes.map((e) => {
            if (e.id !== id) return e;
            const directing = patch.directing?.map(card => {
              const previous = e.directing?.find(item => item.id === card.id);
              return previous?.status === 'USER_APPROVED' && 'camera' in previous && 'camera' in card && shotReviewToken(previous, '') !== shotReviewToken(card, '')
                ? { ...card, status: 'AWAITING_USER' as const } : card;
            });
            return { ...e, ...patch, ...(directing ? { directing } : {}) };
          }),
        }));
        // 自动同步到后端（防抖：避免频繁请求）
        const ep = get().getEpisode(id);
        if (ep) {
          debouncedSave(ep.projectId, id);
        }
      },

      insertEpisode(projectId, input) {
        const content = input.content.trim();
        if (!content) throw new Error('剧集内容不能为空');
        const eps = get().getEpisodesByProject(projectId);
        const p = useProjectStore.getState().getProject(projectId);
        if (!p) throw new Error('项目不存在');
        const sourceText = p.sourceVersions[p.currentSourceVersion - 1]?.text ?? '';
        const afterIndex = Math.max(0, Math.min(input.afterIndex, eps.length));

        // 1) 插入文本偏移：0=最前；N=末尾；否则 = 第 afterIndex 集的原文终点
        const offset =
          afterIndex === 0
            ? 0
            : afterIndex >= eps.length
              ? sourceText.length
              : (eps.find((e) => e.index === afterIndex)?.sourceSpan.end ?? sourceText.length);

        // 2) 新版本 = 原文在 offset 处插入内容（\n\n 分隔）；插入点之后的原文整体后移 insertLen
        const insertLen = content.length + 2; // '\n\n'
        const newText = sourceText.slice(0, offset) + '\n\n' + content + sourceText.slice(offset);
        const last = p.sourceVersions[p.sourceVersions.length - 1];
        const nextVersion = (last?.version ?? p.currentSourceVersion) + 1;

        // 3) 并入源剧本：新版本留档，旧版本可追溯
        useProjectStore.getState().updateProject(projectId, {
          sourceVersions: [
            ...p.sourceVersions,
            { version: nextVersion, text: newText, hash: mockHash(newText), uploadedAt: Date.now() },
          ],
          currentSourceVersion: nextVersion,
        });

        // 4) 重映射已有剧集：插入点（含 offset）之后 span 整体偏移；index > afterIndex 顺延
        // 最前插入：分隔符放在新集末尾，新集 span 从 0 开始；中间/末尾插入：分隔符在新集开头，span 从 offset+2 开始
        const newSpan =
          afterIndex === 0
            ? { start: 0, end: content.length }
            : { start: offset + 2, end: offset + 2 + content.length };
        const remapped: Episode[] = eps.map((e) => {
          const patch: Partial<Episode> = {};
          if (e.sourceSpan.start >= offset) {
            patch.sourceSpan = { start: e.sourceSpan.start + insertLen, end: e.sourceSpan.end + insertLen };
          }
          if (e.index > afterIndex) {
            patch.index = e.index + 1;
          }
          return { ...e, ...patch };
        });

        // 5) 新集：稳定 id（不与既有 id 冲突），index = afterIndex+1；内容已在源版本，scriptDraft 留空
        const scenes = (content.match(/(?:场次|场景)\s*[:：]?\s*\d+(?:-\d+)?/g) ?? []).length;
        const person = content.match(/人物\s*[:：]\s*[^\n]+/)?.[0] ?? '';
        const characters = person ? person.split(/[,，、]/).filter(Boolean).length : 0;
        const newId = `${projectId}-ep-ins-${Date.now().toString(36)}`;
        const episode: Episode = {
          id: newId,
          projectId,
          index: afterIndex + 1,
          title: input.title.trim() || `第 ${afterIndex + 1} 集`,
          summary: '',
          sourceSpan: newSpan,
          stage: 'analyze',
          status: 'pending',
          counts: { scenes, characters, pendingReview: 0 },
          createdAt: Date.now(),
        };

        set((s) => ({
          episodes: [...s.episodes.filter((e) => e.projectId !== projectId), ...remapped, episode],
        }));
        return newId;
      },

      deleteEpisode(episodeId) {
        const target = get().getEpisode(episodeId);
        if (!target) return;
        const projectId = target.projectId;
        const p = useProjectStore.getState().getProject(projectId);
        const eps = get().getEpisodesByProject(projectId).sort((a, b) => a.index - b.index);
        if (!p) return;
        const sourceText = p.sourceVersions[p.currentSourceVersion - 1]?.text ?? '';
        const span = target.sourceSpan;
        const spanValid = span.start >= 0 && span.end > span.start && span.end <= sourceText.length;

        if (spanValid) {
          // 被删内容在源文本中的区间：
          // - cutStart：含前导分隔符（插入时 '\n\n' 在 span.start-2 起）
          // - cutEnd：若下一集与本集之间有 ≤2 字符分隔符，连后导分隔符一起删（保证删除后剧集严格连续）
          const cutStart = Math.max(0, span.start - 2);
          const nextEp = eps.find((e) => e.index === target.index + 1);
          const hasTrailingSeparator = nextEp && nextEp.sourceSpan.start - span.end <= 2 && nextEp.sourceSpan.start - span.end > 0;
          const cutEnd = hasTrailingSeparator ? nextEp.sourceSpan.start : span.end;
          const deletedLen = cutEnd - cutStart;
          const newText = sourceText.slice(0, cutStart) + sourceText.slice(cutEnd);
          const last = p.sourceVersions[p.sourceVersions.length - 1];
          const nextVersion = (last?.version ?? p.currentSourceVersion) + 1;

          // 并入源剧本：移除内容 → 新版本留档
          useProjectStore.getState().updateProject(projectId, {
            sourceVersions: [
              ...p.sourceVersions,
              { version: nextVersion, text: newText, hash: mockHash(newText), uploadedAt: Date.now() },
            ],
            currentSourceVersion: nextVersion,
          });

          // 被删集之后：span 前移 deletedLen、index -1 顺延；被删集移除
          const remaining = eps
            .filter((e) => e.id !== episodeId)
            .map((e) => {
              const patch: Partial<Episode> = {};
              if (e.sourceSpan.start >= span.start) {
                patch.sourceSpan = { start: e.sourceSpan.start - deletedLen, end: e.sourceSpan.end - deletedLen };
              }
              if (e.index > target.index) {
                patch.index = e.index - 1;
              }
              return { ...e, ...patch };
            });

          set((s) => ({
            episodes: [...s.episodes.filter((e) => e.projectId !== projectId), ...remaining],
          }));
        } else {
          // 草稿集（未并入源版本，span 无效）：仅移除本集，不动源文本
          set((s) => ({
            episodes: s.episodes.filter((e) => e.id !== episodeId),
          }));
        }
        // 本集资产级联删除
        useAssetStore.getState().removeByEpisode(episodeId);
        // 后端删除
        get().deleteFromServer(projectId, episodeId).catch(() => {});
      },

      // 修订单集剧本：替换源版本中该集 span 区间 → 新版本 + 后续剧集 span 重映射
      async reviseEpisodeScript(episodeId, newScript) { await get().editScript(episodeId, 'apply', newScript); },
      async saveScriptDraft(episodeId, newScript) { await get().editScript(episodeId, 'draft', newScript); },
      async clearScriptDraft(episodeId) { await get().editScript(episodeId, 'clear_draft', ''); },
      async editScript(episodeId, action, content) {
        const before = get().getEpisode(episodeId);
        const project = before && useProjectStore.getState().getProject(before.projectId);
        if (!before || !project) throw new Error('项目或剧集缺失，请重新读取');
        if (scriptWrites.has(before.projectId)) throw new Error('正在保存项目剧本，请等待完成');
        const pending = Promise.resolve().then(async () => {
          const episodes = get().getEpisodesByProject(project.id);
          if (episodes.some(ep => storyboardWrites.has(ep.id) || sceneLookWrites.has(ep.id))) throw new Error('其他编辑正在保存，请等待完成');
          for (const ep of episodes) {
            const key = `${project.id}:${ep.id}`, timer = saveTimers.get(key);
            if (timer) { clearTimeout(timer); saveTimers.delete(key); }
            await Promise.all(episodeSaves.get(ep.id) ?? []);
            if (timer) await api.updateEpisode(project.id, ep.id, episodeToServerPatch(ep));
          }
          // Candidate editing may precede split confirmation: create missing rows,
          // but never remove/overwrite a different server split.
          const server = await api.listEpisodes(project.id);
          if (server.items.some(ep => !episodes.some(local => local.id === ep.id))) throw new Error('服务端分集已变化，请重新读取');
          if (server.items.some(ep => {
            const local = episodes.find(item => item.id === ep.id)!;
            return ep.source_span_start !== local.sourceSpan.start || ep.source_span_end !== local.sourceSpan.end || (ep.source_version !== undefined && ep.source_version !== project.currentSourceVersion);
          })) throw new Error('分集范围与服务端不一致，请先重新确认分集或重新读取，当前输入已保留');
          for (const ep of episodes) if (!server.items.some(item => item.id === ep.id)) await api.createEpisode(project.id, { id: ep.id, index: ep.index, title: ep.title, summary: ep.summary, source_span_start: ep.sourceSpan.start, source_span_end: ep.sourceSpan.end });
          const input: ScriptEditRequest = { action, content, expected_source_version: project.currentSourceVersion, expected_draft_hash: await scriptDigest(before.scriptDraft ?? '') };
          const result = await persistEpisodeScript(project.id, episodeId, input);
          const remote = await api.getProject(project.id);
          const remoteEpisode = await api.getEpisode(project.id, episodeId);
          if (remote.current_source_version !== result.source_version || remote.source_text !== result.source_text
            || (remoteEpisode.script_draft ?? undefined) !== (result.script_draft ?? undefined)) throw new Error('保存已提交，但项目随后变化，请重新读取后核对；当前输入已保留');
          useProjectStore.setState(state => ({ projects: state.projects.map(p => p.id !== project.id ? p : {
            ...p, currentSourceVersion: result.source_version,
            sourceVersions: [...p.sourceVersions.filter(v => v.version !== result.source_version), { version: result.source_version, text: result.source_text, hash: result.source_hash, uploadedAt: Date.now() }],
          }) }));
          set(state => ({ episodes: state.episodes.map(ep => {
            if (ep.projectId !== project.id) return ep;
            const span = result.spans.find(item => item.id === ep.id);
            return { ...ep, ...(span ? { sourceSpan: { start: span.start, end: span.end }, sourceVersion: result.source_version } : {}),
              ...(ep.id === episodeId ? { scriptDraft: result.script_draft ?? undefined, scriptChecked: false, interpretationConfirmed: false } : {}) };
          }) }));
        });
        scriptWrites.set(before.projectId, pending);
        try { await pending; } finally { scriptWrites.delete(before.projectId); }
      },

      setInterpretation(id, interpretation) {
        set((s) => ({
          episodes: s.episodes.map((e) => (e.id === id ? { ...e, interpretation } : e)),
        }));
        const ep = get().getEpisode(id);
        if (ep) {
          debouncedSave(ep.projectId, id);
        }
      },

      getEpisodesByProject(projectId) {
        return get().episodes.filter((e) => e.projectId === projectId);
      },

      getEpisode(id) {
        return get().episodes.find((e) => e.id === id);
      },

      removeEpisodesByProject(projectId) {
        set((s) => ({ episodes: s.episodes.filter((e) => e.projectId !== projectId) }));
      },

      // 后端同步：从服务器加载剧集
      async loadFromServer(projectId, strict = false) {
        try {
          const { items } = await api.listEpisodes(projectId);
          if (items && items.length > 0) {
            const serverEpisodes = items.map(episodeFromServer);
            serverEpisodes.forEach(ep => { sceneLookUnknown.delete(ep.id); storyboardUnknown.delete(ep.id); });
            set((s) => {
              const rest = s.episodes.filter((e) => e.projectId !== projectId);
              return { episodes: [...rest, ...serverEpisodes] };
            });
          } else if (strict) {
            // 深链严格回读不复活已经删除的服务端剧集。
            set(state => ({ episodes: state.episodes.filter(ep => ep.projectId !== projectId) }));
          } else {
            // 后端为空但 localStorage 有数据：自动迁移到后端
            const localEps = get().getEpisodesByProject(projectId);
            if (localEps.length > 0) {
              localEps.forEach((ep) => {
                get().createOnServer(projectId, ep.id).catch(() => {});
              });
            }
          }
        } catch (err) {
          console.warn('[episodeStore] loadFromServer failed, using local cache:', err);
          if (strict) throw err;
        }
      },

      async saveSceneLook(id, sceneId, binding) {
        if (storyboardWrites.has(id)) throw new Error('正在保存镜头，请等待完成');
        if (sceneLookUnknown.has(id)) throw new SceneLookReadbackError('上次场次质感保存结果尚未确认，请先重新读取');
        if (sceneLookWrites.has(id)) throw new Error('正在保存场次质感，请等待完成');
        const before = get().getEpisode(id);
        if (!before) throw new Error('剧集不存在');
        const pending = (async () => {
          await Promise.all(episodeSaves.get(id) ?? []);
          if (!sameJson(get().getEpisode(id)?.executionTarget, before.executionTarget)) throw new Error('执行设置已变化，请重新选择');
          const target = await persistSceneLook(before, sceneId, binding);
          if (!sameJson(get().getEpisode(id)?.executionTarget, before.executionTarget)) throw new SceneLookReadbackError('服务端已保存，但本地执行设置同时变化，请重新读取保存结果');
          set(state => ({ episodes: state.episodes.map(ep => ep.id === id ? { ...ep, executionTarget: target } : ep) }));
        })();
        sceneLookWrites.set(id, pending);
        try { await pending; } catch (cause) {
          if (cause instanceof SceneLookReadbackError) sceneLookUnknown.add(id);
          throw cause;
        } finally { sceneLookWrites.delete(id); }
      },

      async refreshSceneLookSettings(id) {
        if (sceneLookWrites.has(id)) throw new Error('正在保存，请稍后重新读取');
        const episode = get().getEpisode(id);
        if (!episode) throw new Error('剧集不存在');
        const saved = await api.getEpisode(episode.projectId, id);
        const target = saved.execution_target as unknown as Episode['executionTarget'];
        sceneLookUnknown.delete(id);
        set(state => ({ episodes: state.episodes.map(ep => ep.id === id ? { ...ep, executionTarget: target } : ep) }));
      },

      async saveStoryboardReview(id, shotId, review) {
        const before = get().getEpisode(id);
        const card = before?.directing?.find(item => item.id === shotId);
        if (!card) throw new Error('镜头不存在');
        await get().saveDirectingShot(id, { ...card, storyboardReview: review }, before!.directing!);
      },

      async saveDirectingShot(id, shot, expected) {
        const shotId = shot.id;
        if (sceneLookWrites.has(id)) throw new Error('正在保存场次质感，请等待完成');
        if (storyboardWrites.has(id)) throw new Error('正在保存镜头，请等待完成');
        if (storyboardUnknown.has(id)) throw new StoryboardReadbackError('上次保存结果未知，请先重新读取镜头');
        const before = get().getEpisode(id);
        if (!before?.directing?.some(card => card.id === shotId)) throw new Error('镜头不存在');
        if (!sameJson(before.directing, expected)) throw new Error('镜头已变化，请重新核对');
        const timerKey = `${before.projectId}:${id}`;
        const timer = saveTimers.get(timerKey);
        if (timer) { clearTimeout(timer); saveTimers.delete(timerKey); }
        const pending = Promise.resolve().then(async () => {
          await sceneLookWrites.get(id);
          if (sceneLookUnknown.has(id)) throw new Error('场次质感保存结果未知，请先重新读取');
          await Promise.all(episodeSaves.get(id) ?? []);
          // 先落地已经排队的本地编辑，随后专用PATCH只写directing。
          if (timer) {
            try { await api.updateEpisode(before.projectId, id, episodeToServerPatch(get().getEpisode(id)!)); }
            catch (cause) {
              if (cause instanceof ApiError && cause.status >= 400 && cause.status < 500) throw cause;
              throw new StoryboardReadbackError('先前镜头编辑保存结果未知，请重新读取镜头');
            }
          }
          const current = get().getEpisode(id)!;
          if (!sameJson(current.directing, before.directing)) throw new Error('镜头已变化，请重新选择');
          const next = current.directing!.map(card => card.id === shotId ? shot : card);
          const saved = await persistStoryboard(current, next);
          if (!sameJson(get().getEpisode(id)?.directing, current.directing)) throw new StoryboardReadbackError('本地镜头同时变化，请重新读取保存结果');
          set(state => ({ episodes: state.episodes.map(ep => ep.id === id ? { ...ep, directing: saved } : ep) }));
        });
        storyboardWrites.set(id, pending);
        try { await pending; } catch (cause) {
          if (cause instanceof StoryboardReadbackError) storyboardUnknown.add(id);
          throw cause;
        } finally { storyboardWrites.delete(id); }
      },

      async refreshStoryboard(id) {
        if (storyboardWrites.has(id)) throw new Error('正在保存，请等待完成');
        const episode = get().getEpisode(id);
        if (!episode) throw new Error('剧集不存在');
        const saved = await api.getEpisode(episode.projectId, id);
        if (!Array.isArray(saved.directing)) throw new Error('服务端镜头格式异常，保留当前内容');
        storyboardUnknown.delete(id);
        set(state => ({ episodes: state.episodes.map(ep => ep.id === id ? { ...ep, directing: saved.directing as unknown as Episode['directing'] } : ep) }));
      },

      // 后端同步：保存剧集到服务器
      async saveToServer(id) {
        const initial = get().getEpisode(id);
        const scriptWrite = initial && scriptWrites.get(initial.projectId);
        if (scriptWrite) await scriptWrite;
        // 无锁时同步登记HTTP请求；避免await undefined让专用保存插队后又写出旧副本。
        while (storyboardWrites.has(id) || sceneLookWrites.has(id)) {
          await Promise.all([storyboardWrites.get(id), sceneLookWrites.get(id)]);
        }
        if (storyboardUnknown.has(id)) throw new Error('镜头保存结果尚未确认，暂不覆盖服务端，请重新读取镜头');
        if (sceneLookUnknown.has(id)) throw new Error('场次质感保存结果尚未确认，请先重新读取，暂不覆盖服务端设置');
        const ep = get().getEpisode(id);
        if (!ep) return;
        let pending: Promise<unknown> | undefined;
        try {
          const patch = episodeToServerPatch(ep);
          pending = api.updateEpisode(ep.projectId, id, patch);
          const writes = episodeSaves.get(id) ?? new Set<Promise<unknown>>();
          writes.add(pending);
          episodeSaves.set(id, writes);
          await pending;
        } catch (err) {
          console.warn('[episodeStore] saveToServer failed:', err);
          throw err;
        } finally {
          if (pending) episodeSaves.get(id)?.delete(pending);
        }
      },

      // 后端同步：在服务器创建剧集
      async createOnServer(projectId, episodeId) {
        const ep = get().getEpisode(episodeId);
        if (!ep) throw new Error('待保存的剧集不存在，请重新核对分集');
        // 解锁后重新确认、以及部分保存后的重试，优先更新已存在的稳定ID。
        // 仅明确404才创建，连接/权限/服务错误不能被当成“不存在”。
        let exists = false;
        try {
          const server = await api.getEpisode(projectId, episodeId);
          if (server.source_span_start !== undefined && (server.source_span_start !== ep.sourceSpan.start || server.source_span_end !== ep.sourceSpan.end)) {
            const version = useProjectStore.getState().getProject(projectId)?.currentSourceVersion;
            if (!version) throw new Error('源版本缺失，请重新读取项目');
            await api.updateEpisode(projectId, episodeId, { source_span_start: ep.sourceSpan.start, source_span_end: ep.sourceSpan.end, expected_source_version: version });
          }
          exists = true;
        } catch (err) {
          if (!(err instanceof ApiError && err.status === 404)) throw err;
        }
        if (exists) {
          await get().saveToServer(episodeId);
          return;
        }
        try {
          await api.createEpisode(projectId, {
            id: ep.id,
            index: ep.index,
            title: ep.title,
            summary: ep.summary,
            source_span_start: ep.sourceSpan?.start,
            source_span_end: ep.sourceSpan?.end,
          });
        } catch (err) {
          // 同一稳定ID已建成（例如部分保存后重试）时继续保存完整字段，不新建重复剧集。
          if (!(err instanceof ApiError && err.status === 409)) throw err;
        }
        await get().saveToServer(episodeId);
      },

      // 后端同步：从服务器删除剧集
      async deleteFromServer(projectId, episodeId) {
        try {
          await api.deleteEpisode(projectId, episodeId);
        } catch (err) {
          console.warn('[episodeStore] deleteFromServer failed:', err);
        }
      },
    }),
    {
      name: 'mdp:episodes',
      version: 3,
      // 加载时先清洗：旧数据里的 null 元素会在阶段门槛遍历时炸掉整个页面。
      merge(persisted, current) {
        const previous = (persisted ?? {}) as Partial<EpisodeState>;
        const episodes = Array.isArray(previous.episodes)
          ? previous.episodes.filter(isObject).map(sanitizeEpisode)
          : current.episodes;
        return { ...current, episodes };
      },
      migrate(persisted) {
        const previous = persisted as Partial<EpisodeState>;
        const episodes = [...(previous.episodes ?? [])];
        const existingIds = new Set(episodes.map((episode) => episode.id));
        INITIAL_EPISODES.forEach((episode) => {
          if (!existingIds.has(episode.id)) episodes.push(episode);
        });
        return { ...previous, episodes };
      },
    },
  ),
);

export { buildSplitCandidates };

// ==================== 防抖保存（避免频繁请求后端）====================
const scriptWrites = new Map<string, Promise<void>>();
const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
const storyboardWrites = new Map<string, Promise<void>>();
const storyboardUnknown = new Set<string>();
const sceneLookWrites = new Map<string, Promise<void>>();
const episodeSaves = new Map<string, Set<Promise<unknown>>>();
const sceneLookUnknown = new Set<string>();

function debouncedSave(projectId: string, episodeId: string) {
  const key = `${projectId}:${episodeId}`;
  const existing = saveTimers.get(key);
  if (existing) clearTimeout(existing);
  saveTimers.set(
    key,
    setTimeout(() => {
      saveTimers.delete(key);
      useEpisodeStore.getState().saveToServer(episodeId).catch(() => {});
    }, 800),
  );
}

// ==================== 类型转换（前端 Episode ↔ 后端 ServerEpisode）====================

function episodeFromServer(server: ServerEpisode): Episode {
  return {
    id: server.id,
    projectId: server.project_id,
    index: server.index,
    title: server.title,
    summary: server.summary ?? '',
    sourceSpan: { start: server.source_span_start ?? 0, end: server.source_span_end ?? 0 },
    stage: (server.stage as Episode['stage']) ?? 'analyze',
    status: (server.status as Episode['status']) ?? 'pending',
    counts: (server.counts as Episode['counts']) ?? { scenes: 0, characters: 0, pendingReview: 0 },
    blockedBy: server.blocked_by,
    scriptChecked: server.script_checked,
    scriptDraft: server.script_draft,
    interpretation: server.interpretation as unknown as Episode['interpretation'],
    interpretationConfirmed: server.interpretation_confirmed,
    executionTarget: server.execution_target as unknown as Episode['executionTarget'],
    stageModels: server.stage_models as unknown as Episode['stageModels'],
    performance: server.performance as unknown as Episode['performance'],
    sceneVariants: server.scene_variants as unknown as Episode['sceneVariants'],
    directing: server.directing as unknown as Episode['directing'],
    directingStep: server.directing_step as Episode['directingStep'],
    executableUnits: server.executable_units as unknown as Episode['executableUnits'],
    production: server.production as unknown as Episode['production'],
    createdAt: server.created_at ? new Date(server.created_at).getTime() : Date.now(),
  };
}

function episodeToServerPatch(ep: Episode): Partial<ServerEpisode> {
  const patch: Partial<ServerEpisode> = {
    index: ep.index,
    title: ep.title,
    summary: ep.summary,
    stage: ep.stage,
    status: ep.status,
    counts: ep.counts as Record<string, unknown>,
    blocked_by: ep.blockedBy,
    script_checked: ep.scriptChecked,
    interpretation_confirmed: ep.interpretationConfirmed,
    directing_step: ep.directingStep,
  };
  // 复杂 JSON 字段只在有值时发送
  if (ep.interpretation) patch.interpretation = ep.interpretation as unknown as Record<string, unknown>;
  if (ep.executionTarget) patch.execution_target = ep.executionTarget as unknown as Record<string, unknown>;
  if (ep.stageModels) patch.stage_models = ep.stageModels as unknown as Record<string, unknown>;
  if (ep.performance) patch.performance = ep.performance as unknown as Record<string, unknown>;
  if (ep.sceneVariants) patch.scene_variants = ep.sceneVariants as unknown as Record<string, unknown>;
  if (ep.directing) patch.directing = ep.directing as unknown as Record<string, unknown>;
  if (ep.executableUnits) patch.executable_units = ep.executableUnits as unknown as Record<string, unknown>;
  if (ep.production) patch.production = ep.production as unknown as Record<string, unknown>;
  return patch;
}
