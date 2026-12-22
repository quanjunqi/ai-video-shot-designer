import type { PromptBuildOptions } from './prompt-contract';

export type H3InputMode = NonNullable<PromptBuildOptions['h3InputMode']>;
const baseFields = ['integrated_multimodal_description', 'overall_soundscape', 'non_diegetic_music'];
const refFields = ['subject_definitions', 'summary', 'retention_analysis', 'detailed_description', 'overall_soundscape', 'non_diegetic_music'];

export function h3FrameAlignment(mode: H3InputMode, seconds: number, lastShot: number): string {
  if (mode === 'I2VA') return 'For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.';
  if (mode === 'FL2VA') return `How the reference pictures align with the target video — Picture 1 (from Shot 1) aligns with the 0.00-second mark of the target video; Picture 2 (from Shot ${lastShot}) aligns with the ${seconds.toFixed(2)}-second mark of the target video.`;
  if (mode === 'L2VA') return `How the reference pictures align with the target video — <Picture 1> (from [Shot ${lastShot}]) aligns with the ${seconds.toFixed(2)}-second mark of the target video.`;
  return '';
}

/** Applied to the actual payload before any paid preparation and after compilation. */
export function assertH3PayloadContract(input: { prompt: string; duration: number; first_frame_url?: string; last_frame_url?: string; reference_image_urls?: string[] }) {
  const mode: H3InputMode = input.first_frame_url && input.last_frame_url ? 'FL2VA' : input.reference_image_urls?.length ? 'Ref2VA' : 'T2VA';
  if (Boolean(input.first_frame_url) !== Boolean(input.last_frame_url) || (input.first_frame_url && input.reference_image_urls?.length)) throw new Error('H3帧输入模式不一致，视频尚未提交');
  const fields = [...input.prompt.matchAll(/(?:^|\n)(subject_definitions|summary|retention_analysis|detailed_description|integrated_multimodal_description|overall_soundscape|non_diegetic_music):/g)].map(m => m[1]);
  if (JSON.stringify(fields) !== JSON.stringify(mode === 'Ref2VA' ? refFields : baseFields)) throw new Error(`H3 ${mode}官方字段或顺序不一致，视频尚未提交`);
  if (mode === 'FL2VA') {
    const shots = [...input.prompt.matchAll(/\[Shot (\d+)\]/g)].map(m => Number(m[1]));
    const last = Math.max(1, ...shots);
    if (!input.prompt.startsWith(h3FrameAlignment(mode, input.duration, last) + '\n\n')) throw new Error('H3首尾帧对齐首行、时长或终镜不一致，视频尚未提交');
    if (/<Subject \d+>|\[reference generation\]/.test(input.prompt) || [...input.prompt.matchAll(/<Picture (\d+)>/g)].some(m => Number(m[1]) > 2)) throw new Error('H3首尾帧混入全参考标签或未知帧编号，视频尚未提交');
  }
}
