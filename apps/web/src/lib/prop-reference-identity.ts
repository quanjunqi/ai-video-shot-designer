import type { ShotCard } from '@/types';

/** Only explicit pocket concealment is recognized; a container alone says nothing about visibility. */
export function concealedPocketPropNames(card: ShotCard, pose: 'start' | 'end'): Set<string> {
  const continuity = card.propContinuity;
  const states = pose === 'start' ? continuity?.before : continuity?.after;
  const names = new Set<string>();
  for (const state of states ?? []) {
    const clauses = state.detail.split(/[，,；;。]/).map(text => text.trim()).filter(Boolean);
    const concealment = new Set(['袋内不示', '袋内不可见']);
    if (state.hand !== 'none' || state.placement !== 'worn' || !/袋内$/.test(state.position.trim())
      || !clauses.some(clause => concealment.has(clause))
      || clauses.some(clause => !concealment.has(clause) && /可见|外露|露出|透明/.test(clause))) continue;
    const identity = continuity?.registry.props.find(prop => prop.id === state.propId);
    if (identity) names.add(identity.name);
  }
  return names;
}

/** 多份外形参考不等于多件道具；穿戴容器也不能再摆一份在桌上。 */
export function describePropReferenceIdentity(card: ShotCard, pose: 'start' | 'end'): string {
  if (!card.world.props.length) return '';
  const continuity = card.propContinuity;
  const states = pose === 'start' ? continuity?.before : continuity?.after;
  const worn = states?.filter(state => state.placement === 'worn' && card.world.props.some(prop => prop.propId === state.propId))
    .map(state => `${continuity?.registry.props.find(prop => prop.id === state.propId)?.name}仅在${state.holder}的${state.position}，不另放一份在桌面或地面`) ?? [];
  return `【道具参考身份合并】角色图中佩戴的物体与同名独立道具图是同一个实体；多张参考只补充同一外形，不能据参考图数量复制道具。数量、持有人与位置只按本时点账本，不为展示道具全貌而新增实例。${worn.join('；')}`;
}
