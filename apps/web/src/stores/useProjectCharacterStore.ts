// 项目级角色档案库（Character Bible）：全剧通用角色设定，单集引用 + 状态覆盖
// 定位：项目详情页「角色库」Tab 管理，单集角色资产引用项目级设定
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { ProjectCharacter, ProjectCharacterForm } from '@/types';
import { buildCharacterPrompt } from '@/features/comic/character-prompt';
import { api, ApiError } from '@/lib/api/client';
import type { ServerProjectCharacter } from '@/lib/api/client';

/** 图片尺寸映射（宽x高） */
export const IMAGE_SIZE_MAP: Record<string, string> = {
  '1:1': '1024x1024',
  '2:3': '1024x1536',
  '3:4': '1024x1365',
  '9:16': '1024x1792',
  '16:9': '1792x1024',
  '4:3': '1152x896',
  '3:2': '1536x1024',
};

/** 基于角色档案自动生成标准立绘提示词 */
export function buildCharacterReferencePrompt(
  char: Pick<ProjectCharacter, 'name' | 'gender' | 'age' | 'identity' | 'hairstyle' | 'eyeColor' | 'facialFeatures' | 'specialMarks' | 'bodyType' | 'skinTexture' | 'top' | 'bottom' | 'shoes' | 'clothingStyle' | 'performance'>,
  visualStyle?: string,
  aspectRatio: string = '9:16'
): { prompt: string; negativePrompt: string } {
  // 外形与服装段落统一由 buildCharacterPrompt 组装，
  // 避免「角色库一处模板、单集资产另一处模板」互相漂移后又退回同一张脸。
  const built = buildCharacterPrompt(char.name, char);
  const parts: string[] = [built.prompt];

  // 设定图额外的出图规范（文字/视图分隔）
  parts.push('画面中绝对不出现任何文字、标签、标注、字母、数字、水印');
  parts.push('视图之间仅用留白分隔，不添加任何文字说明或视图名称标签');

  // 尺寸比例描述（双重保障，配合 API size 参数）
  if (aspectRatio && aspectRatio !== '1:1') {
    parts.push(`${aspectRatio}竖版构图`);
  }

  // 项目全局视觉风格
  if (visualStyle) parts.push(visualStyle);

  parts.push('masterpiece, best quality, ultra detailed, 8k');

  const negativePrompt = [
    built.negativePrompt,
    'label, annotation, caption, letter, number, word, font, typography, writing',
    'multiple characters, group photo, crowd',
  ].filter(Boolean).join(', ');

  return { prompt: parts.filter(Boolean).join(', '), negativePrompt };
}

interface State {
  characters: ProjectCharacter[];
  loading: boolean;
  // 按项目获取角色列表
  getByProject: (projectId: string) => ProjectCharacter[];
  // 获取单个角色
  getById: (id: string) => ProjectCharacter | undefined;
  // 按名称获取（项目内）
  getByName: (projectId: string, name: string) => ProjectCharacter | undefined;
  // 从后端加载项目角色库
  loadFromBackend: (projectId: string) => Promise<void>;
  // 新增角色（同步到后端）
  addCharacter: (projectId: string, form: ProjectCharacterForm) => Promise<ProjectCharacter>;
  // 更新角色（同步到后端）
  updateCharacter: (id: string, form: Partial<ProjectCharacterForm>) => Promise<void>;
  // 删除角色（同步到后端）
  removeCharacter: (id: string) => Promise<void>;
  // 批量导入角色
  importCharacters: (projectId: string, characters: ProjectCharacterForm[]) => void;
  // 更新标准立绘状态（同步到后端）
  updateReferenceImage: (id: string, updates: Partial<Pick<ProjectCharacter, 'imageUrl' | 'imageStatus' | 'imageModel' | 'imagePrompt' | 'imageNegativePrompt' | 'imageGeneratedAt' | 'imageJobId' | 'imageError'>>) => Promise<void>;
  // 设置生成中状态
  setGenerating: (id: string, jobId: string, model: string, prompt: string, negativePrompt: string) => void;
  // 设置加载图片中状态（任务已完成，等待获取图片URL）
  setLoading: (id: string) => void;
  // 设置生成成功
  setGenerated: (id: string, imageUrl: string) => void;
  // 设置生成失败
  setGenerateFailed: (id: string, error: string) => void;
}

