import { beforeEach, describe, expect, it } from 'vitest';
import { useProjectStore } from './useProjectStore';
import type { ServerProject } from '@/lib/api/client';
import type { Project } from '@/types';

const server: ServerProject = { id: 'source-test', title: '项目', style_id: 'cel', style_version: '1', aspect_ratio: '16:9', default_text_model: 'text', default_image_model: 'image', default_video_model: 'video', status: 'pending_parse', current_source_version: 1, source_version: { version: 1, sha256: 'server', created_at: '2026-12-05T00:00:00Z' }, source_text: '服务端原文', created_at: '2026-12-05T00:00:00Z', updated_at: '2026-12-05T00:00:00Z' };
beforeEach(() => useProjectStore.setState({ projects: [] }));
describe('服务端源文权威与本地未提交恢复', () => {
  it('省略额外sourceText参数时读取API正文，不写成空串', () => {
    useProjectStore.getState().upsertServerProject(server);
    expect(useProjectStore.getState().getProject(server.id)?.sourceVersions[0].text).toBe('服务端原文');
  });
  it('本地未来版本保留恢复副本，不复活成当前源版本', () => {
    useProjectStore.setState({ projects: [{ ...useProjectStore.getState().getProject(server.id), id: server.id, status: 'pending_parse', sourceVersions: [{ version: 1, text: '未保存改写', hash: 'local', uploadedAt: 0 }, { version: 2, text: '只在本地的新版', hash: 'local2', uploadedAt: 0 }], currentSourceVersion: 2 } as Project] });
    useProjectStore.getState().upsertServerProject(server);
    const current = useProjectStore.getState().getProject(server.id)!;
    expect(current.currentSourceVersion).toBe(1);
    expect(current.sourceVersions.map(v => v.text)).toEqual(['服务端原文']);
    expect(current.recoverySourceVersions?.map(v => v.text)).toEqual(['未保存改写', '只在本地的新版']);
    useProjectStore.getState().upsertServerProject(server);
    expect(useProjectStore.getState().getProject(server.id)?.recoverySourceVersions).toHaveLength(2);
  });
});
