import type { ShotCard } from '@/types';
import type { PromptBuildOptions } from '@/lib/prompt-contract';
import { cameraEnglish } from '@/lib/shot-camera';
import { h3ShotDescription } from './h3-shot-description';
import { h3FrameAlignment } from './h3-mode-contract';
import { cleanVideoSound, dialogueText, speakerName } from '@/lib/video-prompt-rules';
import { dialogueSource } from '@/lib/dialogue-source';
import { describeCharacterEntry, visibleAtStart } from '@/lib/character-presence';

/** Official H3 rewrite structure. Free-form source facts are translated before submission. */
export function buildH3Prompt(cards: ShotCard[], opts: PromptBuildOptions): string {
  const duration = Math.max(1, opts.durationSeconds ?? cards.reduce((sum, c) => sum + (c.base.estSeconds || 1), 0));
  const total = cards.reduce((sum, c) => sum + Math.max(1, c.base.estSeconds || 1), 0);
  const names = [...new Set(cards.flatMap(c => c.world.characters.map(ch => ch.name)))];
  const voices = [...new Set(cards.flatMap(c => c.acting.dialog.filter(d => d.line?.trim()).map(d => speakerName(d.speaker))))];
  const refs = opts.references ?? [];
  const mode = opts.h3InputMode ?? ((opts.references ? refs.length > 0 : opts.hasReferenceImages ?? names.length > 0) ? 'Ref2VA' : 'T2VA');
  const referenced = mode === 'Ref2VA';
  const requiredFrames = mode === 'FL2VA' ? ['first_frame', 'last_frame'] : mode === 'I2VA' ? ['first_frame'] : mode === 'L2VA' ? ['last_frame'] : [];
  if (requiredFrames.length && (refs.length !== requiredFrames.length || refs.some((r, i) => r.kind !== requiredFrames[i]))) throw new Error('H3基础帧模式的素材槽不匹配，视频尚未提交');
  const subject = (name: string) => `<Subject ${names.indexOf(name) + 1}>`;
  let elapsed = 0;
  const shots = cards.map((card, index) => {
    const description = h3ShotDescription(card, opts.staticHold);
    const start = duration * elapsed / total;
    elapsed += Math.max(1, card.base.estSeconds || 1);
    const ms = Math.round(start * 1000);
    const timestamp = `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${(ms % 60000 / 1000).toFixed(3).padStart(6, '0')}`;
    const opening = index ? `[Shot ${index + 1}] At ${timestamp}, the camera cuts to a ${cameraEnglish(card.camera)}.` : `[Shot 1] A ${cameraEnglish(card.camera)} establishes the scene.`;
    const visible = visibleAtStart(card).map(ch => `${referenced ? subject(ch.name) : ch.name} (${ch.name})`).join(', ') || 'an unoccupied environment';
    const firstPicture = index === 0 ? refs.findIndex(ref => ref.kind === 'first_frame') : -1;
    const lastPicture = index === cards.length - 1 ? refs.findIndex(ref => ref.kind === 'last_frame') : -1;
    const lines = card.acting.dialog.filter(d => d.line?.trim()).map(d => {
      const name = speakerName(d.speaker);
      const source = dialogueSource(d.speaker, d.tone);
      const device = /手机|电话|对讲机|广播|收音机|扬声器/.test(name);
      const offscreen = device || source !== 'onscreen' || !card.world.characters.some(ch => ch.name === name);
      const who = !offscreen && referenced && names.includes(name) ? `${subject(name)} (${name})` : name;
      const voice = `(S${voices.indexOf(name) + 1})`;
      const delivery = cleanVideoSound(d.tone);
      const mode = source === 'inner' ? 'speaks as an inner monologue without mouth movement' : offscreen ? 'says in an off-screen voiceover' : 'physically speaks with synchronized mouth movement';
      return `${who} ${voice}, ${delivery || 'with a natural, measured speaking delivery'}, ${mode}: <d>[Chinese]${dialogueText(d.line)}</d> ${offscreen ? 'All visible characters, including this speaker if present, keep their lips closed.' : 'The speaker closes their lips after the line; the other visible characters listen quietly.'}`;
    });
    return [opening, firstPicture >= 0 ? `The shot begins from the composition shown in <Picture ${firstPicture + 1}>.` : '',
      `Visible subjects: ${visible}. Location: ${card.base.location}.`,
      `Camera position: ${card.camera.cameraZone}. Opening blocking: ${description.blocking}.`,
      describeCharacterEntry(card) ? `Entry timing: ${describeCharacterEntry(card)}.` : '',
      `Visible action and final state: ${description.action}.`,
      description.layout ? `Fixed spatial relationships: ${description.layout}.` : '',
      `Lighting and visual treatment: ${[card.visual.keyLight, card.visual.colorTemp, card.visual.quality, card.visual.overallTone].filter(Boolean).join('; ')}.`,
      lines.length ? lines.join('\n') : 'All visible characters keep their lips closed throughout this shot, without speaking or speech-like mouth movements. Only the specified physical sounds or ambience may be heard; generate no voice, narration or vocalization.',
      lastPicture >= 0 ? `After the visible action completes, the shot ends on the planned composition shown in <Picture ${lastPicture + 1}> at ${duration.toFixed(2)} seconds.` : '',
    ].filter(Boolean).join('\n');
  }).join('\n');
  const styleRule = 'exposure, contrast, saturation, texture, and imaging treatment only; light sources and material colors follow the current shot card; do not copy people, objects, poses, or composition from the style reference';
  const hasStyle = refs.some(ref => ref.kind === 'style' || ref.styleReferenceName);
  const treatment = opts.projectVisualStyle || (hasStyle ? 'the visual treatment of the designated style reference' : 'the selected project visual style, preserving the opening reference imaging treatment when provided');
  const style = `The target video has ${treatment}, and ${duration} seconds of audiovisual action${opts.aspectRatio ? ` in ${opts.aspectRatio}` : ''}.`;
  const cast = !referenced && opts.frameCast?.length ? opts.frameCast.map((actor, index) =>
    `Person ${index + 1} is ${actor.name}. In <Picture 1>: ${actor.opening ?? 'not visible; do not show this person before the specified entry'}. In <Picture 2>: ${actor.ending ?? 'outside the ending frame'}. Both descriptions identify the same individual, not additional cast.`).join('\n') : '';
  let body = referenced ? [style, shots].join('\n') : shots.replace('[Shot 1] ', `[Shot 1] ${style} ${cast ? cast + '\n' : ''}`);
  // Natural-language visual aliases survive translation; project identities stay in the saved binding.
  if (cast) {
    const aliases = opts.frameCast!.map((a, i) => ({ name: a.name, alias: `Person ${i + 1}` })).sort((a, b) => b.name.length - a.name.length);
    const namesPattern = new RegExp(aliases.map(a => a.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');
    body = body.split(/(<d>\[Chinese\][\s\S]*?<\/d>)/g).map(text => text.startsWith('<d>') ? text : text.replace(namesPattern, name => aliases.find(a => a.name === name)!.alias)).join('');
    body = body.replace(/Person (\d+) is Person \1\./g, 'Person $1 is identified as follows.').replace(/(Person \d+) \(\1\)/g, '$1');
  }
  const sound = [...new Set(cards.flatMap(c => [cleanVideoSound(c.audio.ambient), cleanVideoSound(c.audio.sfx)]).filter(Boolean))].join('; ') || 'Quiet room tone and sounds caused by the visible actions.';
  const voiceBoundary = voices.length ? 'Only the exact tagged Chinese dialogue may be spoken, by the specified speakers; visual style does not determine spoken language.' : 'No speech, narration, singing or human vocalization. All characters keep their lips closed.';
  const audio = `overall_soundscape:\n${voiceBoundary} ${sound}\n\nnon_diegetic_music:\nN/A`;
  if (!referenced) return [h3FrameAlignment(mode, duration, cards.length), `integrated_multimodal_description:\n${body}`, audio].filter(Boolean).join('\n\n');
  const definitions = names.map(name => {
    const ref = refs.findIndex(r => r.kind === 'character' && r.name === name);
    return `${subject(name)} is ${name}${opts.identityDescriptions?.[name] ? ` (${opts.identityDescriptions[name]})` : ''}${ref >= 0 ? ` from <Picture ${ref + 1}>` : ', identified by the opening composition and shot blocking'}.`;
  });
  const pictures = refs.map((ref, index) => {
    const role = ref.kind === 'first_frame' ? 'the planned opening composition reference for [Shot 1]'
      : ref.kind === 'last_frame' ? `the planned ending composition reference for [Shot ${cards.length}]`
        : ref.kind === 'character' ? 'the visual identity reference'
          : ref.kind === 'scene' ? 'the environment layout and material reference; lighting follows the current shot card'
            : ref.kind === 'style' ? `the visual treatment reference for ${styleRule}` : 'an object appearance reference';
    return `<Picture ${index + 1}> is ${role}: ${ref.name}.${ref.styleReferenceName ? ` Also the visual treatment reference (${ref.styleReferenceName}) for ${styleRule}.` : ''}`;
  });
  const retention = [
    ...names.map(name => `${subject(name)} (appears in ${cards.map((c, i) => c.world.characters.some(ch => ch.name === name) ? `[Shot ${i + 1}]` : '').filter(Boolean).join(', ')}): fully_preserved - identity, hair, clothing, proportions.`),
    ...refs.map((ref, i) => {
      // 详细用途已在subject_definitions交代；保留段避免逐图重复，给镜头事实留出H3字符预算。
      const retention = ref.kind === 'style' ? 'attribute_transfer - imaging only, per style scope above.'
        : ref.kind === 'scene' ? 'partially_preserved - layout and materials; lighting follows shot card.'
          : ref.kind === 'character' ? 'partially_preserved - face and clothing; pose follows action.'
            : 'fully_preserved - composition or object appearance at its specified shot point.';
      return `<Picture ${i + 1}>: ${retention}${ref.styleReferenceName ? ' Also attribute_transfer - imaging only, per style scope above.' : ''}`;
    }),
  ];
  const tasks = [refs.some(r => r.kind === 'first_frame' || r.kind === 'last_frame') ? 'keyframe completion' : '', refs.some(r => r.kind !== 'first_frame' && r.kind !== 'last_frame') || !refs.length ? 'reference generation' : ''].filter(Boolean).join(' + ');
  return [`subject_definitions:\n${[...definitions, ...pictures].join('\n')}`,
    `summary:\n[${tasks}] Generate ${duration} seconds with ${cards.length} shot(s).${opts.enteringState ? ` Continue forward from the opening composition. Already completed actions remain completed. Opening state: ${opts.enteringState}.` : ''}`,
    `retention_analysis:\n${retention.join('\n')}`, `detailed_description:\n${body}`, audio,
  ].join('\n\n');
}
