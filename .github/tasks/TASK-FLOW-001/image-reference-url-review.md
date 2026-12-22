# 图片 OSS URL 链路实测（2026-12-03）

结果：已实现、部署，并通过真实 gpt-image-2 三参考图生成；场景图仍待美术验收。

## 官方依据与实现

[PearAPI gpt-image-2 编辑文档](https://pearapi.apifox.cn/api-533519596) 明确支持 URL/Base64/multipart，async JSON 示例包含 URL。官方 HTML 快照在 image-url-v1/official-image-edit.html。

当前链路：BFF → execution 受控读取与原图校验 → OSS 上传/一小时 GET 签名 → 模型中心 reference_image_urls → 异步适配器 images URL → 上游轮询 → 私有结果落盘 → 业务资产。

显式开关 MODEL_GATEWAY_IMAGE_REFERENCE_MODE=url 已在本地统一 Compose 启用。默认/file 兼容原链路；同步、编辑和蒙版保持原文件路径。URL模式拒绝混用、重复、超量、内网及非法URL；提交前校验PNG/JPEG、8192单边/2500万像素和20MB总量。URL失败不自动回退base64，unknown不重发。签名/密钥不记普通日志；签名不会改变原桶ACL。

## 真实调用

- job：job_a9457bd0adec234720066ea8
- gateway：4e69702a-cddc-4fe8-a536-6db90bcfa271
- 上游：a82ec70b-2516-4e70-800d-10a39ae49360
- 网关创建：2026-12-03 10:28:29 +08:00；完成：10:32:03 +08:00；共约215秒，包含生成/查询/交付，不是上传耗时。
- 三张原图分别120667、2579515、2551206字节，合计5251388字节，未压缩。三个签名地址按GET核验200，字节数与MIME匹配。GET签名不能用HEAD验证，最初HEAD403不表示GET不可达。
- 网关持久化input文本1703字节；紧凑JSON1696字节；按当前适配器字段重构上游JSON1754字节（重构测量，不是网络抓包）。URLs=3，privateFileIDs=0，无data:内嵌图片。
- 轮询曾一次连接超时，原任务随后继续成功；没有因此再提交生成。
- 证据：image-url-v1/real-url-check.json；spatial-production-v1/master-url-{payload,submission,task}.json；输出 spatial-production-v1/master-url.png。

## 原未知任务

job_35ffc9a1bc8744f597fe51c0 / gateway0dfbc41d-e687-4dd2-ab90-bce778f8a558，7003055字节body上传在93000ms超时，request_written=false、无上游任务号，保留unknown，不推断未计费。新URL任务是用户授权的新传输验证，没有重发/覆盖原记录。

## 验证与部署

- 网关完整build/vet/race通过；变更收尾后的contracts/adapter race再次通过，非integration build-tag供应商模拟套件。
- execution PG16专用库build/vet/race：295通过、0失败、0跳过；原覆盖率脚本60.4%>55%通过。
- 台账检查通过；无前端变更，未做浏览器验收。
- 四服务镜像image-url-20261203；最后仅execution更新补回图片内容校验，容器二进制SHA256与本地候选一致：baacbf17d6bf3b890b914345247339bc17c753046119f11e9c661d57f1decd8c。
- 最终预检补强后没有再额外收费生成；传输协议未变，覆盖已由真实URL生成和新增拒绝测试共同验证。
- 回滚覆盖文件 image-url-v1/rollback.yaml 保留原镜像及file模式。未commit/push，未更改项目已采纳Take。

## 画面复核

新图入口接直走廊，走廊左窗、右墙、三盏灰吊灯及尽头闭门可辨，比旧两空间母版更一致。但桌面/地面仍明显湿亮，违反干燥哑光基准，不能将链路成功等同场景合格。保留候选；4关键构图及短视频尚未推进。
