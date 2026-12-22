# 资产基准与资源库 V5 评审

入口：http://127.0.0.1:4328/#assets 。启动：node docs/design/asset-foundation-v5/serve.cjs。

独立本地原型，无业务API和模型调用；SVG沿用V4 UI示意，不代表作品质量。未修改apps/web。

## 源码复核
- AssetStage.tsx统一页只提供单张生成；旧CharacterStage保留角色批量，PropStage/SceneStage缺统一批量队列。
- 项目已有StylePickerDialog与styleId/styleVersion，但资产页缺少当前继承信息。风格库当前useStyleStore本地持久化，不能宣称已具备服务端团队共享与不可变历史。
- SceneLookPanel/useSceneLook把本场图像质感放在episode.executionTarget.sceneLooks内，并要求执行目标已确认；应在资产阶段建立独立视觉决策，再由生产读取。
- ShotLanguage现有分类、搜索、镜头参数，但引用主要为复制文字，应补目标镜头上下文、字段差异与返回路径。

## 方案
项目风格（风格库）→地点空间（场景资产）→场次光色与参考图（继承/覆盖）→单镜景别机位与动作（镜头语言库与剧本事实）。风格库与镜头语言库保持不同职责。场次参考图只负责所声明用途，不能覆盖身份与空间。

批量流程：选择待制作→检查依赖与输入快照→逐项任务→候选→逐张审核。未知只查原任务；失败可单项重试；候选和已运行项跳过。原型故意演示失败与未知状态，不代表真实网关结果。场次编辑演示仅场次1，其他场次的正式编辑与持久化待实现。

## 评审范围与边界
五页：资产基准、风格库、镜头语言库、页面调整矩阵、共享组件。保留已批准V4七页布局，通过矩阵提出增量调整，不宣称已交付七页新实现。资源库当前为三条示例资源；实际上传、分页、服务端持久化、整项目影响计算、执行中变更锁定、费用查询、图像锁定及调度字段diff留待评审后的正式实现。

## 验证
validation.json记录交互与1440/1024/390px五页布局；所有页面截图在本目录。真实非GET请求0、模型调用0，非成片质量验收。

## 单项案例修订（当前版本）
按用户要求撤下既有三镜组合视频和拆解入口。镜头页改为6张独立手法视频卡，外链播放Higgsfield官方示例。来源、筛除理由、复用限制和未补齐项见research/README.md；现版验证入口validate-single.cjs，旧validate-video.cjs只属历史证据。

## 双库扩充（当前版本）
入口使用?v=expanded-final#styles或#lens。library-data.js / library.js为独立原型资源层，24风格/28镜头（15视频+13静态帧）。完整来源、淘汰项、验证与未补齐项见research/expansion-review.md；当前浏览器验证validate-library-ui.cjs。

## 风格用途分层（scope-1）
入口：?v=scope-1#styles。style-scope.js将24项现有素材按全局主风格/场次光色/材质与笔触组织。全局六类首屏直达，卡片与详情明确图片用途、视频继承和作用范围。三维动画暂只有静态渲染参考，动画样片与胶片颗粒/纸张独立对照待补。非当前模型效果认证。
验证使用validate-style-scope.cjs；结果research/style-scope-validation.json，三屏截图style-scope-{1440,1024,390}.png。旧分类验证脚本保留历史证据，正式业务未接入。

## 可编辑美术基准（direction-1）
入口：?v=direction-1#direction；也可从风格库“以此为美术起点”进入。art-direction.js实现选择→编辑→文本预览→范围确认→资产页摘要，支持回到编辑与撤销。当前页面会话保存、刷新重置；非业务持久化。
项目画风、地点空间、场次光色与单镜描述分别保存于原型草案字段，展开编辑。场次与材质入口不替换全局风格。布局图为固定SVG示意，配色条仅表示选择目标，不冒充生成图或模型能力。正式接入需真实引用查询、分层版本与模型适配，当前原型不证明这些能力。
验证：validate-art-direction.cjs；research/art-direction-validation.json及art-direction-{1440,1024,390}.png。不改正式库、不调用模型。

## 项目上下文整合评审（V6）
运行node project-review/serve.cjs，入口http://127.0.0.1:4329/#assets。服务只读挂载V4项目工作台和V5编辑原型，使用V4原11资产18镜，正式apps/web和项目不变。
资产准备→项目美术基准→编辑/选择模板→预览/确认→返回资产；分镜、生产显示同一会话来源。未确认返回不改项目，确认提示画面复核，不自动生成或审核。美术基准会话内保存、刷新重置，V4其他评审状态使用独立存储key。
风格库保留24项作品参考，仅日系动画插画/自然写实提供参数模板示例（待模型实测），其余条目不能直接应用。正式治理还需同题材样片、版本与参数适配。
project-review/validation.json记录三屏与流程验证，相关截图在同目录；原独立编辑原型回归保留。

## 总体设计定稿建议
见[总体评审与最终方案](final-design-review.md)。本轮结论收敛为项目美术方案+地点空间+场次光色+单镜调度四类职责；风格库内分模板/案例。V6仍有全局表单混入空间/场次/单镜、统一确认提示全量复核等探索交互，后续应按本结论收敛，当前原型不代表最终方案已全部实现。

## V7简化项目流程（当前评审入口）
http://127.0.0.1:4329/?v=simple-1#assets；见project-review/V7-review-guide.md。默认画风/参考/补充要求，细节折叠；场次另存，资产具体修改，分镜预演后关键试拍检查。验证入口validate-simple.cjs，simple-validation.json与simple-*.png；V6脚本/验证为历史证据。当前仅会话演示、刷新重置、无正式业务或模型写入。
