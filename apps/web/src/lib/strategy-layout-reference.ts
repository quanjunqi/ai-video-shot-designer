import { z } from 'zod';
import { planningJsonKey } from './planning-json-key';
import type { SceneSpatialLayout } from './scene-spatial';

export const layoutReferenceSchema = z.object({ version: z.literal('layout-ref-v1'), key: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export interface StrategyLayoutBinding { reference: z.infer<typeof layoutReferenceSchema>; layout: SceneSpatialLayout }

/** Explicit reuse protocol; never copy a baseline over conflicting model data. */
export async function bindStrategyLayout(layout: SceneSpatialLayout): Promise<StrategyLayoutBinding> {
  const snapshot = structuredClone(layout);
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(planningJsonKey(snapshot)));
  return { reference: { version: 'layout-ref-v1', key: Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('') }, layout: snapshot };
}

export function layoutReferencePrompt(prompt: string, binding: StrategyLayoutBinding): string {
  const lines = prompt.split('\n');
  const index = lines.findIndex(line => line.startsWith('只返回一个完整JSON根对象'));
  if (index < 0) throw new Error('策略布局引用缺少可绑定的JSON模板，未提交模型');
  const line = lines[index], start = line.indexOf('{'), end = line.lastIndexOf('}');
  const example: Record<string, unknown> = JSON.parse(line.slice(start, end + 1));
  delete example.spatialLayout;
  example.layoutRef = binding.reference;
  lines[index] = line.slice(0, start) + JSON.stringify(example) + line.slice(end + 1);
  const output = lines.join('\n').replace(/【先建立共享空间基准，再制定所有覆盖组】[\s\S]*?(?=【已有场景资产版本与文字设定】)/,
    `【本轮只读共享布局】${JSON.stringify(binding.layout)}\n`);
  return output + `\n【显式布局引用协议】本轮保持布局不变，仅输出layoutRef=${JSON.stringify(binding.reference)}，不得输出spatialLayout或任何局部布局改动。程序按该精确引用展开本轮快照，不修改模型机位或补原文依据。若需改布局应停止并说明需解除保留要求，不伪造新键。`;
}
