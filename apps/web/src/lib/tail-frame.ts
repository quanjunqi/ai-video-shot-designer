// EXPORTS: extractLastFrameBlob, uploadBoundaryFrame
//
// 边界帧流水线：从「已采纳 Take 的视频」里抽出真实末帧，作为下一片段的首帧参考。
//
// 为什么在浏览器抽而不是在 execution 容器里装 ffmpeg：
//   - <video> + <canvas> 对同源 mp4 是原生能力，抽帧零成本、零部署（容器镜像不用加 43MB 二进制）；
//   - 抽出来的是 PNG Blob，直接走现成的资产上传链路（SHA-256 → upload → commit），
//     拿到持久 URL 后既可以当参考图，也可以被下一片段引用；
//   - 失败只影响「首帧连续性」这一个增强项，调用方降级回静帧首帧即可，不阻断主流程。
import { api } from '@/lib/api/client';
import { absoluteMediaUrl } from '@/lib/shot-video';

/**
 * 抽视频最后一帧。返回 PNG Blob；加载/解码/截图任一步失败返回 null（调用方降级）。
 * 不抛异常：抽帧是增强能力，任何失败都不该打断「采纳 Take」这个主流程。
 */
export async function extractLastFrameBlob(videoUrl: string, origin: string): Promise<Blob | null> {
  const abs = absoluteMediaUrl(videoUrl, origin);
  if (!abs) return null;
  const video = document.createElement('video');
  video.muted = true;
  video.crossOrigin = 'anonymous';
  video.preload = 'auto';
  video.src = abs;
  const cleanup = () => {
    video.removeAttribute('src');
    video.load();
  };
  try {
    // 1. 等元数据（拿 duration）
    await waitEvent(video, 'loadedmetadata', 15_000);
    if (!Number.isFinite(video.duration) || video.duration <= 0) return null;
    // 2. seek 到末尾附近：精确到末帧在部分编码下是黑帧，回退 0.1s 更稳
    video.currentTime = Math.max(0, video.duration - 0.1);
    await waitEvent(video, 'seeked', 15_000);
    // 3. canvas 截图
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h) return null;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d')?.drawImage(video, 0, 0, w, h);
    return await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
  } catch {
    return null;
  } finally {
    cleanup();
  }
}

function waitEvent(target: HTMLVideoElement, event: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      teardown();
      reject(new Error(`wait ${event} timeout`));
    }, timeoutMs);
    const onOk = () => {
      teardown();
      resolve();
    };
    const onErr = () => {
      teardown();
      // error 事件在 src 无效/解码失败时触发，video.error 带具体原因
      reject(new Error(`video ${event} failed: ${target.error?.message ?? 'unknown'}`));
    };
    const teardown = () => {
      clearTimeout(timer);
      target.removeEventListener(event, onOk);
      target.removeEventListener('error', onErr);
    };
    target.addEventListener(event, onOk, { once: true });
    target.addEventListener('error', onErr, { once: true });
  });
}

/**
 * 把末帧上传为本集资产（kind=other，不与角色/场景立绘混在一起），返回浏览器可达的图片地址。
 * 上传失败返回 null——和抽帧一样，失败只影响连续性增强，不阻断主流程。
 */
export async function uploadBoundaryFrame(input: {
  projectId: string;
  episodeId: string;
  shotIndex: number;
  blob: Blob;
}): Promise<string | null> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', await input.blob.arrayBuffer());
    const sha256 = Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
    const session = await api.createAssetUpload({
      project_id: input.projectId,
      episode_id: input.episodeId,
      kind: 'other',
      // 资产服务的 CHECK 约束只接受 project/global：传 'episode' 会 400，
      // 被 catch 静默吞掉后 tailFrameUrl 永远为空（2026-12-02 走查实测）。
      scope: 'project',
      name: `片段${input.shotIndex}·末帧`,
      prompt: '边界帧：本片段已采纳 Take 的真实末帧，用作下一片段首帧参考',
      sha256,
    });
    await api.uploadAssetContent(session.id, input.blob);
    const asset = await api.commitAssetUpload(session.id);
    // 资产服务的稳定读取地址（web-bff 反代到 asset 服务）；相对地址由调用方按需补 origin
    return `/api/v1/assets/${encodeURIComponent(asset.id)}/content`;
  } catch {
    return null;
  }
}
