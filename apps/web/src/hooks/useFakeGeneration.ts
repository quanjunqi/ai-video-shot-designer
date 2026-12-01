// 服务端资产生成任务适配器。
// 保留旧 Hook 名称以减少页面改动；任务状态权威来自 execution service，
// 资产审核状态仍由 asset store 管理。
// 真实链路：generate 建异步任务（/v1/generate → worker 走模型网关）→ 轮询 getTask →
// 取结果图 → 新增资产候选版本；失败不伪造，提示重试。
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api, type ServerTask } from '@/lib/api/client';
import { useAssetStore } from '@/stores/useAssetStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { useStyleStore } from '@/stores/useStyleStore';
import { DEFAULT_STYLE_OPTIONS } from '@/mocks/styles';
import { collectRecoveredResults, taskImageUrl } from './task-results';

const POLL_INTERVAL_MS = 2000;
const TASK_POLL_INTERVAL_MS = 3000;
const MAX_TASK_POLLS = 120; // ≈6 分钟，与角色变体立绘同一上限

export function useFakeGeneration() {
  const [tasks, setTasks] = useState<ServerTask[]>([]);
  const [loading, setLoading] = useState(false);
  const pendingAssets = useRef(new Set<string>());
  const recoveredTasks = useRef(new Set<string>());

  // 任务成功但本地没有图（刷新过、或失败后由服务端补交付）→ 回填为候选版本，让用户评审。
  const recoverResults = useCallback((items: ServerTask[]) => {
    for (const { taskId, assetId, url, nameHint, episodeId, projectId } of collectRecoveredResults(items)) {
      if (recoveredTasks.current.has(taskId)) continue;
      const assets = useAssetStore.getState().assets;
      const hasImage = (item: (typeof assets)[number]) =>
        Boolean(item.imageUrl) || item.versions.some((v) => v.imageUrl);
      // 正常按资产 id 对上。浏览器本地资产被清过、id 重新生成时，再按角色名兜底，
      // 否则「图在服务端、页面这边对不上号」会一直显示为空。
      const asset =
        assets.find((item) => item.id === assetId) ??
        (nameHint
          ? assets.find((item) => item.kind === 'character' && item.name === nameHint && !hasImage(item))
          : undefined);
      if (!asset) {
        // 连同名资产都没有（本地资产库被清空过）：按任务里的剧集/角色名把角色资产补出来，
        // 否则服务端已经有图，页面上却一个角色都没有。
        if (!nameHint || !episodeId || !projectId) continue;
        const id = `${episodeId}-char-${nameHint}`;
        useAssetStore.getState().upsertAssets([{
          id,
          projectId,
          episodeId,
          kind: 'character',
          name: nameHint,
          description: '',
          scope: 'episode',
          sourceScene: '从任务结果恢复',
          currentVersion: 1,
          versions: [{
            version: 1,
            prompt: nameHint,
            negativePrompt: '',
            imageUrl: url,
            sha256: `recovered-${taskId}`,
            status: 'DRAFT',
            createdAt: Date.now(),
          }],
          prompt: nameHint,
          negativePrompt: '',
          imageUrl: url,
          status: 'DRAFT',
          model: 'recovered-from-task',
          stale: false,
          createdAt: Date.now(),
          source: 'local',
        }]);
        recoveredTasks.current.add(taskId);
        toast.success(`已恢复「${nameHint}」的生成结果，请评审`);
        continue;
      }
      // 已有图（含已评审的 canonical 或本次会话已写入的候选）就不再覆盖。
      if (hasImage(asset)) {
        recoveredTasks.current.add(taskId);
        continue;
      }
      useAssetStore.getState().addAssetVersion(asset.id, {
        prompt: asset.prompt,
        negativePrompt: asset.negativePrompt,
        imageUrl: url,
        userStatement: '从任务结果恢复（页面未持有该任务）',
      });
      recoveredTasks.current.add(taskId);
      toast.success(`已恢复「${asset.name}」的生成结果，请评审`);
    }
  }, []);

  const loadTasks = useCallback(async () => {
    try {
      const result = await api.listTasks(undefined, 'image');
      setTasks(result.items);
      recoverResults(result.items);
      // outbox relay 可能比提交请求晚到，任务出现后再解除本地提交锁。
      result.items.forEach((task) => {
        if (task.asset_id && !['queued', 'running'].includes(task.status)) {
          pendingAssets.current.delete(task.asset_id);
        }
      });
    } catch {
      // 页面仍可编辑本地资产；任务中心会显示服务端错误，避免每次轮询弹 toast。
    }
  }, [recoverResults]);

  useEffect(() => {
    let disposed = false;
    const refresh = async () => {
      if (disposed) return;
      await loadTasks();
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), POLL_INTERVAL_MS);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [loadTasks]);

  const getTaskByAsset = useCallback(
    (assetId: string) => {
      const task = tasks.find(
        (item) => item.asset_id === assetId && ['queued', 'running'].includes(item.status),
      );
      return task;
    },
    [tasks],
  );

  const generate = useCallback(
    async (assetId: string, opts?: { modelId?: string; modelName?: string }) => {
      const assetState = useAssetStore.getState?.();
      const asset = assetState?.assets?.find((item) => item.id === assetId);
      if (!asset || getTaskByAsset(assetId) || pendingAssets.current.has(assetId)) return;
      if (!opts?.modelId) {
        toast.error('未找到可用的图片生成模型，请先在模型配置启用图片模型');
        return;
      }

      pendingAssets.current.add(assetId);
      setLoading(true);
      try {
        // 注入项目全局风格：角色/场景/道具 prompt + 项目风格 prompt
        const projectState = useProjectStore.getState?.();
        const project = projectState?.projects?.find((p) => p.id === asset.projectId);
        // 优先从 useStyleStore 查找，兜底从 DEFAULT_STYLE_OPTIONS 查找
        let style = null;
        if (project) {
          const styleState = useStyleStore.getState?.();
          style = styleState?.styles?.find((s) => s.id === project.styleId) ?? null;
          if (!style) {
            style = DEFAULT_STYLE_OPTIONS.find((s) => s.id === project.styleId) ?? null;
          }
        }
        // 风格 prompt 优先，缺省用 description
        const stylePrompt = (style?.prompt?.trim() || style?.description?.trim());
        const finalPrompt = stylePrompt ? `${asset.prompt}, ${stylePrompt}` : asset.prompt;

        const genRes = await api.generate({
          modelId: opts.modelId,
          modality: 'image',
          mode: 'text-to-image',
          input: { prompt: finalPrompt },
          parameters: {
            aspect_ratio: project?.aspectRatio ?? '16:9',
            n: 1,
          },
          metadata: {
            product: 'comic',
            project_id: asset.projectId,
            episode_id: asset.episodeId,
            asset_id: asset.id,
          },
        });

        // 同步分支（未走网关时可能直接返回结果或错误）
        if (!('task_id' in genRes) || !genRes.task_id) {
          const err = 'error' in genRes && genRes.error ? genRes.error : '响应未包含任务';
          toast.error(`真实生成失败：${err}`);
          return;
        }
        const taskId = String(genRes.task_id);

        // 轮询任务（提交 → 生成 → 交付都在服务端完成）
        let finalTask: ServerTask | null = null;
        for (let i = 0; i < MAX_TASK_POLLS; i++) {
          await new Promise((r) => setTimeout(r, TASK_POLL_INTERVAL_MS));
          finalTask = await api.getTask(taskId);
          if (
            finalTask.status === 'succeeded' ||
            finalTask.status === 'failed' ||
            finalTask.status === 'cancelled'
          ) {
            break;
          }
        }
        if (!finalTask || finalTask.status !== 'succeeded') {
          toast.error(`真实生成失败：${finalTask?.error || '任务未完成（可能超时，可在任务中心查看）'}`);
          return;
        }
        // 交付可能比状态刷新晚一步：结果缺失时再读几次。
        let url: string | undefined;
        for (let retry = 0; retry < 5; retry++) {
          if (retry > 0) {
            await new Promise((r) => setTimeout(r, 2000));
            finalTask = await api.getTask(taskId);
          }
          url = taskImageUrl(finalTask);
          if (url) break;
        }
        if (!url) {
          toast.error('真实生成失败：响应未包含图片地址');
          return;
        }
        // 真实生成成功 → 新增候选版本（AWAITING_USER，用户评审后 approve）
        useAssetStore.getState().addAssetVersion(assetId, {
          prompt: asset.prompt,
          negativePrompt: asset.negativePrompt,
          imageUrl: url,
        });
        useAssetStore.getState().updateAsset(assetId, {
          model: opts.modelName ?? asset.model,
          stale: false,
        });
        toast.success(`「${asset.name}」真实生成完成（${opts.modelName ?? '图片模型'}），请评审`);
      } catch (cause) {
        toast.error(cause instanceof Error ? `真实生成失败：${cause.message}` : '真实生成失败');
      } finally {
        pendingAssets.current.delete(assetId);
        setLoading(false);
      }
    },
    [getTaskByAsset],
  );

  return { generate, tasks, getTaskByAsset, loading };
}
