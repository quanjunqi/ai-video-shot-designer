-- 019: 模型中心执行面的任务关联字段（ADR-011 / P1-b）
--
-- 背景：P1 起 execution 可以把生成任务交给独立模型中心（D:\ai-worker 的
-- /internal/ai/v1），由它负责上游模型。本地 job 与它那边的一次生成是两件事，
-- 必须能互相指认，否则「提交成功但轮询丢了」「上游已完成但本地判失败」都无法核实，
-- 只能盲目重发——而重发就是重复计费。
--
-- 设计（只增列、不改历史行、不回填）：
--   · gateway_task_id  ：模型中心返回的任务 id（提交 202 的响应体）。空串 = 本任务没走模型中心
--                        （legacy 行、未提交成功、或 P0 之前的历史行）。
--   · gateway_file_ids ：模型中心私有文件 id 列表（jsonb 数组，元素是它 /files/{id} 的 id）。
--                        本地 asset 的文件 id 与它不是一套；图生图/参考生成/基于结果继续编辑
--                        需要把本地文件先上传成模型中心文件、再把 id 记在这里，便于核实与续传。
--
-- 为什么不复用 result_payload：它是「结果」，会被后续写入覆盖/清空；而这里记的是
-- 「执行过程的可核实锚点」，生命周期比结果长（失败任务也要留 id 才能核实上游到底做没做）。
--
-- 为什么不建表：一张 (job_id, gateway_task_id) 的关联表在单次任务只对应一个上游任务时
-- 只是多一层 join；真要支持一任务多子任务（批量/多图拆分）再单独立表，不在 P1 范围。

ALTER TABLE jobs ADD COLUMN IF NOT EXISTS gateway_task_id text NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS gateway_file_ids jsonb NOT NULL DEFAULT '[]'::jsonb;

-- jsonb 数组的形态约束：空数组是默认值，也是「没有文件」的唯一表示（不用 null）。
ALTER TABLE jobs DROP CONSTRAINT IF EXISTS jobs_gateway_file_ids_array_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_gateway_file_ids_array_check
    CHECK (jsonb_typeof(gateway_file_ids) = 'array');

COMMENT ON COLUMN jobs.gateway_task_id IS
    '模型中心侧任务 id（ADR-011 P1-b）；空串表示未走模型中心。用于核实上游是否已执行、避免盲目重发。';
COMMENT ON COLUMN jobs.gateway_file_ids IS
    '模型中心私有文件 id 数组（ADR-011 P1-b）；与本地 asset 文件 id 不是一套，供参考图/结果续传核实。';
