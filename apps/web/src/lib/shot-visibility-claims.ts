import { shotActionClaims } from './shot-action-evidence';

/** A narrow wording guard for a plan with no approved visual evidence. It does
 * not decide actual visibility, parse arbitrary Chinese, or turn a design goal
 * into proof. Qualifiers belong to the same sentence, not a different note. */
export function unverifiedVisibilityClaims(plan: Parameters<typeof shotActionClaims>[0]) {
  return shotActionClaims(plan).flatMap(claim => {
    if (!/(?:手|握柄|松手|手机|伞)/.test(claim.text)) return [];
    const unsupported = claim.text.split(/但是|然而|但|却/).some(part => {
      const certainty = /全程(?:清晰)?可(?:读|辨|见)|完全可见|在光轴内可读/.exec(part);
      if (!certainty) return false;
      const prefix = part.slice(0, certainty.index);
      const denied = /(?:不能|不可|不应|不保证|不预设|不证明|不声称|不等于|并非|不是|未必|无法)[^。；]{0,24}$/.test(prefix);
      const qualified = /设计目标|(?:为|是|作为)目标|待(?:实拍|预演|核验|验证)|(?:以|需)(?:实拍|预演)(?:核验|验证|确认)/.test(part)
        || /目标(?:为|是)[^。；，,！？!?]{0,24}$/.test(prefix);
      return !denied && !qualified;
    });
    return unsupported ? [{ shotIndex: claim.shotIndex, category: 'visibility' as const, field: claim.field,
      description: `${claim.field}「${claim.text}」：未验证的可辨性强断言；现有端点/焦距/光轴依据不证明手部、手机或伞面实际可读。须明确设计目标与待预演条件，或提供真实视觉核验；改写措辞本身不等于画面验收通过` }] : [];
  });
}
