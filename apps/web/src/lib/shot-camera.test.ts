import { describe, expect, it } from 'vitest';
import { describeCamera, summarizeUnitCamera } from '@/lib/shot-camera';

const base = {
  shotSize: '中景',
  composition: '中心构图',
  lens: '标准',
  movement: '固定机位',
  movePurpose: '稳定呈现动作',
  cameraZone: '被摄主体前方',
};

describe('镜头语言进 prompt', () => {
  it('单卡把景别/运镜/构图/焦段和英文标记都写出来', () => {
    const text = describeCamera(base);
    expect(text).toContain('中景');
    expect(text).toContain('固定机位');
    expect(text).toContain('中心构图');
    expect(text).toContain('稳定呈现动作');
    expect(text).toContain('medium shot');
    expect(text).toContain('static camera');
  });

  it('情绪特写带缓推', () => {
    const text = describeCamera({ ...base, shotSize: '特写', movement: '缓推', movePurpose: '逼近内心变化' });
    expect(text).toContain('特写');
    expect(text).toContain('缓推');
    expect(text).toContain('slow push-in');
    expect(text).toContain('close-up');
  });

  it('单元汇总会合并相同组合，不重复堆词', () => {
    const text = summarizeUnitCamera([base, base, { ...base, shotSize: '特写' }]);
    expect(text.split('；').length).toBe(2);
    expect(text).toContain('特写');
  });

  it('缺失镜头语言时不产出空串噪声', () => {
    expect(summarizeUnitCamera([undefined, undefined])).toBe('');
  });
});
