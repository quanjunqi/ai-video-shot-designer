package worker

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"path/filepath"
	"shotdesigner/services/execution/internal/audit"
	"shotdesigner/services/execution/internal/job"
	"sort"
	"strings"
	"testing"
)

func mcAuditTestStore(t *testing.T) job.Store {
	t.Helper()
	url := os.Getenv("EXECUTION_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("set EXECUTION_TEST_DATABASE_URL to a dedicated PostgreSQL test database")
	}
	ctx := context.Background()
	admin, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(admin.Close)
	if err := admin.Ping(ctx); err != nil {
		t.Fatal(err)
	}
	var suffix [8]byte
	if _, err := rand.Read(suffix[:]); err != nil {
		t.Fatal(err)
	}
	schema := "execution_test_" + hex.EncodeToString(suffix[:])
	quotedSchema := pgx.Identifier{schema}.Sanitize()
	if _, err := admin.Exec(ctx, "CREATE SCHEMA "+quotedSchema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := admin.Exec(context.Background(), "DROP SCHEMA "+quotedSchema+" CASCADE"); err != nil {
			t.Errorf("remove test schema: %v", err)
		}
	})
	config, err := pgxpool.ParseConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	config.ConnConfig.RuntimeParams["search_path"] = schema
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	migrations, err := filepath.Glob(filepath.Join("..", "..", "migrations", "*.sql"))
	if err != nil {
		t.Fatal(err)
	}
	sort.Strings(migrations)
	for _, path := range migrations {
		migration, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, string(migration), pgx.QueryExecModeSimpleProtocol); err != nil {
			t.Fatalf("apply migration %s: %v", path, err)
		}
	}
	return job.Store{Pool: pool}
}

