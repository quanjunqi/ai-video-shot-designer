# SPACE72 固定光轴开拍图验证与提交诊断

2026-12-10。用户授权开始真实构图试图。当前无生成图片可评审，未进入视频验证；SPACE71 S1的文本通过不等于媒体通过。

## 已完成

- 实看人物、唯一绿伞、内外场景与材质参考。室内旧母版视角不符且无长凳，未作为完整布局参考。
- 依据SPACE71计划及SPACE65原文，明确交伞前开拍状态；实际数组为构图包络、材质、顾遥、唐叔、伞，共5张。包络不证明手/伞动态遮挡；关闭玻璃门是本次设计条件，不声称原文明示。
- 唯一意图保存回读，经BFF/execution提交1次，模型gpt-image-2。未重新提交。
- 业务任务 `job_709fb9108c2b9efeb79a30d0`；模型中心任务 `0e6c49fc-4b05-430f-9df4-dbeb870db3e6`。

## 已确认的链路故障

模型中心原任务为unknown/submitting，错误UPSTREAM_RESULT_UNKNOWN，无上游任务号。安全诊断显示：上传阶段网络/协议中断，耗时43045ms，请求正文6556799字节，headers_written=true、request_written=false、first_byte=false，HTTP状态0。上传预算93000ms、上下文约179秒；证据不支持“已耗尽超时预算”的结论，也不能证明上游未计费。

实际保存输入为reference_file_ids，未走reference_image_urls。运行容器缺MODEL_GATEWAY_IMAGE_REFERENCE_MODE；当前工作树compose虽已有url默认，实际启动的D盘compose遗漏该项。这是已确认部署漂移，Base64正文显著增加上传体积，但不能据此断言网络中断的唯一原因。

无上游ID、无交付元数据，现有查询/交付恢复接口不能找回结果。未篡改原任务、未填造上游ID、未重发。

审计1249记录failed、45909ms、成本0.000000 CNY；此处0是系统记录值，不能当作上游未扣费凭证。参见audit-readback.txt。

## 后续配置修复与验证

只为D:/ai-video-shot-designer/deploy/stack/compose.yaml的execution同步URL模式默认项，未改其他服务或镜像。重建前查询无queued/running/pending/retrying任务；compose config校验通过。重建后health=healthy、referenceMode=url、OSS配置齐备、上传器启用。原unknown未重发。

存储独立验证不调用模型：原构图参考6470字节上传OSS并经一小时GET签名读回，PUT/GET均200，SHA及字节完全一致；未输出密钥/签名URL。此验证证明当前OSS读写可用，不证明上游已收到新的URL请求。

现有定向回归通过：`go test ./internal/worker ./internal/objstore -run 'TestImageURL|TestSignedUpload' -count=1`。覆盖参考顺序、URL输入、未知不重试、上传失败不回退及签名有效期。未新增产品代码，无需重复上轮全量前端检查。

## 剩余验收

尚无图片，因此朝向、持伞手、顾遥空手、尺度、门凳关系及画风均未媒体验收。后续若新增一次调用，需明确接受可能与本次重复计费；新的URL配置不用于重发旧unknown。视频调用0。

证据：space72/{reference-inventory,guide-provenance,submission-diagnosis,deployment-verification,oss-storage-verification}.json，以及s1-opening-fixed-axis/{intent,transport-verification,task-readback}.json。


## 用户明确授权后的新增调用结果

用户回复“可以”，明确同意另增1次开拍图并接受可能重复计费。新增独立意图s1-opening-fixed-axis-url-authorized，旧unknown完整保留；提示词、5参考及原文/候选摘要不变。

- 新业务任务job_a84d449c7d3cb9af0b264979，模型中心a29872f0-a897-41a3-8943-88097a7d4e65；已取得真实上游ID并完成交付。
- 安全SQL核对实际input包含5条reference_image_urls，不含reference_file_ids。未输出签名URL。
- 审计1250 success，78882ms；成本记录0不是供应商实际零扣费凭证。
- 固定资产ast_c8cc053cec36e9efdb8d4373，SHA b46660865e105ac276fc63217a525f210588a0eb04d7eeecb9bb4cb12584f7b6，1920×1088；资产回读与本地字节完全相同。请求16:9，返回比例略有偏差，未裁剪原图。

实看通过：两人面向对方；顾遥空手、未掏手机/接伞；唯一合拢绿伞；本色和室内暖/室外冷分区保留。

实看未通过：唐叔本人左手持伞，顾遥本人右肩背包；近侧手/肩替代了要求的远侧手/肩。顾遥中心目测约32%/高度79%，偏离42.9%/59.3%；唐叔高度目测约95%，偏离83%。这些是实图粗估，不是自动人体检测。玻璃门与旁窗完整结构仍未能可靠验收。没有把画面左右混同人物本人左右。

判断：本次证明URL提交/交付可用，未证明绘图模型精确执行人物左右及构图；没有证据锁定某张参考是唯一原因。开拍图保持AI_READY候选、approved=false，未采纳正式镜头、未推进视频。下一轮应先加强可见姿态/手肩参考与构图检查，不能以长提示词或网关success代替画面通过。新收费调用须另有授权。

证据：space72/additional-call-authorization.json与space72/s1-opening-fixed-axis-url-authorized/{intent,transport-verification,result,manual-review}.json、audit-readback.txt及image.png。
