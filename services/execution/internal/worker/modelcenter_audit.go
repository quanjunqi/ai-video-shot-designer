package worker

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/jackc/pgx/v5"
	"shotdesigner/services/execution/internal/audit"
	"shotdesigner/services/execution/internal/job"
	"time"
)

// Modelcenter completion uses the same transaction for Job state and audit.
type mcAuditedStore struct {
	job.Store
	audit *audit.Store
}

func newMCAuditedStore(s job.Store, as *audit.Store) mcStore {
	if as == nil {
		return s
	}
	return mcAuditedStore{Store: s, audit: as}
}
func (s mcAuditedStore) Complete(ctx context.Context, id string, ok bool, result json.RawMessage, msg string) error {
	tx, e := s.Pool.Begin(ctx)
	if e != nil {
		return e
	}
	defer rollbackMCAudit(ctx, tx)
	if e = s.Store.CompleteTx(ctx, tx, id, ok, result, msg); e != nil {
		return e
	}
	var ws string
	if e = tx.QueryRow(ctx, "SELECT workspace_id FROM jobs WHERE id=$1", id).Scan(&ws); e != nil {
		return e
	}
	if e = s.audit.SyncModelCenterTerminalTx(ctx, tx, ws, id); e != nil {
		return fmt.Errorf("synchronize modelcenter terminal audit: %w", e)
	}
	return tx.Commit(ctx)
}
func (s mcAuditedStore) FailOrRetry(ctx context.Context, id, msg string, backoff float64) (bool, error) {
	tx, e := s.Pool.Begin(ctx)
	if e != nil {
		return false, e
	}
	defer rollbackMCAudit(ctx, tx)
	retried, e := s.Store.FailOrRetryTx(ctx, tx, id, msg, backoff)
	if e != nil {
		return false, e
	}
	if !retried {
		var ws string
		if e = tx.QueryRow(ctx, "SELECT workspace_id FROM jobs WHERE id=$1", id).Scan(&ws); e != nil {
			return false, e
		}
		if e = s.audit.SyncModelCenterTerminalTx(ctx, tx, ws, id); e != nil {
			return false, e
		}
	}
	if e = tx.Commit(ctx); e != nil {
		return false, e
	}
	return retried, nil
}

// ReconcileModelCenterAudit repairs only an existing, confirmed terminal Job.
// It never changes Job state, reopens a task, or calls a model.
func ReconcileModelCenterAudit(ctx context.Context, s job.Store, as *audit.Store, workspace, id string) error {
	if as == nil {
		return fmt.Errorf("audit store is required")
	}
	tx, e := s.Pool.Begin(ctx)
	if e != nil {
		return e
	}
	defer rollbackMCAudit(ctx, tx)
	if e = as.SyncModelCenterTerminalTx(ctx, tx, workspace, id); e != nil {
		return e
	}
	return tx.Commit(ctx)
}

// Rollback is best-effort cleanup; commit/operation errors are returned by callers.
func rollbackMCAudit(ctx context.Context, tx pgx.Tx) {
	c, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	_ = tx.Rollback(c)
}
