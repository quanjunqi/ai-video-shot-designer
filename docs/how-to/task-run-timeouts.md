# 同步模型调用的超时预算

`POST /api/v1/tasks/run` 经网页代理、BFF、execution调用模型中心。模型中心流式总预算为600秒；外层不能先以300秒取消。取消已发出的生成可能留下unknown，因此任何未知请求都不自动重发。

默认分层：模型中心600秒 → execution630秒 → BFF660秒 → nginx720秒。普通接口仍300秒；更早的调用方deadline或取消仍向下传递。token预算与时间预算分别管理，省略max_output_tokens不代表无限执行。

execution与BFF读取同一个`TASK_RUN_TIMEOUT`（Go duration），默认`10m30s`，允许`10m30s`至`1h`，非法值启动拒绝。该值是execution的同步生成预算，BFF额外加30秒。修改此环境变量必须同步将外层nginx精确入口`/api/v1/tasks/run`的`proxy_read_timeout`调整至高于BFF预算；默认720秒适用于默认630秒配置。容器环境由deploy/stack/compose.yaml映射。

仅精确POST任务试跑入口采用长预算，任务列表/取消/重试等接口保留原预算。普通HTTP客户端不被请求修改；长任务复制客户端配置并复用transport连接池。异步视频任务协议和后台续查不受本调整影响。

本地部署：编译execution和web-bff的Linux二进制，更新stack/bin；重新构建execution/web-bff/web镜像并启动三个服务。核对容器二进制摘要、TASK_RUN_TIMEOUT环境值、nginx -t与健康检查。不要重建或重发仍未知的旧模型请求。
