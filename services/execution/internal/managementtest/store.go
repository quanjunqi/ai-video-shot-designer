package managementtest

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5/pgconn"
	"shotdesigner/services/execution/internal/audit"
)

type Store struct{ Audit audit.Store }

func (s Store) Reserve(ctx context.Context, i Intent, identity string, payload json.RawMessage) (bool, error) {
	feature := "management-layered-test"
	var contract struct {
		Contract string `json:"contract"`
	}
	if err := json.Unmarshal(payload, &contract); err != nil {
		return false, err
	}
	if contract.Contract == "multi-reference-raster-v1" {
		feature = "management-image-test"
	}
	err := s.Audit.Insert(ctx, audit.Log{
		RequestID: i.OperationID, WorkspaceID: i.WorkspaceID, ProjectID: i.ProjectID,
		AssetID: i.AssetID, UserID: identity, Feature: feature,
		Product: "comic", ModelID: i.ModelCode, Mode: "management-test",
		RequestPayload: payload, Status: "unknown",
	})
	if err == nil {
		return true, nil
	}
	var pgerr *pgconn.PgError
	if !errors.As(err, &pgerr) || pgerr.Code != "23505" {
		return false, err
	}
	var old json.RawMessage
	if err := s.Audit.Pool.QueryRow(ctx,
		`SELECT request_payload FROM gateway_audit_logs WHERE request_id=$1`, i.OperationID).Scan(&old); err != nil {
		return false, fmt.Errorf("read immutable intent: %w", err)
	}
	// jsonb may reorder keys; compare canonical JSON instead of byte order.
	var value any
	if err := json.Unmarshal(old, &value); err != nil {
		return false, err
	}
	a, err := json.Marshal(value)
	if err != nil {
		return false, err
	}
	if err := json.Unmarshal(payload, &value); err != nil {
		return false, err
	}
	b, err := json.Marshal(value)
	if err != nil {
		return false, err
	}
	if !bytes.Equal(a, b) {
		return false, errors.New("operation already bound to another immutable intent")
	}
	return false, nil
}

func (s Store) Finish(ctx context.Context, id string, result Result) error {
	data, err := json.Marshal(result)
	if err != nil {
		return err
	}
	status := result.State
	if status == "succeeded" {
		status = "success"
	}
	// Concurrent recovery must not replace a terminal success with an older
	// queued/unknown observation. Charges remain uncalibrated (no supplier bill).
	tag, err := s.Audit.Pool.Exec(ctx, `
		UPDATE gateway_audit_logs SET status=$2, response_payload=$3,
		    error_message=$4, provider_task_id=COALESCE(NULLIF($5,''),provider_task_id),
		    latency_ms=LEAST(2147483647, GREATEST(0, EXTRACT(EPOCH FROM (now()-created_at))*1000))::integer
		WHERE request_id=$1 AND (status<>'success' OR $2='success')`,
		id, status, audit.RedactJSON(data), result.Reason, result.TaskID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		var found bool
		if err := s.Audit.Pool.QueryRow(ctx,
			`SELECT EXISTS(SELECT 1 FROM gateway_audit_logs WHERE request_id=$1 AND status='success')`, id).Scan(&found); err != nil {
			return err
		}
		if !found {
			return errors.New("audit result row missing")
		}
	}
	return nil
}
