import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 回归（2026-12-02）：沈雾的档案只活在浏览器 localStorage 里，服务端 project_characters 没有这一行。
 *
 * 成因：角色库「从剧本导入」走 importCharacters，只 set 本地状态、从不 POST；
 * 另外 loadFromBackend 把「服务端没有、本地有」的档案原样保留，也不补建。
 * 于是换浏览器/清缓存就整批消失，而界面上看不出任何异常。
 *
 * 现在要求：导入即落库；加载时发现本地独有的档案，补建到服务端。
 */
const createProjectCharacter = vi.fn();
const listProjectCharacters = vi.fn();

vi.mock('@/lib/api/client', () => ({
  api: {
    get createProjectCharacter() {
      return createProjectCharacter;
    },
    get listProjectCharacters() {
      return listProjectCharacters;
    },
    updateProjectCharacter: vi.fn(),
    deleteProjectCharacter: vi.fn(),
  },
  ApiError: class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  },
}));

type Character = {
  id: string;
  projectId: string;
  name: string;
  hairColor?: string;
};

async function freshStore() {
  vi.resetModules();
  const mod = await import('./useProjectCharacterStore');
  return mod.useProjectCharacterStore;
}

/** 表单要全字段：这里只关心名字和关键项，其余留空 */
function form(name: string, extra: Record<string, string> = {}) {
  return {
    name,
    gender: '',
    age: '',
    identity: '',
    hairstyle: '',
    eyeColor: '',
    facialFeatures: '',
    specialMarks: '',
    bodyType: '',
    skinTexture: '',
    top: '',
    bottom: '',
    shoes: '',
    clothingStyle: '',
    performance: '',
    ...extra,
  };
}

function seed(characters: Character[]) {
  localStorage.setItem(
    'mdp:project-characters',
    JSON.stringify({
      state: {
        characters: characters.map((c) => ({ ...c, versions: [], imageStatus: 'not_generated' })),
      },
      version: 0,
    }),
  );
}

describe('project character 同步到服务端', () => {
  beforeEach(() => {
    localStorage.clear();
    createProjectCharacter.mockReset();
    listProjectCharacters.mockReset();
    createProjectCharacter.mockResolvedValue({});
  });

  it('导入角色时逐个建到服务端', async () => {
    const store = await freshStore();
    store.getState().importCharacters('p1', [
      form('沈雾', { gender: '女', hairstyle: '长发', top: '红风衣' }),
      form('林小满', { gender: '男', hairstyle: '短发', top: '荧光绿冲锋衣' }),
    ]);

    expect(store.getState().characters.map((c) => c.name)).toEqual(['沈雾', '林小满']);
    expect(createProjectCharacter).toHaveBeenCalledTimes(2);
    const [, payload] = createProjectCharacter.mock.calls[0];
    expect(payload.name).toBe('沈雾');
    expect(payload.top).toBe('红风衣');
    // 本地生成的 id 要带上去，否则服务端另发一个 id，下次加载就对不上号
    expect(payload.id).toBe(store.getState().characters[0].id);
  });

  it('同一批里重名的只导入一次', async () => {
    const store = await freshStore();
    store.getState().importCharacters('p1', [form('沈雾'), form('沈雾')]);
    expect(store.getState().characters).toHaveLength(1);
    expect(createProjectCharacter).toHaveBeenCalledTimes(1);
  });

  it('加载时把服务端没有的本地档案补建，并合并同名但 id 不同的那份', async () => {
    seed([
      { id: 'local-shenwu', projectId: 'p1', name: '沈雾' },
      { id: 'local-jiaoshu', projectId: 'p1', name: '焦叔', hairColor: '黑色' },
    ]);
    const store = await freshStore();
    listProjectCharacters.mockResolvedValue({
      items: [
        { id: 'srv-jiaoshu', project_id: 'p1', name: '焦叔', gender: '男', image_status: 'generated' },
        { id: 'srv-linxiaoman', project_id: 'p1', name: '林小满', gender: '男', image_status: 'generated' },
      ],
    });

    await store.getState().loadFromBackend('p1');

    const names = store.getState().characters.map((c) => c.name).sort();
    // 不能出现两张焦叔，也不能把本地独有的沈雾丢掉
    expect(names).toEqual(['沈雾', '焦叔', '林小满'].sort());
    const jiaoshu = store.getState().characters.find((c) => c.name === '焦叔');
    expect(jiaoshu?.id).toBe('srv-jiaoshu');
    // 后端没有的列（发色）要保留本地填的
    expect(jiaoshu?.hairColor).toBe('黑色');

    // 只给服务端缺的那条补建，已有的不能再建一份
    expect(createProjectCharacter).toHaveBeenCalledTimes(1);
    expect(createProjectCharacter.mock.calls[0][1].name).toBe('沈雾');
  });

  it('服务端那一格是空的，不用空值盖掉本地已填的设定', async () => {
    seed([{ id: 'local-shenwu', projectId: 'p1', name: '沈雾' }]);
    const store = await freshStore();
    // 本地这条手里有完整设定，服务端只有名字（早期只写本地的残留行）
    store.setState({
      characters: [
        {
          ...form('沈雾', { gender: '女', hairstyle: '长发', top: '红风衣', shoes: '红色高跟鞋' }),
          id: 'local-shenwu',
          projectId: 'p1',
          imageStatus: 'not_generated',
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    });
    listProjectCharacters.mockResolvedValue({
      items: [{ id: 'local-shenwu', project_id: 'p1', name: '沈雾', gender: '', hairstyle: '', top: '' }],
    });

    await store.getState().loadFromBackend('p1');

    const shenwu = store.getState().characters.find((c) => c.name === '沈雾');
    expect(shenwu?.gender).toBe('女');
    expect(shenwu?.top).toBe('红风衣');
    expect(createProjectCharacter).not.toHaveBeenCalled();
  });
  it('补建时带图的档案直接标成 generated，否则角色库只显示占位', async () => {
    const store = await freshStore();
    store.getState().importCharacters('p1', [
      { ...form('沈雾'), imageUrl: 'http://localhost:4300/api/v1/assets/ast_x/content', imageStatus: 'not_generated' },
    ]);
    const [, payload] = createProjectCharacter.mock.calls[0];
    expect(payload.image_status).toBe('generated');
    expect(payload.image_url).toContain('ast_x');
  });
});
