package audit

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/jackc/pgx/v5"
)

// SyncModelCenterTerminalTx derives the audit outcome from the locked Job row.
// No model request is performed, and unavailable provider usage/cost is preserved.
func (s Store) SyncModelCenterTerminalTx(ctx context.Context, tx pgx.Tx, workspace, jobID string) error {
	var status, kind, msg, task string
	var result json.RawMessage
	var elapsed int
	err := tx.QueryRow(ctx, `SELECT status,kind,coalesce(error,''),result_payload,coalesce(gateway_task_id,''),
 LEAST(2147483647,GREATEST(0,EXTRACT(EPOCH FROM (finished_at-coalesce(started_at,created_at)))*1000))::integer
 FROM jobs WHERE workspace_id=$1 AND id=$2 AND status IN ('succeeded','failed') AND finished_at IS NOT NULL FOR UPDATE`, workspace, jobID).Scan(&status, &kind, &msg, &result, &task, &elapsed)
	if err != nil {
		return err
	}
	if kind != "image" && kind != "video" {
		return errors.New("modelcenter audit requires image or video Job")
	}
	if status == "succeeded" {
		status = "success"
	}
	tag, err := tx.Exec(ctx, `UPDATE gateway_audit_logs SET status=$3,response_payload=coalesce($4,response_payload),error_message=$5,
 latency_ms=$6,provider_task_id=coalesce(nullif($7,''),provider_task_id)
 WHERE workspace_id=$1 AND job_id=$2`, workspace, jobID, status, RedactJSON(result), redactText(msg), elapsed, task)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("modelcenter Job has no submit-time audit row")
	}
	return nil
}
