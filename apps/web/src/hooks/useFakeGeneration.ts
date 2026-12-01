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
import { humanizeGenerationError } from '@/lib/error-messages';

const POLL_INTERVAL_MS = 2000;
const TASK_POLL_INTERVAL_MS = 3000;
const MAX_TASK_POLLS = 120; // ≈6 分钟，与角色变体立绘同一上限

type GenerateOptions = {
  modelId?: string;
  modelName?: string;
  prompt?: string;
  negativePrompt?: string;
  /** 生成这一版时的角色档案快照，落进版本里，便于事后分清哪版按哪份设定画的 */
  profileSnapshot?: Record<string, string>;
};
type Asset = NonNullable<ReturnType<typeof useAssetStore.getState>['assets']>[number];

export function useFakeGeneration() {
  const [tasks, setTasks] = useState<ServerTask[]>([]);
  const [loading, setLoading] = useState(false);
  const pendingAssets = useRef(new Set<string>());
  const recoveredTasks = useRef(new Set<string>());

  // 任务成功但本地没有图（刷新过、或失败后由服务端补交付）→ 回填为候选版本，让用户评审。
  const recoverResults = useCallback((items: ServerTask[]) => {
    for (const { taskId, assetId, url, nameHint } of collectRecoveredResults(items)) {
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
        // 找不到对应资产就到此为止：服务端资产行由 loadAssetsFromServer 落地。
        // 这里**绝不能**再按名字造一条新资产——之前那么做会在页面刚打开、
        // 服务端列表还没回来时抢先建出 `${episodeId}-char-${名字}` 的壳子：
        // prompt 只有名字、没有设定，于是同一角色出现两张卡，还会被当成
        // 下次生成的底稿（画面自然全都长一个样）。
        // 这不代表任务白跑：assets 晚于 tasks 到位时，下一次轮询会重新匹配上，
        // 所以这里**不**把 taskId 记成已处理，否则这一次打开页面就永远补不回来了。
        continue;
      }
      // 只有「这张图已经在版本里」才跳过。原来这里是「资产已有任何图就跳过」，
      // 后果是：失败后补交付、或后台任务晚于页面完成时，新图明明在服务端，
      // 页面却一直显示旧的那张——用户点开只看到「没有变化」。
      const known = [asset.imageUrl, ...asset.versions.map((v) => v.imageUrl)];
      if (url && known.includes(url)) {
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

  // 提交之后的轮询与落库单独抽出来：批量提交时「提交」和「等结果」必须分开，
  // 否则界面上那句「已提交 N 个任务」要等 N 次生成全部跑完才敢说，等于没法汇报。
  const follow = useCallback(async (assetId: string, taskId: string, opts: GenerateOptions | undefined, asset: Asset) => {
    try {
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
        toast.error(humanizeGenerationError(finalTask?.error || '任务未完成（可能超时，可在任务中心查看）'));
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
        toast.error(humanizeGenerationError('响应未包含图片地址（交付可能未完成，去任务中心点恢复交付）'));
        return;
      }
      // 真实生成成功 → 新增候选版本（自动待审，用户只需要「通过」或「退回」）
      useAssetStore.getState().addAssetVersion(assetId, {
        prompt: asset.prompt,
        negativePrompt: asset.negativePrompt,
        imageUrl: url,
        profileSnapshot: opts?.profileSnapshot,
      });
      useAssetStore.getState().updateAsset(assetId, {
        model: opts?.modelName ?? asset.model,
        stale: false,
      });
      toast.success(`「${asset.name}」生成完成，待你确认`);
    } catch (cause) {
      toast.error(humanizeGenerationError(cause instanceof Error ? cause.message : ''));
    } finally {
      pendingAssets.current.delete(assetId);
      setLoading(false);
    }
  }, []);

  // generate 只保证「提交有没有成功」：返回 true = 服务端已受理，轮询在后台继续。
  // 批量调用的地方据此如实汇报，不会在一条都没提交成功时也说「已提交 N 个」。
  const generate = useCallback(
    async (assetId: string, opts?: GenerateOptions): Promise<boolean> => {
      const assetState = useAssetStore.getState?.();
      const asset = assetState?.assets?.find((item) => item.id === assetId);
      if (!asset || getTaskByAsset(assetId) || pendingAssets.current.has(assetId)) return false;
      if (!opts?.modelId) {
        toast.error('未找到可用的图片生成模型，请先在模型配置启用图片模型');
        return false;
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
        // 调用方可传入"按当前角色档案实时组装"的 prompt：资产上那份是上次派生时的快照，
        // 设定改过之后再用旧快照重出图，四张脸只会继续长一样。
        const basePrompt = opts?.prompt?.trim() || asset.prompt;
        const finalPrompt = stylePrompt ? `${basePrompt}, ${stylePrompt}` : basePrompt;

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
          toast.error(humanizeGenerationError(err));
          pendingAssets.current.delete(assetId);
          setLoading(false);
          return false;
        }
        void follow(assetId, String(genRes.task_id), opts, asset);
        return true;
      } catch (cause) {
        toast.error(humanizeGenerationError(cause instanceof Error ? cause.message : ''));
        pendingAssets.current.delete(assetId);
        setLoading(false);
        return false;
      }
    },
    [follow, getTaskByAsset],
  );

  return { generate, tasks, getTaskByAsset, loading };
}
