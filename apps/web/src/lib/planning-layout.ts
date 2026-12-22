import { z } from 'zod';
import type { DirectorInterpretation } from '@/types';
import { buildShootingStrategyPrompt } from './shooting-strategy';
import { planningSources } from './shot-planning';
import { sceneSpatialSchema, validateSceneSpatial, type SpatialReference } from './scene-spatial';
import { spatialSites } from './scene-occupancy';
import { semanticSiteCatalog } from './scene-site-catalog';
import { assertPortalSideCandidates } from './scene-relations';

const responseSchema = z.object({ version: z.literal('planning-layout-v1'), spatialLayout: sceneSpatialSchema }).strict();

/** Layout must exist before a strategy can select the application's camera menu. */
export function buildPlanningLayoutPrompt(source: string, director: DirectorInterpretation | undefined, ratio: string, references: SpatialReference[]) {
  const strategy = buildShootingStrategyPrompt(source, director, ratio, references);
  const templateLine = strategy.split('\n').find(line => line.startsWith('只返回一个完整JSON根对象'))!;
  const template = JSON.parse(templateLine.slice(templateLine.indexOf('{'), templateLine.lastIndexOf('}') + 1)) as { spatialLayout: unknown };
  return `本阶段只设计共享布景布局，下一阶段才制定覆盖组和选择摄影机坐标。不输出镜头、摄影路径、人物占位或覆盖组。
只返回JSON：${JSON.stringify({ version: 'planning-layout-v1', spatialLayout: template.spatialLayout })}
【导演解读】${JSON.stringify(director)}
【画幅】${ratio}
【原文】${source}
【引用与场次】${JSON.stringify(planningSources(source))}
${strategy.slice(strategy.indexOf('【先建立共享空间基准，再制定所有覆盖组】'), strategy.indexOf('【正式机位交接契约】'))}
以上策略阶段的coveragePlan/cameraIntent要求不在本阶段执行；本阶段仅返回planning-layout-v1与spatialLayout。全部尺寸和未明示方位作为待审设计假设。没有检查图片像素，不声称图文已一致。`;
}

export function parsePlanningLayout(content: string, source: string) {
  const parsed = responseSchema.parse(JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')));
  const layout = { ...parsed.spatialLayout, siteSelection: 'semantic-v5' as const };
  if (layout.geometryVersion !== 2) throw new Error('布局阶段必须声明空间v2及可拍地面');
  const sources = planningSources(source);
  validateSceneSpatial(layout, sources);
  const sites = spatialSites(layout);
  for (const space of layout.spaces) {
    if (![0, 1].every(parity => sites.some(site => site.spaceIds.includes(space.id) && (site.x / 5 + site.y / 5) % 2 === parity))) {
      throw new Error('布局缺少分离的人物/摄影机占位余量');
    }
  }
  for (const anchor of layout.anchors.filter(a => a.kind === 'portal' && a.provenance === 'script')) {
    if (!anchor.sourceIds.some(id => sources.find(s => s.id === id)?.text.includes(anchor.name))) throw new Error(`原文通道锚点「${anchor.name}」名称不在所引原文中`);
  }
  assertPortalSideCandidates(layout, sources, semanticSiteCatalog(layout, sites));
  return layout;
}
