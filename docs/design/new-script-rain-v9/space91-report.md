# SPACE91：真实分层包交付、恢复与视觉复核

## 结果

真实分层包已经取回，并在隔离容器中分别解析彩色和深度 PSD。工程交付通过；人物佩戴关系及生产画面未通过，不替换现有 v5 或六版历史，正式验收仍为 15/22，新增视频 0。

彩色文档的 `layer-005 / objects` 包含包体和肩带，可以一起与人物分离，但肩带没有独立成层。隐藏这一层后，`topwear` 仍残留肩部带状结构，不能当作干净去包或正确远侧佩戴。证据见 [移除对比](space91/bag-removal-comparison.png)、[彩色图层](space91/doc0-layers.jpg) 和 [视觉记录](space91/visual-review.json)。

诊断用普通 alpha 合成有脸部、头发和眼睛异常；尚未检查 PSD 原生合并预览，不能将诊断合成异常直接归因为原生 PSD 显示失败。输出画布由输入 1024×1536 改为 1280×1280，不可直接沿用旧分镜坐标。深度文档不是第二份彩色候选。图层名也不是人物或道具实体绑定。

## 交付故障与修复

最初返回 `INVALID_LAYERED_PACKAGE`，原包实际包含两个 PSD。旧网关强制每包恰好一个 PSD，与已保存的官方说明不符：说明只描述 ZIP 内包含 PSD，没有文档数量限制，见 [文档存档](space75/image-layered.md)。

现允许每个候选 ZIP 包含 1–4 个 PSD；上限 4 是本地资源策略。多文档解析必须显式选择索引，不自动将深度图当彩色图。原有路径、CRC、压缩比、展开量和文件大小保护保留。失败诊断只记录固定原因枚举、字节数、摘要及数量，不记录文件名、签名 URL 或原始错误。

恢复先在 execution 同步保留独立审计，再读取原任务的原交付；新恢复操作不调用生成，重复操作只查询。管理文件代理完整暂存后才交付，超额或读取失败不能返回成功截断文件。

## 调用与来源

- 输入资产：`ast_47825bbd69618368e3a801de`；SHA256 `0eb5affbbc15d631b76aadeeb1b1ae19a78d456583eb48bb59a7cb51fb81bc0e`。
- 原操作：`dee34a49-bf78-49fa-88b0-cbe6e48ea91b`；原网关任务：`b56a255a-733d-4b3b-92b6-ab961fc1117d`。
- 模型配置：`be23c871-3f10-4595-9d01-e39b332fcad8`，`image-layered-candidate`。
- 生成审计 1285 最终 success；交付恢复审计 1289 保留旧约束失败，1290 success。共 1 次生成、2 次受审计原交付恢复，网关 `attempt_count=1`，没有重新生成。
- ZIP：1,415,972 字节；SHA256 `92c73176400108636d96ef97d71d2dd8cd6dbe717b63d254b58ef6ebffda18f8`。
- 两个 PSD 均为 1280×1280、21 个平面像素层，各 8,479,016 字节。原 ZIP、选中文档及导出 PNG 均保存并复算摘要。
- 返回费用字段为 0 且计价单位为空，费用尚未校准，不能解释为免费。

原始证据：[最终审计](space91/audits-final.json)、[网关任务](space91/gateway-final.json)、[宿主摘要](space91/host-digest-verification.json)。1289 的失败与早期 processing 观察保留，不覆盖为成功历史。

## 验证

- execution 和网关均通过 `go build ./...`、全量 `go test ./... -race` 和 `go vet ./...`，使用本机 Go 1.27。最后新增的 HTTP 契约测试另通过 managementtest race/vet。
- Python 32 项测试通过，覆盖多文档默认拒绝、显式索引与非法索引。
- 两份真实 PSD 分别在无网络、只读根、非 root、1 GiB 内存、CPU 1、PID 32、90 秒时限容器中完成解析，清理确认。未选择文档的真实 ZIP 按预期拒绝。
- 网关三个运行二进制与宿主构建摘要一致；v5、六版历史、实际参考和审计回读通过。

证据：[Python](space91/python-tests.log)、[execution](space91/execution-race-diagnosis.log)、[网关](space91/gateway-race-final.log)、[部署](space91/deployment-final.json)、[彩色解析](space91/isolated-doc0/isolation.json)、[深度解析](space91/isolated-doc1/isolation.json)。

## 后续边界

这次验证支持将分层结果作为局部编辑材料，尚不支持自动纠正佩戴或直接生产。下一步应先核对原生合并预览，再对残留肩带建立精确遮罩与局部修补对照；通过完整人物、朝向、单包及遮挡复核后，才进入场景传递。不继续重复相同文字生成。
