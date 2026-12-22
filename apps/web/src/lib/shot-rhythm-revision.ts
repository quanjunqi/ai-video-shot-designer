import type { ShotPlan, ShootingStrategy } from '@/types/shot-planning';
import type { BlockingProposal } from './shot-spatial-proposal';

const pause = /停顿|等待|静默|沉默|留白/;
const prohibitedActions = '辨认声源|举近|低头|点击|转头|回头|回看|转身|点头|摇头|停顿|等待|静默|沉默|留白';
const prohibitionList = new RegExp(`(?:不增加|不新增|不添加|不安排|不得新增|不要新增|禁止新增)(?:(?:${prohibitedActions})(?:、|或|和|及)){1,20}(?:任何)?$`);

/** A narrow guard for explicit removal of added pauses. Scripted pauses and
 * ambiguous revisions stay with the independent reviewer; never rewrite time. */
export function removesAddedPauses(feedback: string, source: string) {
  if (pause.test(source)) return false;
  return /(?:删除|去除|取消)[^。；\n]{0,45}(?:停顿|等待|静默|沉默|留白)/.test(feedback)
    || /(?:不得|不要|禁止)新增[^。；\n]{0,45}(?:停顿|等待|静默|沉默|留白)/.test(feedback)
    || /(?:不增加|不新增|不添加)[^。；\n]{0,45}(?:停顿|等待|静默|沉默|留白)/.test(feedback);
}

function positivePause(value: string) {
  return value.split(/[。；，\n]|但是|但|而是/).some(clause => {
    const mentions = [...clause.matchAll(/停顿|等待|静默|沉默|留白/g)];
    return mentions.some(mention => {
      const prefix = clause.slice(0, mention.index);
      // Explicit causal prohibitions may contain a long quoted environment
      // description. Do not widen the ordinary negation window: an unrelated
      // earlier “不” must not excuse a later performed pause.
      const causalProhibition = /(?:不因|不得因|不要因|不在|不得在|不要在)[^。；，！？\n]{0,100}(?:单列|另列|安排|增加|新增|设置|留出)$/.test(prefix);
      const sourceSearchProhibition = /(?:不|不得|不要|禁止)(?:加入|添加|安排|增加|新增)(?:(?:辨认声源|寻找声源|寻找声音方向)(?:或|和|及|、)?){1,3}的$/.test(prefix);
      return !causalProhibition && !sourceSearchProhibition && !prohibitionList.test(prefix) && !/(?:不|无|未|没有|禁止|避免|取消|删除|去除|无需|不得|不要)[^。；，]{0,12}$/.test(prefix);
    });
  });
}

export function assertRhythmRevision(source: string, feedback: string, plan: { strategy?: ShootingStrategy; shots?: ShotPlan['shots']; blocking?: BlockingProposal }) {
  if (!removesAddedPauses(feedback, source)) return;
  const remaining: string[] = [];
  const check = (path: string, value?: string) => { if (value && positivePause(value)) remaining.push(`${path}：${value}`); };
  plan.blocking?.groups.forEach(group => {
    group.actors.forEach(actor => check(`S${group.groupIndex}.${actor.name}.note`, actor.note));
  });
  plan.strategy?.scenes.forEach((scene, i) => {
    for (const key of ['performanceRhythm', 'coverage', 'cutPolicy'] as const) check(`strategy.scenes.${i}.${key}`, scene[key]);
  });
  plan.strategy?.coveragePlan?.forEach((group, i) => {
    for (const key of ['cutInReason', 'route', 'occlusion'] as const) check(`strategy.coveragePlan.${i}.${key}`, group[key]);
  });
  plan.shots?.forEach((shot, i) => {
    // Narrative purpose can describe somebody waiting elsewhere without
    // directing an on-camera pause. Inspect performed action and timing here;
    // semantic claims in other prose still go to independent review.
    for (const key of ['screenAction', 'timingReason'] as const) check(`S${i + 1}.${key}`, shot[key]);
    shot.timingPlan?.beats.forEach((beat, j) => check(`S${i + 1}.timingPlan.beats.${j}.reason`, beat.reason));
    check(`S${i + 1}.spatialRoute.note`, shot.spatialRoute?.note);
    shot.spatialRoute?.actors?.forEach(actor => check(`S${i + 1}.${actor.name}.note`, actor.note));
  });
  if (remaining.length) throw new Error(`明确删除无依据停顿的修订尚未落实：${remaining.join('；')}。须重新按原文动作与对白估时，不能只删画面文字或由程序裁秒`);
}
