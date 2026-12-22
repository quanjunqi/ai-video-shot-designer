// 资产与审核（三类状态之「内容产物」+ 追加式审核日志）
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { ArtifactStatus, Asset, AssetVersion, AuditEntry } from '@/types';
import { INITIAL_ASSETS } from '@/mocks/assets';
import { mockHash } from '@/lib/hash';
import { api, type ServerAsset, type ServerEpisodeAsset } from '@/lib/api/client';

const derivedRegistrations = new Map<string, Promise<void>>();
let seq = 0;
const nextAuditId = () => `audit-${Date.now().toString(36)}-${(seq += 1).toString(36)}`;

interface AssetState {
  assets: Asset[];
  auditLog: AuditEntry[];
  upsertAssets(list: Asset[]): void;
  registerDerivedAssets(list: Asset[]): Promise<void>;
  syncServerAssets(list: ServerAsset[]): void;
  updateAsset(id: string, patch: Partial<Asset>): void;
  addAssetVersion(id: string, input: { prompt: string; negativePrompt: string; imageUrl?: string; userStatement?: string; profileSnapshot?: Record<string, string> }): void;
  approveAsset(id: string, userStatement: string): void;
  rejectAsset(id: string, userStatement: string): void;
  // 撤销批准：放行后才发现图不对，得能退回待审核重新判断
  revokeApproval(id: string, userStatement: string): void;
  regenerateAsset(id: string): void;
  markStale(id: string): void;
  toggleGlobal(id: string): void;
  getAssetsByEpisode(episodeId: string): Asset[];
  getProjectAssets(projectId: string): Asset[];
  removeAsset(id: string): void;
  removeByProject(projectId: string): void;
  removeByEpisode(episodeId: string): void;
  // 后端同步
  loadAssetsFromServer(projectId: string, episodeId: string): Promise<boolean>;
  saveAssetToServer(id: string): Promise<void>;
  createAssetOnServer(projectId: string, episodeId: string, id: string): Promise<void>;
  deleteAssetFromServer(projectId: string, episodeId: string, id: string): Promise<void>;
}

function syncFromVersion(a: Asset, version: Asset['versions'][number]): Asset {
  return {
    ...a,
    currentVersion: version.version,
    prompt: version.prompt,
    negativePrompt: version.negativePrompt,
    imageUrl: version.imageUrl,
    status: version.status,
  };
}

/**
 * 资产图片地址：`Asset` 契约里没有 image_url（后端按 id 直接吐字节），
 * 所以缺省时用内容地址兜底，避免刷新/换浏览器后图片凭空消失。
 */
