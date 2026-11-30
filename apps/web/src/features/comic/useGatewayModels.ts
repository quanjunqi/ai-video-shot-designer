// 网关模型清单的取数与「阶段生效模型」解析（A：Owner 2026-11-24 拍板）。
//
// 这件事只有一个数据源：模型中心 `GET /internal/ai/v1/models`（经 BFF `/api/v1/gateway-models`）。
// **不再读本地目录**——本地 MODEL_CATALOG 是模型中心时代的遗留，选它等于把工作台变回模型中心。
//
// 边界：
//   - 只用来填「用哪一个模型」的下拉，不展示供应商/渠道/单价/路由；
//   - 拉不到就如实显示三种状态：未绑定 Key（未接入）、网关不可用、其他错误；
//     绝不退回内置假模型列表，也绝不把空清单当成「已配置」。
//   - 生效顺序（v14 的语义保留，层级来源换了）：阶段覆盖 → 项目默认 → 网关该能力首项。
//     个人创作默认那一层随「广场/创作默认」页面一起下线，不再参与解析。
import { useEffect, useMemo, useState } from 'react';
import { ApiError, api, type GatewayModel } from '@/lib/api/client';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { useProjectStore } from '@/stores/useProjectStore';
import type { EpisodeStage } from '@/types';

export type GatewayModelKind = 'text' | 'image' | 'video';

/** 能力标识 → 模型大类。网关的能力前缀是稳定的（chat. / image. / video.），其余一律不算。 */
export function modelKindOf(capability: string | undefined): GatewayModelKind | null {
  if (!capability) return null;
  if (capability.startsWith('chat.')) return 'text';
  if (capability.startsWith('image.')) return 'image';
  if (capability.startsWith('video.')) return 'video';
  return null;
}

export type GatewayModelsStatus = 'loading' | 'ready' | 'missing-key' | 'unavailable' | 'error';

export interface GatewayModelsState {
  models: GatewayModel[];
  status: GatewayModelsStatus;
  /** 面向用户的一句话事实（不暴露上游细节） */
  message?: string;
  /** 清缓存重取（绑定 Key 之后用） */
  reload: () => void;
}

// 模块级缓存：同一会话里多个阶段挂载只拉一次；失败不缓存（绑定 Key 后重试能立刻生效）。
let cache: GatewayModel[] | null = null;
let inflight: Promise<GatewayModel[]> | null = null;
const listeners = new Set<() => void>();

function bump() {
  listeners.forEach((fn) => fn());
}

async function loadModels(): Promise<GatewayModel[]> {
  if (cache) return cache;
  if (!inflight) {
    inflight = api
      .listGatewayModels()
      .then((res) => {
        cache = res.items ?? [];
        bump();
        return cache;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

function classify(err: unknown): { status: GatewayModelsStatus; message: string } {
  const code = err instanceof ApiError ? err.code : '';
  if (code === 'GATEWAY_KEY_MISSING') {
    return { status: 'missing-key', message: '本工作区还没绑定模型中心访问 Key，先在项目设置里接入网关' };
  }
  if (code === 'GATEWAY_NOT_CONFIGURED' || code === 'GATEWAY_UNAVAILABLE' || code === 'GATEWAY_KEY_UNAVAILABLE') {
    return { status: 'unavailable', message: '模型网关暂时不可用，稍后重试' };
  }
  return { status: 'error', message: err instanceof Error ? err.message : '读取网关模型失败' };
}

export function useGatewayModels(): GatewayModelsState {
  const [state, setState] = useState<{ models: GatewayModel[]; status: GatewayModelsStatus; message?: string }>(() =>
    cache ? { models: cache, status: 'ready' } : { models: [], status: 'loading' },
  );

  useEffect(() => {
    let alive = true;
    // 别的组件已经拉回来时，直接同步到最新，不再发请求
    const sync = () => {
      if (!alive) return;
      if (cache) setState({ models: cache, status: 'ready' });
    };
    listeners.add(sync);
    if (cache) {
      sync();
    } else {
      loadModels()
        .then((models) => {
          if (alive) setState({ models, status: 'ready' });
        })
        .catch((err: unknown) => {
          if (alive) setState({ models: [], ...classify(err) });
        });
    }
    return () => {
      alive = false;
      listeners.delete(sync);
    };
  }, []);

  const reload = () => {
    cache = null;
    inflight = null;
    bump();
    setState({ models: [], status: 'loading' });
  };

  return { ...state, reload };
}

/** 只在某一大类里筛（text/image/video）。 */
export function filterByKind(models: GatewayModel[], kind: GatewayModelKind): GatewayModel[] {
  return models.filter((m) => modelKindOf(m.capability) === kind);
}

/**
 * 某阶段当前生效的模型。
 * 阶段覆盖（episode.stageModels[stage][kind] 存 model_code）→ 项目默认（同存 code）
 * → 网关该能力首项。返回值里 code 用于提交，name 只用于展示与旧字段回填。
 */
export function useStageModel(stage: EpisodeStage, kind: GatewayModelKind, episodeId: string) {
  const gateway = useGatewayModels();
  const options = useMemo(() => filterByKind(gateway.models, kind), [gateway.models, kind]);
  const episode = useEpisodeStore((s) => s.episodes.find((e) => e.id === episodeId));
  const project = useProjectStore((s) => s.projects.find((p) => p.id === episode?.projectId));

  const slot = episode?.stageModels?.[stage] as Record<string, string | undefined> | undefined;
  const stageCode = slot?.[kind];
  const projectCode =
    kind === 'text' ? project?.defaultTextModel : kind === 'image' ? project?.defaultImageModel : project?.defaultVideoModel;

  const hitStage = stageCode ? options.find((m) => m.model_code === stageCode) : undefined;
  const hitProject = !hitStage && projectCode ? options.find((m) => m.model_code === projectCode) : undefined;
  const current = hitStage ?? hitProject ?? options[0];

  const source: '阶段覆盖' | '项目默认' | '网关默认' = hitStage ? '阶段覆盖' : hitProject ? '项目默认' : '网关默认';

  const set = (code: string) => {
    if (!episode) return;
    const cur = { ...(episode.stageModels ?? {}) };
    cur[stage] = { ...(cur[stage] as Record<string, string> | undefined), [kind]: code };
    useEpisodeStore.getState().updateEpisode(episodeId, { stageModels: cur });
  };

  return {
    options,
    current,
    code: current?.model_code ?? '',
    name: current?.display_name ?? '',
    source,
    status: gateway.status,
    message: gateway.message,
    set,
  };
}