const generateId = () => `proj-char-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/** 将后端 ServerProjectCharacter 转换为前端 ProjectCharacter */
function fromServer(sc: ServerProjectCharacter): ProjectCharacter {
  return {
    id: sc.id,
    projectId: sc.project_id,
    name: sc.name,
    gender: sc.gender,
    age: sc.age,
    identity: sc.identity,
    hairstyle: sc.hairstyle,
    eyeColor: sc.eye_color,
    facialFeatures: sc.facial_features,
    specialMarks: sc.special_marks,
    bodyType: sc.body_type,
    skinTexture: sc.skin_texture,
    top: sc.top,
    bottom: sc.bottom,
    shoes: sc.shoes,
    clothingStyle: sc.clothing_style,
    performance: sc.performance,
    imageUrl: sc.image_url,
    imageStatus: sc.image_status as ProjectCharacter['imageStatus'],
    imageModel: sc.image_model,
    imagePrompt: sc.image_prompt,
    imageNegativePrompt: sc.image_negative_prompt,
    imageGeneratedAt: sc.image_generated_at,
    imageJobId: sc.image_job_id,
    imageError: sc.image_error,
    imageAspectRatio: sc.image_aspect_ratio,
    createdAt: new Date(sc.created_at).getTime(),
    updatedAt: new Date(sc.updated_at).getTime(),
  };
}

/** 将前端 ProjectCharacter 转换为后端 CreateProjectCharacterRequest */
function toServerCreate(c: ProjectCharacterForm & { id?: string }) {
  return {
    id: c.id || generateId(),
    name: c.name,
    gender: c.gender,
    age: c.age,
    identity: c.identity,
    hairstyle: c.hairstyle,
    eye_color: c.eyeColor,
    facial_features: c.facialFeatures,
    special_marks: c.specialMarks,
    body_type: c.bodyType,
    skin_texture: c.skinTexture,
    top: c.top,
    bottom: c.bottom,
    shoes: c.shoes,
    clothing_style: c.clothingStyle,
    performance: c.performance,
    image_url: c.imageUrl,
    image_status: c.imageStatus,
    image_model: c.imageModel,
    image_prompt: c.imagePrompt,
    image_negative_prompt: c.imageNegativePrompt,
    image_aspect_ratio: c.imageAspectRatio,
  };
}

export const useProjectCharacterStore = create<State>()(
  persist(
    (set, get) => ({
      characters: [],
      loading: false,

      getByProject: (projectId) =>
        get().characters.filter((c) => c.projectId === projectId),

      getById: (id) =>
        get().characters.find((c) => c.id === id),

      getByName: (projectId, name) =>
        get().characters.find((c) => c.projectId === projectId && c.name === name),

      loadFromBackend: async (projectId) => {
        set({ loading: true });
        try {
          const { items } = await api.listProjectCharacters(projectId);
          const local = get().characters;
          const backendChars = items.map((sc) => {
            const remote = fromServer(sc);
            const mine = local.find((lc) => lc.id === remote.id);
            if (!mine) return remote;
            // 后端表没有这些列（发色/身高/配饰/性格），本地填过的不能被服务端数据抹掉，
            // 否则抽屉里改完、刷新一次就丢，用户会以为"保存没生效"。
            return {
              ...remote,
              hairColor: mine.hairColor || remote.hairColor,
              height: mine.height || remote.height,
              accessories: mine.accessories || remote.accessories,
              personality: mine.personality || remote.personality,
              // 「这版设定是 AI 设计的还是人写的」只存在本地，同样不能被后端数据抹掉
              profileSource: mine.profileSource,
            };
          });
          // 合并：后端数据优先，本地新增但未同步的保留
          const localOnly = local.filter(
            (lc) => !backendChars.some((bc) => bc.id === lc.id)
          );
          set({ characters: [...backendChars, ...localOnly] });
        } catch (err) {
          console.error('[project-characters] loadFromBackend failed:', err);
        } finally {
          set({ loading: false });
        }
      },

      addCharacter: async (projectId, form) => {
        const now = Date.now();
        const id = generateId();
        const character: ProjectCharacter = {
          id,
          projectId,
          ...form,
          imageStatus: 'not_generated',
          createdAt: now,
          updatedAt: now,
        };
        // 先本地更新，再同步后端
        set((s) => ({ characters: [...s.characters, character] }));
        try {
          await api.createProjectCharacter(projectId, toServerCreate({ ...form, id }));
        } catch (err) {
          console.error('[project-characters] addCharacter sync failed:', err);
        }
        return character;
      },

      updateCharacter: async (id, form) => {
        const char = get().getById(id);
        if (!char) return;
        // 先本地更新
        set((s) => ({
          characters: s.characters.map((c) =>
            c.id === id ? { ...c, ...form, updatedAt: Date.now() } : c
          ),
        }));
        // 同步后端
        try {
          const patch: Record<string, unknown> = {};
          if (form.name !== undefined) patch.name = form.name;
          if (form.gender !== undefined) patch.gender = form.gender;
          if (form.age !== undefined) patch.age = form.age;
          if (form.identity !== undefined) patch.identity = form.identity;
          if (form.hairstyle !== undefined) patch.hairstyle = form.hairstyle;
          if (form.eyeColor !== undefined) patch.eye_color = form.eyeColor;
          if (form.facialFeatures !== undefined) patch.facial_features = form.facialFeatures;
          if (form.specialMarks !== undefined) patch.special_marks = form.specialMarks;
          if (form.bodyType !== undefined) patch.body_type = form.bodyType;
          if (form.skinTexture !== undefined) patch.skin_texture = form.skinTexture;
          if (form.top !== undefined) patch.top = form.top;
          if (form.bottom !== undefined) patch.bottom = form.bottom;
          if (form.shoes !== undefined) patch.shoes = form.shoes;
          if (form.clothingStyle !== undefined) patch.clothing_style = form.clothingStyle;
          if (form.performance !== undefined) patch.performance = form.performance;
          if (form.imageAspectRatio !== undefined) patch.image_aspect_ratio = form.imageAspectRatio;
          await api.updateProjectCharacter(char.projectId, id, patch);
        } catch (err) {
          // 本地有、后端没有的档案（老数据 / 曾经同步失败）：PATCH 必然 404，
          // 这时补建一条，否则抽屉里「设定已保存」只是骗自己，刷新就没了。
          if (err instanceof ApiError && err.status === 404) {
            try {
              await api.createProjectCharacter(
                char.projectId,
                toServerCreate({ ...char, ...form, id: char.id }),
              );
              return;
            } catch (createErr) {
              console.error('[project-characters] updateCharacter create fallback failed:', createErr);
            }
          }
          console.error('[project-characters] updateCharacter sync failed:', err);
        }
      },

      removeCharacter: async (id) => {
        const char = get().getById(id);
        // 先本地删除
        set((s) => ({
          characters: s.characters.filter((c) => c.id !== id),
        }));
        // 同步后端
        if (char) {
          try {
            await api.deleteProjectCharacter(char.projectId, id);
          } catch (err) {
            console.error('[project-characters] removeCharacter sync failed:', err);
          }
        }
      },

      importCharacters: (projectId, characters) => {
        const now = Date.now();
        set((s) => {
          const existingNames = new Set(s.characters.filter((c) => c.projectId === projectId).map((c) => c.name));
          const newCharacters = characters
            .filter((c) => !existingNames.has(c.name))
            .map((form): ProjectCharacter => ({
              id: generateId(),
              projectId,
              ...form,
              imageStatus: 'not_generated',
              createdAt: now,
              updatedAt: now,
            }));
          return { characters: [...s.characters, ...newCharacters] };
        });
      },

      updateReferenceImage: async (id, updates) => {
        const char = get().getById(id);
        // 先本地更新
        set((s) => ({
          characters: s.characters.map((c) =>
            c.id === id ? { ...c, ...updates, updatedAt: Date.now() } : c
          ),
        }));
        // 同步后端
        if (char) {
          try {
            const patch: Record<string, unknown> = {};
            if (updates.imageUrl !== undefined) patch.image_url = updates.imageUrl;
            if (updates.imageStatus !== undefined) patch.image_status = updates.imageStatus;
            if (updates.imageModel !== undefined) patch.image_model = updates.imageModel;
            if (updates.imagePrompt !== undefined) patch.image_prompt = updates.imagePrompt;
            if (updates.imageNegativePrompt !== undefined) patch.image_negative_prompt = updates.imageNegativePrompt;
            if (updates.imageGeneratedAt !== undefined) patch.image_generated_at = updates.imageGeneratedAt;
            if (updates.imageJobId !== undefined) patch.image_job_id = updates.imageJobId;
            if (updates.imageError !== undefined) patch.image_error = updates.imageError;
            await api.updateProjectCharacter(char.projectId, id, patch);
          } catch (err) {
            // 同 updateCharacter：本地有、后端没有的档案 PATCH 会 404，
            // 不补建的话「生成了新立绘」只存在浏览器里，换台机器就没了。
            if (err instanceof ApiError && err.status === 404) {
              try {
                await api.createProjectCharacter(
                  char.projectId,
                  toServerCreate({ ...char, ...updates, id: char.id }),
                );
                return;
              } catch (createErr) {
                console.error('[project-characters] updateReferenceImage create fallback failed:', createErr);
              }
            }
            console.error('[project-characters] updateReferenceImage sync failed:', err);
          }
        }
      },

      setGenerating: (id, jobId, model, prompt, negativePrompt) => {
        set((s) => ({
          characters: s.characters.map((c) =>
            c.id === id ? {
              ...c,
              imageStatus: 'generating' as const,
              imageJobId: jobId,
              imageModel: model,
              imagePrompt: prompt,
              imageNegativePrompt: negativePrompt,
              imageError: undefined,
              updatedAt: Date.now(),
            } : c
          ),
        }));
      },

      setLoading: (id) => {
        set((s) => ({
          characters: s.characters.map((c) =>
            c.id === id ? {
              ...c,
              imageStatus: 'loading' as const,
              imageError: undefined,
              updatedAt: Date.now(),
            } : c
          ),
        }));
      },

      setGenerated: (id, imageUrl) => {
        set((s) => ({
          characters: s.characters.map((c) =>
            c.id === id ? {
              ...c,
              imageStatus: 'generated' as const,
              imageUrl,
              imageGeneratedAt: Date.now(),
              imageError: undefined,
              updatedAt: Date.now(),
            } : c
          ),
        }));
      },

      setGenerateFailed: (id, error) => {
        set((s) => ({
          characters: s.characters.map((c) =>
            c.id === id ? {
              ...c,
              imageStatus: 'failed' as const,
              imageError: error,
              updatedAt: Date.now(),
            } : c
          ),
        }));
      },
    }),
    {
      name: 'mdp:project-characters',
    }
  )
);