func TestModelCenterTerminalAuditTransaction(t *testing.T) {
	s := mcAuditTestStore(t)
	ctx := context.Background()
	as := &audit.Store{Pool: s.Pool}
	create := func(t *testing.T, id string, withAudit bool) job.Job {
		j, _, e := s.Create(ctx, "ws-audit", "actor", job.Input{ID: id, Kind: "video", Label: "audit fixture", IdempotencyKey: id, IntentPayload: json.RawMessage(`{"runtime":{}}`)})
		if e != nil {
			t.Fatal(e)
		}
		if _, e = s.Pool.Exec(ctx, "UPDATE jobs SET status='running',started_at=now()-interval '2 seconds' WHERE id=$1", j.ID); e != nil {
			t.Fatal(e)
		}
		j.Status = "running"
		if withAudit {
			e = as.Insert(ctx, audit.Log{RequestID: id, WorkspaceID: j.WorkspaceID, ModelID: "h3-video-frames", Status: "queued", JobID: j.ID, CostCurrency: "CNY", RequestPayload: json.RawMessage(`{}`)})
			if e != nil {
				t.Fatal(e)
			}
		}
		return j
	}
	read := func(t *testing.T, j job.Job, want string) {
		var state string
		if e := s.Pool.QueryRow(ctx, "SELECT status FROM gateway_audit_logs WHERE job_id=$1", j.ID).Scan(&state); e != nil || state != want {
			t.Fatalf("audit=%s want=%s err=%v", state, want, e)
		}
	}
	t.Run("success redacts and preserves unknown usage", func(t *testing.T) {
		j := create(t, "audit-success", true)
		if e := s.RecordGatewayTask(ctx, j.ID, "gateway-original", nil); e != nil {
			t.Fatal(e)
		}
		if _, e := s.Pool.Exec(ctx, "UPDATE gateway_audit_logs SET token_input=13,cost_amount=7.5,cost_unit='per_call' WHERE job_id=$1", j.ID); e != nil {
			t.Fatal(e)
		}
		st := newMCAuditedStore(s, as)
		if e := st.Complete(ctx, j.ID, true, json.RawMessage(`{"result":{"secret":"sk-fixture123456789012345"}}`), ""); e != nil {
			t.Fatal(e)
		}
		read(t, j, "success")
		var tokens int
		var amountPreserved bool
		if e := s.Pool.QueryRow(ctx, "SELECT token_input,cost_amount=7.5 FROM gateway_audit_logs WHERE job_id=$1", j.ID).Scan(&tokens, &amountPreserved); e != nil || tokens != 13 || !amountPreserved {
			t.Fatal("existing usage/cost overwritten", e)
		}

		var response string
		var task string
		var ms int
		if e := s.Pool.QueryRow(ctx, "SELECT response_payload::text,provider_task_id,latency_ms FROM gateway_audit_logs WHERE job_id=$1", j.ID).Scan(&response, &task, &ms); e != nil {
			t.Fatal(e)
		}
		if strings.Contains(response, "sk-fixture") || !strings.Contains(response, "<REDACTED>") || task != "gateway-original" || ms < 1900 {
			t.Fatal("redaction/task/timing failed")
		}
		if e := ReconcileModelCenterAudit(ctx, s, as, "ws-audit", j.ID); e != nil {
			t.Fatal(e)
		}
		read(t, j, "success")
	})
	t.Run("missing audit rolls back job", func(t *testing.T) {
		j := create(t, "audit-missing", false)
		if e := newMCAuditedStore(s, as).Complete(ctx, j.ID, true, nil, ""); e == nil {
			t.Fatal("missing audit accepted")
		}
		got, e := s.Get(ctx, j.WorkspaceID, j.ID)
		if e != nil || got.Status != "running" {
			t.Fatal("job not rolled back")
		}
	})
	t.Run("audit SQL error rolls back both", func(t *testing.T) {
		j := create(t, "audit-sql-error", true)
		if _, e := s.Pool.Exec(ctx, `CREATE FUNCTION audit_inject_error() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected audit write failure'; END $$; CREATE TRIGGER audit_injected BEFORE UPDATE ON gateway_audit_logs FOR EACH ROW WHEN(NEW.job_id='audit-sql-error') EXECUTE FUNCTION audit_inject_error()`); e != nil {
			t.Fatal(e)
		}
		if e := newMCAuditedStore(s, as).Complete(ctx, j.ID, true, json.RawMessage(`{"ok":true}`), ""); e == nil {
			t.Fatal("audit write error ignored")
		}
		got, e := s.Get(ctx, j.WorkspaceID, j.ID)
		if e != nil || got.Status != "running" {
			t.Fatal("Job committed despite audit failure")
		}
		read(t, j, "queued")
	})
	t.Run("retry and exhaustion", func(t *testing.T) {
		j := create(t, "audit-retry", true)
		st := newMCAuditedStore(s, as)
		retry, e := st.FailOrRetry(ctx, j.ID, "before submit", 1)
		if e != nil || !retry {
			t.Fatal(e)
		}
		read(t, j, "queued")
		if _, e = s.Pool.Exec(ctx, "UPDATE jobs SET status='running',attempt=max_attempts WHERE id=$1", j.ID); e != nil {
			t.Fatal(e)
		}
		retry, e = st.FailOrRetry(ctx, j.ID, "exhausted", 1)
		if e != nil || retry {
			t.Fatal(e)
		}
		read(t, j, "failed")
	})
	t.Run("dispatch failure audited", func(t *testing.T) {
		j := create(t, "audit-dispatch", true)
		executeJob(ctx, s, nil, nil, nil, j, as, nil, nil, nil, Options{Upstream: UpstreamModelCenter})
		read(t, j, "failed")
	})
	t.Run("cancelled context failure still audited", func(t *testing.T) {
		j := create(t, "audit-cancelled-context", true)
		cancelCtx, cancel := context.WithCancel(ctx)
		cancel()
		mcFail(cancelCtx, newMCAuditedStore(s, as), j, "poll timed out; do not resend")
		read(t, j, "failed")
	})
	t.Run("running cannot be reconciled", func(t *testing.T) {
		j := create(t, "audit-running", true)
		if e := ReconcileModelCenterAudit(ctx, s, as, j.WorkspaceID, j.ID); e == nil {
			t.Fatal("running treated terminal")
		}
		read(t, j, "queued")
	})
}
