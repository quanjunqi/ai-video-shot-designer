package main

import (
	"context"
	"flag"
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"shotdesigner/services/execution/internal/audit"
	"shotdesigner/services/execution/internal/job"
	"shotdesigner/services/execution/internal/worker"
	"time"
)

func main() {
	ws := flag.String("workspace", "", "workspace ID")
	id := flag.String("job", "", "existing terminal Job ID")
	flag.Parse()
	if *ws == "" || *id == "" {
		fmt.Fprintln(os.Stderr, "workspace and job are required")
		os.Exit(2)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	pool, e := pgxpool.New(ctx, os.Getenv("EXECUTION_DATABASE_URL"))
	if e != nil {
		fmt.Fprintln(os.Stderr, "database configuration failed")
		os.Exit(1)
	}
	defer pool.Close()
	if e = worker.ReconcileModelCenterAudit(ctx, job.Store{Pool: pool}, &audit.Store{Pool: pool}, *ws, *id); e != nil {
		fmt.Fprintln(os.Stderr, "audit reconciliation failed; Job unchanged")
		os.Exit(1)
	}
	fmt.Println("terminal audit reconciled; no model request")
}
