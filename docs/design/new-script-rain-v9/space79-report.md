# SPACE79 存储写入恢复与局部修订实图验证

2026-12-10。本轮局部画面确有改善；正式作品验收仍15/22。无视频生成、无commit/push/远程部署。

## 原任务结论补充

SPACE78任务719d0a60-f2a5-4eca-944e-b334c7dbe980仍failed/polling/UPSTREAM_TASK_FAILED，无输出元数据。核对当前openaiimage适配器，该码仅在合法上游任务响应status=failed时产生；upstream_state=running是上次非终态轮询保存值，不能据此推断仍在生成。现有恢复接口只接failed/delivery等适用情形，不适用于该明确失败任务。原任务保留，收费金额无法从现有记录确认。

## 新阻塞与修复

真实UI尝试停在标注素材PUT上传，返回500，并未建立新生成意图或发模型。诊断不是网络推测：SeaweedFS素材库原Max16/Free0，assets.writables为空；容器磁盘仍有894GB空余。卷槽被默认集合与assets集合占用，assets卷满后无法再分配。

仅修改object-store的-volume.max为${ASSET_STORE_MAX_VOLUMES:-128}，原64MB卷大小、数据卷、其他服务及gateway-object-store不动。仓库和实际本地compose同步；只重建素材存储服务，无删卷/删素材。重建后Max128/Free112；实际上传后assets出现新可写卷。旧原图及SPACE74较好候选逐一SHA不变。

说明见deploy/stack/object-store-capacity.md。该上限不是无限存储或立即预分配，实际容量仍受集合分配和磁盘限制。两份compose config解析及命令断言通过，无产品前端/Go代码变更，未重复运行与此无关的前端门禁。

## 1次实际生成

恢复写入后，同一工作台入口上传→提交→SHA回读成功，独立新意图d93e8db5-1d15-4d38-b989-fb74d4ceda28正常保存并回读，再提交job_c0e0e337382700cb886d8035。执行日志关联模型中心514f5f7c-e8a8-492a-a8b9-e72693ab0cfa，审计1259 success/73160ms。

相对SPACE78失败请求，原图、标注SHA、框选、提示词、模型、比例逐项相等；相对SPACE77黑框交付，只有标注颜色发生预期修正。实际2 URL顺序与字节SHA核实，固定交付asset ast_f6a33c6798b732b73d1a82be SHA ed463d05be89d19775efdf4900075a9d5408d0bde2e6ff1d5fddfc6cf10e7b14匹配。模型没有seed锁定，多次生成有随机性，不能用这一样本证明颜色的唯一因果或成功率。

## 实看结论与选版

放大对照：近侧右臂后的多余灰色包状残留消失，背景补全，标注无残留；远侧包体、空手、袖子和唐叔右手持闭合绿伞保留。整图人物位置、全身构图和光色未见明显退化，不声称框外像素不变。肩带完整挂法仍不能凭此图证明，原人物目标包络/门结构和正式机位的缺口仍未验收。

候选返回未自动替换base；我完成实图检查后，经4300版本页显式选作当前待审版本，刷新后selectedRevisionId仍为该候选。旧图/失败记录均保留，无旧结束图继承，构图/切点未批准，浏览器错误0。原正式项目源文未改。不是正式作品采纳，未推进视频。

后续优先从这张局部改善的候选检查完整构图与场景结构，避免反复回到错误基底；首尾与跨镜头衔接仍须另验。图片局部修订仅是软参考编辑，本轮不证明蒙版、硬几何或稳定控制能力。

证据：space79/{prior-task-status,network,storage-before,storage-verified,original-media-verification,compose-validation,transport-verification,audit,manual-review,selection-verification}.json；candidate.png、comparison.png、selected-after-reload.png。
