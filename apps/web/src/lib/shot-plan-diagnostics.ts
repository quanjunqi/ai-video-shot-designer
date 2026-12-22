import type { ShotPlan } from '@/types/shot-planning';
import { spatialViewDiagnostics } from './scene-view';
import { unverifiedVisibilityClaims } from './shot-visibility-claims';

export interface ShotPlanDiagnostic {
  shotIndex: number;
  category: 'strategy' | 'visibility';
  description: string;
  field?: string;
}

/** Conservative contradictions in the submitted description, not a geometry
 * solver. Absence of diagnostics does not establish actual camera feasibility. */
export function shotPlanDiagnostics(plan: Pick<ShotPlan, 'shots'> & Partial<Pick<ShotPlan, 'strategy' | 'spatialProposal'>>): ShotPlanDiagnostic[] {
  return [...unverifiedVisibilityClaims(plan), ...plan.shots.flatMap((shot, index) => {
    const issues: ShotPlanDiagnostic[] = [];
    if (plan.strategy?.spatialLayout) issues.push(...spatialViewDiagnostics(plan.strategy.spatialLayout, shot).map(description => ({ shotIndex: index + 1, category: 'visibility' as const, description })));
    const previous = plan.shots[index - 1];
    // A cut into a shot followed by uninterrupted performance is legitimate.
    // Only an explicit denial of the incoming boundary contradicts a new shot.
    const continued = /^不切镜[：:]|(?:与前镜不切换|保持同镜延续|同一物理镜头内延续)|(?:延续|接续|保持|继续)[^。；]{0,24}(?:前一?镜|上一个?[^。；]{0,8}镜头)[^。；]{0,90}(?:不切镜|不需要改变观看位置|保持同一视点)|(?:不需要|无需)从前镜切入/.test(shot.cutReason);
    if (previous && previous.endSceneId === shot.openingSceneId && continued) issues.push({ shotIndex: index + 1, category: 'strategy', description: '此处另起物理镜号，但切镜依据明确要求保持同镜；请合并节拍或说明实际切点及构图变化' });
    const internalCuts = [shot.camera.movement, shot.camera.cameraZone].some(value => value.split(/[，；。]/).some(clause =>
      !/(?:不|无需|避免|禁止)[^，；。]{0,8}(?:切至|切到|切回)/.test(clause) && /(?:切至|切到|切回)/.test(clause)));
    if (internalCuts) issues.push({ shotIndex: index + 1, category: 'strategy', description: '单个物理镜头的运镜或机位含切至/切回等剪辑动作；请改为可执行的连续运镜，或按真实切点拆镜并重新校验全部原文引用' });
    const duty = [shot.purpose, shot.audienceInfo, shot.visualFocus, shot.cutReason].join('；');
    const claimsGaze = /(?:两人|二人|双方|他们|她们|两个人)[^；。]{0,12}(?:看向|注视|目光|视线|眼神)/.test(duty);
    const composition = shot.camera.composition.split(/[，；。]/).filter(clause => !/(?:没有|不含|不入画|看不到|不可见|未展示|不展示)/.test(clause)).join('；');
    const hasFaceEvidence = /(?:面部|眼睛|脸|头部|眼神|视线|目光|倒影|镜中)/.test(composition);
    if (claimsGaze && shot.camera.shotSize === '特写' && !hasFaceEvidence) issues.push({ shotIndex: index + 1, category: 'visibility', description: '本镜声称证明两人视线，但特写构图只描述局部物件/动作，缺少面部或可辨视线依据；请调整构图，或把本镜职责限定为物件状态并交由关系镜建立视线' });
    return issues;
  })];
}
