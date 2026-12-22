package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"shotdesigner/services/execution/internal/audit"
	"shotdesigner/services/execution/internal/managementtest"
	"shotdesigner/services/execution/internal/objstore"
)

func main() {
	intent := flag.String("intent", "", "immutable diagnostic intent JSON")
	output := flag.String("output", "", "exclusive original ZIP destination")
	recovery := flag.String("recovery-operation", "", "separate audit UUID for original delivery recovery")
	flag.Parse()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	pool, err := pgxpool.New(ctx, os.Getenv("EXECUTION_DATABASE_URL"))
	if err != nil {
		fmt.Fprintln(os.Stderr, "execution database unavailable")
		os.Exit(1)
	}
	defer pool.Close()
	gateway, err := managementtest.Login(ctx, os.Getenv("MANAGEMENT_BASE_URL"), os.Getenv("MANAGEMENT_ORIGIN"),
		os.Getenv("MANAGEMENT_LOGIN"), os.Getenv("MANAGEMENT_PASSWORD"))
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	store, err := objstore.NewOSS(objstore.OSSOptions{
		Endpoint: os.Getenv("OSS_ENDPOINT"), Bucket: os.Getenv("OSS_BUCKET"),
		AccessKeyID: os.Getenv("OSS_ACCESS_KEY_ID"), AccessKeySecret: os.Getenv("OSS_ACCESS_KEY_SECRET"),
		Prefix: "layered-diagnostic-refs",
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, "object store unavailable")
		os.Exit(1)
	}
	result, err := managementtest.ExecuteRecovery(ctx, managementtest.Store{Audit: audit.Store{Pool: pool}}, gateway,
		managementtest.AssetSource{BaseURL: os.Getenv("MANAGEMENT_ASSET_BASE_URL"), Uploader: store.Signed()},
		*intent, *output, *recovery)
	if encodeErr := json.NewEncoder(os.Stdout).Encode(result); encodeErr != nil {
		fmt.Fprintln(os.Stderr, "write result failed")
		os.Exit(1)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
