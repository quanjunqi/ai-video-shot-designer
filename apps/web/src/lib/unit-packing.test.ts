import { describe, expect, it } from 'vitest';
import { packShotsByDuration } from '@/lib/unit-packing';

describe('packShotsByDuration 镜头→单元装箱', () => {
  it('按估时累加装满上限，不超限', () => {
    // 6 + 8 = 14 ≤ 15 同单元；再接 6 就超了 → 新单元
    const groups = packShotsByDuration([{ estSeconds: 6 }, { estSeconds: 8 }, { estSeconds: 6 }], 15);
    expect(groups).toEqual([[0, 1], [2]]);
  });

  it('不会产出空单元（旧实现固定 5 个单元时会留下空壳）', () => {
    const shots = Array.from({ length: 8 }, () => ({ estSeconds: 6 }));
    const groups = packShotsByDuration(shots, 15);
    expect(groups.every((g) => g.length > 0)).toBe(true);
    expect(groups.flat()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('单镜超过上限时独占一个单元，不丢镜', () => {
    const groups = packShotsByDuration([{ estSeconds: 40 }, { estSeconds: 6 }], 15);
    expect(groups).toEqual([[0], [1]]);
  });

  it('非法/缺失估时按 1 秒处理，不产生 NaN 或空数组', () => {
    const groups = packShotsByDuration([{ estSeconds: Number.NaN }, { estSeconds: 0 }], 15);
    expect(groups).toEqual([[0, 1]]);
  });

  it('空镜头表返回空数组', () => {
    expect(packShotsByDuration([], 15)).toEqual([]);
  });
});
