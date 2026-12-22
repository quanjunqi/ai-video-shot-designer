# SPACE68 场次节奏声明归属修复

SPACE67真实审阅发现：S1收尾进入scene2，程序按openingSceneId或endSceneId命中第一镜，把scene2三条节奏声明错分给S1。错误发生在送审元数据，不能要求模型改引用掩盖。

`shotActionClaims`现按sourceLocations和实际拥有的sourceIds确定场次归属；整场节奏归第一个实际承接该场事件的镜头，局部依据聚合同场各镜原文及观察引用。终点空间不参与认领。旧简化数据缺sourceLocations时仅按开拍场景兼容，显式空数组不回退。未修改原文、镜头数字或模型输出。新复核凭据v44使旧凭据失效。

当前雨稿离线核对：97声明全部恰好覆盖，原45/52归属修正为42/55，批次24/18/24/24/7。scene2三条声明均归S2且引用scene2事件；完整送审上下文、候选快照、旧session及旧视觉响应摘要不变。脚本`space68-offline.cjs`及`space68/offline-verification.json`可复核。

验收：79项定向测试通过；全量51项Node及821项Vitest，共872通过；gate为0 error/0 warning；build成功（仍有既有大bundle提示）。已更新本地Docker web，4300的index及`/assets/index-6eLXTASB.js`与构建产物字节/SHA相符，见`space68/local-delivery.json`。

本轮新增收费调用0，未重发SPACE67失败批次或旧unknown。未完成全方案独立审阅，未采纳，媒体0。原伞柄/伞尖可辨性及唐叔中途是否始终入画的问题仍需真实摄影依据与预演核验，不能以本次归属修复宣称解决。
