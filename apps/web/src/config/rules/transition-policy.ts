// 视频衔接策略（平台规则 · 可配置）
// 定义生成当前单元时参考图的组合方式（模型调用参数；与连续性台账互补，不冲突）：
// - none 不衔接：不使用其他镜头的图参与衔接，仅用当前镜头自己的首帧或参考图
// - first_last_frame 开启首尾帧：当前视频结尾参考下一个分镜首帧；i2v 优先「当前首帧 + 下个分镜首帧」首尾帧，
//   多参模式把下个分镜首帧作为额外参考图
// 解析优先级：单元覆盖（UnitItem.transitionMode）> 执行目标锁定（executionTarget.transitionMode）> 项目默认 > 平台默认
export const TRANSITION_MODES = [
  {
    id: 'none',
    label: '不衔接',
    desc: '不使用其他镜头的图参与衔接，仅用当前镜头自己的首帧或参考图',
  },
  {
    id: 'first_last_frame',
    label: '开启首尾帧',
    desc: '同场景且在场人物一致时，使用上一片段末帧与下一片段静帧作为起止构图参考；换场时使用本片段静帧。实际衔接效果需评审',
  },
] as const;

export type TransitionMode = (typeof TRANSITION_MODES)[number]['id'];

export const TRANSITION_POLICY = {
  version: '1.0',
  /** 平台默认：开启首尾帧（漫剧追求镜头间动作/构图衔接；独立镜头可在单元级改为不衔接） */
  defaultMode: 'first_last_frame' as TransitionMode,
  note: '平台默认使用同场景边界画面参考；换场或在场人物变化时不继承其他片段画面。通用多图参考接口不保证硬性锁定首尾帧',
} as const;

/** 项目默认 > 平台默认 */
export function resolveTransitionDefault(mode?: TransitionMode): TransitionMode {
  return mode ?? TRANSITION_POLICY.defaultMode;
}

export function transitionLabel(mode: TransitionMode): string {
  return TRANSITION_MODES.find((m) => m.id === mode)?.label ?? mode;
}

export function transitionDesc(mode: TransitionMode): string {
  return TRANSITION_MODES.find((m) => m.id === mode)?.desc ?? '';
}
