// 评审用的最小「网关模型清单」桩，仅服务 /api/v1/gateway-models。
//
// 为什么需要它：本地没有 BFF / 模型中心时，前端所有 /api 都 404，新做的模型下拉只能显示
// 「网关不可用」。为了让人评审**填充态**的页面，起一个只读桩，把真实网关会返回的结构喂给页面。
//
// 边界（别拿它当实现）：
//   - 只在评审时手动启动，不进构建、不进部署、不影响任何生产代码路径；
//   - 只有一条路由，其它一律 404 —— 页面其余数据仍走 mock 种子，不在这里造业务数据；
//   - 返回的条目是样张：gpt-image-2 / h3-video-ref 是网关真实已启用项，文本条目是占位。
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

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ code: 'NOT_FOUND', message: 'review stub: 只有 /api/v1/gateway-models' }));
});

server.listen(port, '127.0.0.1', () => {
  console.log(`[review-stub] 网关模型清单桩已启动 http://127.0.0.1:${port}/api/v1/gateway-models`);
});
