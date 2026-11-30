// 评审用的最小「网关模型清单 + 接入状态」桩，只服务两条只读路由。
//
// 为什么需要它：本地没有 BFF / 模型中心时，前端所有 /api 都 404，新做的模型下拉只能显示
// 「网关不可用」。为了让人评审**填充态**的页面，起一个只读桩，把真实网关会返回的结构喂给页面。
//
// 边界（别拿它当实现）：
//   - 只在评审时手动启动，不进构建、不进部署、不影响任何生产代码路径；
//   - 只有两条路由，其它一律 404 —— 页面其余数据仍走 mock 种子，不在这里造业务数据；
//   - 返回的条目是样张：gpt-image-2 / h3-video-ref 是网关真实已启用项，文本条目是占位；
//   - 接入状态用**进程内内存**模拟保存（PUT 存、DELETE 清），只够看交互，不是真实加密入库。
//
// 用法：node scripts/review-gateway-stub.mjs [port]
//       BFF_PROXY_TARGET=http://127.0.0.1:<port> npm run dev
import http from 'node:http';

const port = Number(process.argv[2] || 8099);

const MODELS = [
  {
    model_code: 'text-chat-default',
    display_name: '文本 · GPT 兼容',
    contract_version: 'r1',
    capability: 'chat.text',
    execution_mode: 'synchronous',
  },
  {
    model_code: 'text-chat-longform',
    display_name: '文本 · 长文改写（样例）',
    contract_version: 'r1',
    capability: 'chat.text',
    execution_mode: 'synchronous',
  },
  {
    model_code: 'text-chat-struct',
    display_name: '文本 · 结构化分镜输出（样例）',
    contract_version: 'r1',
    capability: 'chat.text',
    execution_mode: 'synchronous',
  },
  {
    model_code: 'gpt-image-2',
    display_name: '图片 · gpt-image-2',
    contract_version: 'm2',
    capability: 'image.text_to_image',
    execution_mode: 'asynchronous',
  },
  {
    model_code: 'image-edit-ref',
    display_name: '图片编辑 · 参考图重绘',
    contract_version: 'm2',
    capability: 'image.image_to_image',
    execution_mode: 'asynchronous',
  },
  {
    model_code: 'h3-video-ref',
    display_name: '视频 · H3 参考生视频',
    contract_version: 'r1',
    capability: 'video.generate',
    execution_mode: 'asynchronous',
  },
];

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'GET' && url.pathname === '/api/v1/gateway-models') {
    const capability = url.searchParams.get('capability');
    const items = capability ? MODELS.filter((m) => m.capability === capability) : MODELS;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ items, next_cursor: null }));
    return;
  }

  // 评审身份：让设置页按 owner 渲染（真实环境由 BFF /api/v1/me 决定）。
  if (req.method === 'GET' && url.pathname === '/api/v1/me') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ workspace_id: 'ws_dev', actor_id: 'user_dev', role: 'owner' }));
    return;
  }

  // 模型中心接入状态（ADR-011）：内存态，PUT 保存后只回末 4 位。
  if (url.pathname === '/api/v1/model-gateway-access') {
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(access));
      return;
    }
    if (req.method === 'PUT') {
      let raw = '';
      req.on('data', (chunk) => {
        raw += chunk;
      });
      req.on('end', () => {
        let apiKey = '';
        try {
          apiKey = String(JSON.parse(raw || '{}').apiKey || '').trim();
        } catch {
          apiKey = '';
        }
        if (!apiKey) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ code: 'INVALID_BODY', message: 'apiKey is required' }));
          return;
        }
        access = {
          configured: true,
          keyHint: apiKey.length < 8 ? '****' : `****${apiKey.slice(-4)}`,
          keyVersion: access.keyVersion + 1,
          updatedAt: new Date().toISOString(),
        };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(access));
      });
      return;
    }
    if (req.method === 'DELETE') {
      access = { configured: false, keyVersion: 0 };
      res.writeHead(204);
      res.end();
      return;
    }
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ code: 'NOT_FOUND', message: 'review stub: 只有 /api/v1/gateway-models 与 /api/v1/model-gateway-access' }));
});

// 评审桩的初始状态：已接入，便于直接看到「已接入」样式；点移除可变「未接入」。
let access = {
  configured: true,
  keyHint: '****ab12',
  keyVersion: 1,
  updatedAt: '2026-11-30T07:00:00Z',
};

server.listen(port, '127.0.0.1', () => {
  console.log(`[review-stub] 网关模型清单桩已启动 http://127.0.0.1:${port}/api/v1/gateway-models`);
});
