package job

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"log"
)

type terminalDB interface {
	Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
	QueryRow(context.Context, string, ...any) pgx.Row
}

func (s Store) Complete(ctx context.Context, id string, ok bool, result json.RawMessage, msg string) error {
	return completeOn(ctx, s.Pool, id, ok, result, msg)
}

// CompleteTx lets the worker commit the terminal result and audit together.
func (s Store) CompleteTx(ctx context.Context, tx pgx.Tx, id string, ok bool, result json.RawMessage, msg string) error {
	return completeOn(ctx, tx, id, ok, result, msg)
}
func completeOn(ctx context.Context, q terminalDB, id string, succeeded bool, resultPayload json.RawMessage, errMsg string) error {
	status := "succeeded"
	if !succeeded {
		status = "failed"
	}
	progress := 0.0
	if succeeded {
		progress = 100
	}
	// 结果写入 result_payload —— **绝不覆盖 intent_payload**：
	// 意图是任务的输入事实（重试时 worker 还要从它解析 modelId），结果另存一列。
	if len(resultPayload) > 0 {
		// 使用 string 传递并显式转换为 jsonb，避免 pgx 驱动处理 []byte 时的编码问题
		payloadStr := string(resultPayload)
		tag, err := q.Exec(ctx, `UPDATE jobs SET status=$1,progress=$2,error=$3,result_payload=$4::jsonb,finished_at=now(),updated_at=now() WHERE id=$5`, status, progress, errMsg, payloadStr, id)
		if err != nil {
			log.Printf("job store: Complete update error id=%s err=%v", id, err)
			return err
		}
		log.Printf("job store: Complete id=%s status=%s payloadLen=%d rowsAffected=%d", id, status, len(resultPayload), tag.RowsAffected())
		return nil
	}
	tag, err := q.Exec(ctx, `UPDATE jobs SET status=$1,progress=$2,error=$3,finished_at=now(),updated_at=now() WHERE id=$4`, status, progress, errMsg, id)
	if err == nil {
		log.Printf("job store: Complete id=%s status=%s (no payload) rowsAffected=%d", id, status, tag.RowsAffected())
	}
	return err
}

// FailOrRetry 处理一次执行失败：未达 max_attempts 则**退避重排**（回到 queued），
// 达到上限则进入**死信**（failed + dead_lettered_at）。
//
// 返回 retried=true 表示已排队等待重试。
// 同时维护 job_attempts：把当前尝试标记 failed 并写入错误原因，
// 若将重试则插入下一条 queued 尝试记录 —— 这样「第几次失败、错在哪」可查。
func (s Store) FailOrRetry(ctx context.Context, id, msg string, backoff float64) (bool, error) {
	return failOrRetryOn(ctx, s.Pool, id, msg, backoff)
}
func (s Store) FailOrRetryTx(ctx context.Context, tx pgx.Tx, id, msg string, backoff float64) (bool, error) {
	return failOrRetryOn(ctx, tx, id, msg, backoff)
}
func failOrRetryOn(ctx context.Context, q terminalDB, id, errMsg string, backoffSeconds float64) (bool, error) {
	var status string
	var attempt int
	err := q.QueryRow(ctx, `
		WITH upd AS (
			UPDATE jobs SET
				attempt = CASE WHEN attempt < max_attempts THEN attempt + 1 ELSE attempt END,
				status  = CASE WHEN attempt < max_attempts THEN 'queued' ELSE 'failed' END,
				error   = $2,
				progress = 0,
				finished_at = CASE WHEN attempt < max_attempts THEN NULL ELSE now() END,
				dead_lettered_at = CASE WHEN attempt < max_attempts THEN NULL ELSE now() END,
				next_attempt_at = CASE WHEN attempt < max_attempts
					THEN now() + make_interval(secs => $3::double precision)
					ELSE next_attempt_at END,
				updated_at = now()
			WHERE id = $1 AND status = 'running'
			RETURNING workspace_id, attempt, status
		), att AS (
			UPDATE job_attempts a SET status = 'failed', error = $2, finished_at = now()
			FROM upd u
			WHERE a.workspace_id = u.workspace_id AND a.job_id = $1 AND a.status IN ('queued','running')
			RETURNING 1
		), next_att AS (
			INSERT INTO job_attempts (workspace_id, job_id, attempt, status)
			SELECT workspace_id, $1, attempt, 'queued' FROM upd WHERE status = 'queued'
			ON CONFLICT (workspace_id, job_id, attempt) DO NOTHING
			RETURNING 1
		)
		SELECT status, attempt FROM upd
	`, id, errMsg, backoffSeconds).Scan(&status, &attempt)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, ErrNotRunning
	}
	if err != nil {
		return false, err
	}
	return status == "queued", nil
}