function serverAssetImageUrl(input: ServerAsset): string | undefined {
  const raw = (input as { image_url?: unknown }).image_url;
  if (typeof raw === 'string' && raw.trim()) return raw;
  if (!input.id) return undefined;
  return `/api/v1/assets/${encodeURIComponent(input.id)}/content`;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

/**
 * 清洗持久化/远端来的资产数组：只要不是数组、或条目缺 id/name，就丢弃。
 * `versions` 保证是数组（卡片、详情页都直接 `.some/.find`），否则同样会整页崩。
 */
function sanitizeAssets(value: unknown): Asset[] {
  if (!Array.isArray(value)) return [];
  const out: Asset[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const asset = raw as Partial<Asset>;
    if (typeof asset.id !== 'string' || !asset.id) continue;
    if (typeof asset.name !== 'string') continue;
    out.push({ ...(asset as Asset), versions: Array.isArray(asset.versions) ? asset.versions : [] });
  }
  return out;
}

function fromServerAsset(input: ServerAsset): Asset {
  const kind = input.kind === 'character' || input.kind === 'prop' || input.kind === 'scene' ? input.kind : 'scene';
  const scope = input.scope === 'global' ? 'global' : 'episode';
  const createdAt = Date.parse(input.created_at) || Date.now();
  const version: Asset['versions'][number] = {
    version: 1,
    prompt: input.prompt,
    negativePrompt: '',
    imageUrl: serverAssetImageUrl(input),
    sha256: input.sha256,
    status: 'DRAFT',
    createdAt,
  };
  return {
    id: input.id,
    projectId: input.project_id,
    episodeId: input.episode_id ?? '',
    kind,
    name: input.name,
    description: input.prompt || '服务端资产',
    scope,
    projectCharacterId: optionalString(input.project_character_id),
    currentVersion: 1,
    versions: [version],
    prompt: input.prompt,
    negativePrompt: '',
    // 服务端已经生成/交付过图：刷新、换浏览器后必须回显，不能因为本地没缓存就显示成未生成。
    imageUrl: serverAssetImageUrl(input),
    variantImageUrl: optionalString(input.variant_image_url),
    status: 'DRAFT',
    model: 'server-upload',
    stale: false,
    createdAt,
    source: 'server',
    objectKey: input.object_key,
    byteSize: input.byte_size,
    contentType: input.content_type,
  };
}

export const useAssetStore = create<AssetState>()(
  persist(
    (set, get) => ({
      assets: INITIAL_ASSETS,
      auditLog: [],

      upsertAssets(list) {
        set((s) => {
          const map = new Map(s.assets.map((a) => [a.id, a]));
          // 解读重试只补齐新对象，不能静默覆盖已有版本、审核状态或 stale 标记。
          list.forEach((a) => {
            if (!map.has(a.id)) map.set(a.id, a);
          });
          return { assets: [...map.values()] };
        });
        // 新资产自动创建到后端
        list.forEach((a) => {
          if (a.episodeId) {
            get().createAssetOnServer(a.projectId, a.episodeId, a.id).catch(() => {});
          }
        });
      },

      async registerDerivedAssets(list) {
        const key=list[0]?.episodeId;
        if(!key)return;
        const pending=(derivedRegistrations.get(key)??Promise.resolve()).catch(()=>{}).then(async()=>{
          for (const asset of list) {
            if(get().assets.some(item=>item.episodeId===asset.episodeId&&item.kind===asset.kind&&item.name===asset.name))continue;
            await api.createEpisodeAsset(asset.projectId,asset.episodeId,assetCreationInput(asset));
            set(state=>({assets:[...state.assets,asset]}));
          }
        });
        derivedRegistrations.set(key,pending);
        try{await pending;}finally{if(derivedRegistrations.get(key)===pending)derivedRegistrations.delete(key);}
      },

      syncServerAssets(list) {
        set((s) => {
          const incoming = list.map(fromServerAsset);
          const byId = new Map(incoming.map((a) => [a.id, a]));
          const merged = s.assets.map((existing) => {
            const remote = byId.get(existing.id);
            if (!remote) return existing;
            // 保留本地审核、版本和 stale 状态，只更新服务端事实字段。
            return {
              ...existing,
              projectId: remote.projectId,
              episodeId: remote.episodeId,
              kind: remote.kind,
              name: remote.name,
              description: remote.description,
              scope: remote.scope,
              prompt: remote.prompt,
              objectKey: remote.objectKey,
              byteSize: remote.byteSize,
              contentType: remote.contentType,
              source: 'server' as const,
            };
          });
          const known = new Set(s.assets.map((a) => a.id));
          incoming.forEach((asset) => {
            if (!known.has(asset.id)) merged.push(asset);
          });
          return { assets: merged };
        });
      },

      updateAsset(id, patch) {
        set((s) => ({ assets: s.assets.map((a) => (a.id === id ? { ...a, ...patch } : a)) }));
        debouncedSaveAsset(id);
      },

      // 保存新版本：旧版 SUPERSEDED，新版本直接 AWAITING_USER（待审），写审核日志
      // 「生成完成 → 自动待审」：以前新图落成 DRAFT，还得再点一遍「从分镜提取/确认」才出现在待审里，
      // 现在图回来就是待审，用户只有两个动作：通过，或者退回重做。
      // 注意：不要在 updater 里再调用 set（外层没有 return 会把整个 state 写成 undefined）。
      addAssetVersion(id, input) {
        const a = get().assets.find((x) => x.id === id);
        if (!a) return;
        const next = a.currentVersion + 1;
        const version = {
          version: next,
          prompt: input.prompt,
          negativePrompt: input.negativePrompt,
          imageUrl: input.imageUrl,
          sha256: mockHash(JSON.stringify({ id, version: next, ...input })),
          status: 'AWAITING_USER' as ArtifactStatus,
          createdAt: Date.now(),
          profileSnapshot: input.profileSnapshot,
        };
        const versions = a.versions.map((v) =>
          v.version === a.currentVersion ? { ...v, status: 'SUPERSEDED' as ArtifactStatus } : v,
        );
        const fresh = syncFromVersion({ ...a, versions: [...versions, version] }, version);
        set((s) => ({
          assets: s.assets.map((x) => (x.id === id ? fresh : x)),
          auditLog: [
            {
              id: nextAuditId(),
              artifactId: a.id,
              artifactName: a.name,
              version: next,
              sha256: version.sha256,
              action: 'EDIT',
              userStatement: input.userStatement ?? '保存新版本',
              createdAt: Date.now(),
            },
            ...s.auditLog,
          ],
        }));
        debouncedSaveAsset(id);
      },

      // 候选选择：绑定版本+哈希+声明 → USER_APPROVED（canonical）
      // 注意：updater 必须返回新状态；之前这里写成 set(() => { ... set(...) })，
      // 外层没有 return → zustand 把整个 state 置为 undefined，整页随即报错。
      approveAsset(id, userStatement) {
        const a = get().assets.find((x) => x.id === id);
        if (!a) return;
        const cur = a.versions.find((v) => v.version === a.currentVersion);
        if (!cur || a.status !== 'AWAITING_USER' || !cur.imageUrl || !userStatement.trim()) return;
        const approved = { ...cur, status: 'USER_APPROVED' as const };
        const fresh = syncFromVersion(
          { ...a, versions: a.versions.map((v) => (v.version === cur.version ? approved : v)) },
          approved,
        );
        set((s) => ({
          assets: s.assets.map((x) => (x.id === id ? { ...fresh, stale: false } : x)),
          auditLog: [
            {
              id: nextAuditId(),
              artifactId: a.id,
              artifactName: a.name,
              version: cur.version,
              sha256: cur.sha256,
              action: 'APPROVE',
              userStatement,
              createdAt: Date.now(),
            },
            ...s.auditLog,
          ],
        }));
        debouncedSaveAsset(id);
      },

      // 撤销批准：已批准的版本退回待审核。
      // 为什么需要：批准是阶段门槛（有没有图、有没有被退回），误批一张画错的图，
      // 之前只能靠「重出」绕过，图和批准记录都留着，没人知道那张是错的。
      revokeApproval(id, userStatement) {
        const a = get().assets.find((x) => x.id === id);
        if (!a) return;
        const cur = a.versions.find((v) => v.version === a.currentVersion);
        if (!cur || a.status !== 'USER_APPROVED') return;
        const reopened = { ...cur, status: 'AWAITING_USER' as const };
        const fresh = syncFromVersion(
          { ...a, versions: a.versions.map((v) => (v.version === cur.version ? reopened : v)) },
          reopened,
        );
        set((s) => ({
          assets: s.assets.map((x) => (x.id === id ? fresh : x)),
          auditLog: [
            {
              id: nextAuditId(),
              artifactId: a.id,
              artifactName: a.name,
              version: cur.version,
              sha256: cur.sha256,
              action: 'REVOKE' as const,
              userStatement: userStatement.trim() || '撤销批准，退回待审核',
              createdAt: Date.now(),
            },
            ...s.auditLog,
          ],
        }));
        debouncedSaveAsset(id);
      },

      rejectAsset(id, userStatement) {
        const a = get().assets.find((x) => x.id === id);
        if (!a) return;
        const cur = a.versions.find((v) => v.version === a.currentVersion);
        if (!cur || a.status !== 'AWAITING_USER' || !userStatement.trim()) return;
        const rejected = { ...cur, status: 'USER_REJECTED' as const };
        set((s) => ({
          assets: s.assets.map((x) =>
            x.id === id
              ? syncFromVersion({ ...a, versions: a.versions.map((v) => (v.version === cur.version ? rejected : v)) }, rejected)
              : x,
          ),
          auditLog: [
            {
              id: nextAuditId(),
              artifactId: a.id,
              artifactName: a.name,
              version: cur.version,
              sha256: cur.sha256,
              action: 'REJECT',
              userStatement,
              createdAt: Date.now(),
            },
            ...s.auditLog,
          ],
        }));
        debouncedSaveAsset(id);
      },

      // 重新生成：创建新候选（AWAITING_USER 由生成任务完成后置位）
      regenerateAsset(id) {
        set((s) => {
          const a = s.assets.find((x) => x.id === id);
          if (!a) return {};
          const next = a.currentVersion + 1;
          const version = {
            version: next,
            prompt: a.prompt,
            negativePrompt: a.negativePrompt,
            sha256: mockHash(`${id}-v${next}-regenerate`),
            status: 'DRAFT' as ArtifactStatus,
            createdAt: Date.now(),
          };
          const versions = a.versions.map((v) => (v.version === a.currentVersion ? { ...v, status: 'SUPERSEDED' as ArtifactStatus } : v));
          return {
            assets: s.assets.map((x) =>
              x.id === id ? syncFromVersion({ ...x, versions: [...versions, version] }, version) : x,
            ),
            auditLog: [
              {
                id: nextAuditId(),
                artifactId: a.id,
                artifactName: a.name,
                version: next,
                sha256: version.sha256,
                action: 'REGENERATE',
                userStatement: '重新生成',
                createdAt: Date.now(),
              },
              ...s.auditLog,
            ],
          };
        });
      },

      markStale(id) {
        set((s) => ({
          assets: s.assets.map((a) => (a.id === id ? { ...a, stale: true } : a)),
          auditLog: [
            {
              id: nextAuditId(),
              artifactId: id,
              artifactName: s.assets.find((a) => a.id === id)?.name ?? id,
              version: s.assets.find((a) => a.id === id)?.currentVersion ?? 0,
              sha256: s.assets.find((a) => a.id === id)?.versions.find((v) => v.version === (s.assets.find((x) => x.id === id)?.currentVersion ?? 0))?.sha256 ?? '',
              action: 'STALE',
              userStatement: '上游变化，下游标记失效',
              createdAt: Date.now(),
            },
            ...s.auditLog,
          ],
        }));
      },

      toggleGlobal(id) {
        const a = get().assets.find((x) => x.id === id);
        if (!a) return;
        const next = a.scope === 'global' ? 'episode' : 'global';
        set((s) => ({
          assets: s.assets.map((x) => (x.id === id ? { ...x, scope: next } : x)),
          auditLog: [
            {
              id: nextAuditId(),
              artifactId: a.id,
              artifactName: a.name,
              version: a.currentVersion,
              sha256: a.versions.find((v) => v.version === a.currentVersion)?.sha256 ?? '',
              action: 'GLOBALIZE',
              userStatement: next === 'global' ? '标记为项目全局资产' : '取消全局标记',
              createdAt: Date.now(),
            },
            ...s.auditLog,
          ],
        }));
      },

      getAssetsByEpisode(episodeId) {
        return get().assets.filter((a) => a.episodeId === episodeId);
      },

      getProjectAssets(projectId) {
        return get().assets.filter((a) => a.projectId === projectId);
      },

      removeAsset(id) {
        const a = get().assets.find((x) => x.id === id);
        set((s) => ({ assets: s.assets.filter((a) => a.id !== id) }));
        if (a && a.episodeId) {
          get().deleteAssetFromServer(a.projectId, a.episodeId, id).catch(() => {});
        }
      },

      removeByProject(projectId) {
        set((s) => ({ assets: s.assets.filter((a) => a.projectId !== projectId) }));
      },

      removeByEpisode(episodeId) {
        set((s) => ({ assets: s.assets.filter((a) => a.episodeId !== episodeId) }));
      },

      // 后端同步：从服务器加载剧集资产
      async loadAssetsFromServer(projectId, episodeId) {
        try {
          const { items } = await api.listEpisodeAssets(projectId, episodeId);
          if (items && items.length > 0) {
            const serverAssets = items.map(episodeAssetFromServer);
            const localForEpisode = get().assets.filter((a) => a.episodeId === episodeId);
            const carried = new Set<string>();
            // 服务端只认它自己知道的版本：本地刚补交付的候选（保存还在防抖队列里，
            // 或补交付后才回来）如果直接整条替换会被冲掉，用户看到的就是
            // 「任务成功了、图也在服务端，卡片却还是旧的那张」。
            const serverIds = new Set(serverAssets.map((a) => a.id));
            // 服务端还没收到的本地资产（刚派生/刚建、POST 还在路上）不能在这一步被冲掉，
            // 否则「刷新一下资产就没了」，又变成只存在浏览器里。
            const localOnly = localForEpisode.filter((a) => !serverIds.has(a.id));
            const merged = serverAssets.map((server) => {
              const local = localForEpisode.find((a) => a.id === server.id);
              if (!local) return server;
              const knownUrls = new Set(server.versions.map((v) => v.imageUrl));
              const extra = local.versions.filter((v) => v.imageUrl && !knownUrls.has(v.imageUrl));
              if (extra.length === 0) return server;
              carried.add(server.id);
              const base = server.versions.length;
              const versions = [
                ...server.versions,
                ...extra.map((v, i) => ({ ...v, version: base + i + 1 })),
              ];
              const newest = versions[versions.length - 1];
              return {
                ...server,
                versions,
                currentVersion: newest.version,
                prompt: newest.prompt,
                negativePrompt: newest.negativePrompt,
                imageUrl: newest.imageUrl,
                status: newest.status,
              };
            });
            set((s) => ({
              assets: [...s.assets.filter((a) => a.episodeId !== episodeId), ...merged, ...localOnly],
            }));
            // 本地独有的版本要尽快回写，否则关掉页面就只剩本地缓存了。
            carried.forEach((id) => debouncedSaveAsset(id));
            // 服务端没有的整条资产（刚派生出来的场景/角色）补建上去
            localOnly.forEach((a) => {
              get().createAssetOnServer(projectId, episodeId, a.id).catch(() => {});
            });
          } else {
            // 后端为空但 localStorage 有数据：自动迁移
            const localAssets = get().getAssetsByEpisode(episodeId);
            if (localAssets.length > 0) {
              localAssets.forEach((a) => {
                get().createAssetOnServer(projectId, episodeId, a.id).catch(() => {});
              });
            }
          }
          return true;
        } catch (err) {
          console.warn('[assetStore] loadAssetsFromServer failed, using local cache:', err);
          return false;
        }
      },

      // 后端同步：保存资产到服务器
      async saveAssetToServer(id) {
        const timer = assetSaveTimers.get(id);
        if (timer) { clearTimeout(timer); assetSaveTimers.delete(id); }
        const a = get().assets.find((x) => x.id === id);
        if (!a) return;
        try {
          const patch = episodeAssetToServerPatch(a);
          await api.updateEpisodeAsset(a.projectId, a.episodeId, id, patch);
        } catch (err) {
          console.warn('[assetStore] saveAssetToServer failed:', err);
          throw err;
        }
      },

      // 后端同步：在服务器创建资产
      async createAssetOnServer(projectId, episodeId, id) {
        const a = get().assets.find((x) => x.id === id);
        if (!a) return;
        try {
          await api.createEpisodeAsset(projectId, episodeId, assetCreationInput(a));
        } catch (err) {
          console.warn('[assetStore] createAssetOnServer failed:', err);
        }
      },

      // 后端同步：从服务器删除资产
      async deleteAssetFromServer(projectId, episodeId, id) {
        try {
          await api.deleteEpisodeAsset(projectId, episodeId, id);
        } catch (err) {
          console.warn('[assetStore] deleteAssetFromServer failed:', err);
        }
      },
    }),
    {
      name: 'mdp:assets',
      version: 5,
      // 清洗：localStorage 里可能残留旧版本写下的畸形数据（assets 为 null、
      // 资产缺 versions 等）。不洗就直接合并，store 的 assets 会变成 null，
      // TopBar/角色页的 `assets.map/filter` 当场 TypeError，整页被 error boundary
      // 打掉——表现出来就是"隔三差五整页报错、刷新也不好"。
      merge(persisted, current) {
        const previous = (persisted ?? {}) as Partial<AssetState>;
        return {
          ...current,
          assets: sanitizeAssets(previous.assets),
          auditLog: Array.isArray(previous.auditLog) ? previous.auditLog : [],
        };
      },
      migrate(persisted, currentVersion) {
        const previous = (persisted ?? {}) as Partial<AssetState>;
        // v4 起清空所有旧 mock 数据，角色资产只从分镜真实派生；
        // v5 起统一走上面的 merge 清洗，旧数据只需补齐字段。
        if (currentVersion < 4) {
          return { assets: [], auditLog: [] };
        }
        const assets = sanitizeAssets(previous.assets).map((asset) => ({
          ...asset,
          versions: asset.versions.map((v) => (v.version === asset.currentVersion ? { ...v, status: asset.status } : v)),
        }));
        const existingIds = new Set(assets.map((asset) => asset.id));
        INITIAL_ASSETS.forEach((asset) => {
          if (!existingIds.has(asset.id)) assets.push(asset);
        });
        return { ...previous, assets, auditLog: Array.isArray(previous.auditLog) ? previous.auditLog : [] };
      },
    },
  ),
);

// ==================== 防抖保存 ====================
const assetSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();

function debouncedSaveAsset(id: string) {
  const existing = assetSaveTimers.get(id);
  if (existing) clearTimeout(existing);
  assetSaveTimers.set(
    id,
    setTimeout(() => {
      assetSaveTimers.delete(id);
      useAssetStore.getState().saveAssetToServer(id).catch(() => {});
    }, 800),
  );
}

// ==================== 类型转换（前端 Asset ↔ 后端 ServerEpisodeAsset）====================

function episodeAssetFromServer(server: ServerEpisodeAsset): Asset {
  const versions: AssetVersion[] = (server.versions ?? []).map((v) => ({
    generation: v.generation,
    profileSnapshot: v.profile_snapshot,
    version: v.version,
    prompt: v.prompt,
    negativePrompt: v.negative_prompt,
    imageUrl: v.image_url,
    sha256: v.sha256,
    status: v.status as ArtifactStatus,
    createdAt: v.created_at,
  }));
  const currentVersion = versions.find((v) => v.version === server.current_version) ?? versions[versions.length - 1];
  return {
    id: server.id,
    projectId: server.project_id,
    episodeId: server.episode_id,
    kind: server.kind,
    name: server.name,
    description: server.description,
    scope: server.scope,
    sourceScene: server.source_scene,
    holder: server.holder,
    projectCharacterId: server.project_character_id,
    currentVersion: server.current_version,
    versions,
    prompt: currentVersion?.prompt ?? server.prompt,
    negativePrompt: currentVersion?.negativePrompt ?? server.negative_prompt,
    imageUrl: currentVersion?.imageUrl ?? server.image_url,
    variantImageUrl: server.variant_image_url,
    variantImageStatus: server.variant_image_status as Asset['variantImageStatus'],
    episodeVariant: server.episode_variant,
    status: (currentVersion?.status ?? server.status) as ArtifactStatus,
    model: server.model,
    stale: server.stale,
    createdAt: server.created_at ? new Date(server.created_at).getTime() : Date.now(),
    source: 'server',
  };
}

function episodeAssetToServerPatch(a: Asset): Partial<ServerEpisodeAsset> {
  const patch: Partial<ServerEpisodeAsset> = {
    name: a.name,
    description: a.description,
    scope: a.scope,
    source_scene: a.sourceScene,
    holder: a.holder,
    current_version: a.currentVersion,
    versions: a.versions.map((v) => ({
      generation: v.generation,
      profile_snapshot: v.profileSnapshot,
    version: v.version,
      prompt: v.prompt,
      negative_prompt: v.negativePrompt,
      image_url: v.imageUrl,
      sha256: v.sha256,
      status: v.status,
      created_at: v.createdAt,
    })),
    prompt: a.prompt,
    negative_prompt: a.negativePrompt,
    image_url: a.imageUrl,
    status: a.status,
    model: a.model,
    stale: a.stale,
    // 关联项目级资产
    project_character_id: a.projectCharacterId,
    // 单集状态变体
    episode_variant: a.episodeVariant,
    // 单集变体立绘
    variant_image_url: a.variantImageUrl,
    variant_image_status: a.variantImageStatus,
  };
  return patch;
}

function assetCreationInput(a: Asset) {
  return {
            id: a.id,
            kind: a.kind,
            name: a.name,
            description: a.description,
            scope: a.scope,
            source_scene: a.sourceScene,
            holder: a.holder,
            current_version: a.currentVersion,
            versions: a.versions.map((v) => ({
              generation: v.generation,
      profile_snapshot: v.profileSnapshot,
    version: v.version,
              prompt: v.prompt,
              negative_prompt: v.negativePrompt,
              image_url: v.imageUrl,
              sha256: v.sha256,
              status: v.status,
              created_at: v.createdAt,
            })),
            prompt: a.prompt,
            negative_prompt: a.negativePrompt,
            image_url: a.imageUrl,
            status: a.status,
            model: a.model,
            stale: a.stale,
          };
}
