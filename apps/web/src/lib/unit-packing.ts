// 镜头 → 单元装箱（确定性规则，无模型参与）
// 之前的实现是「固定 5 个单元、每个 ceil(镜数/5) 镜、时长写死 13/12 秒」：
// 结果单元数和时长跟镜头内容无关，8 个镜头时还会多出一个空单元。
// 这里改成按镜头估时装箱：单元时长 = 打包进来的镜头估时之和，且不超过模型上限。
export interface PackableShot {
  estSeconds: number;
}

/** 返回每个单元包含的镜头下标（按顺序连续分包；单镜本身超上限时独占一单元）。 */
export function packShotsByDuration(shots: PackableShot[], maxUnitSeconds: number): number[][] {
  const max = Math.max(1, Math.round(maxUnitSeconds) || 1);
  const groups: number[][] = [];
  let current: number[] = [];
  let currentSeconds = 0;
  shots.forEach((shot, index) => {
    const seconds = Math.max(1, Math.min(max, Math.round(shot.estSeconds) || 1));
    if (current.length > 0 && currentSeconds + seconds > max) {
      groups.push(current);
      current = [];
      currentSeconds = 0;
    }
    current.push(index);
    currentSeconds += seconds;
  });
  if (current.length > 0) groups.push(current);
  return groups;
}
