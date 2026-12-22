package managementtest

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"testing"
)

type journalFake struct {
	mu      sync.Mutex
	payload string
	fail    bool
	result  Result
}

func (f *journalFake) Reserve(_ context.Context, _ Intent, _ string, p json.RawMessage) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.fail {
		return false, errors.New("database unavailable")
	}
	if f.payload != "" && f.payload != string(p) {
		return false, errors.New("intent mismatch")
	}
	fresh := f.payload == ""
	f.payload = string(p)
	return fresh, nil
}
func (f *journalFake) Finish(_ context.Context, _ string, r Result) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.result = r
	return nil
}

type gatewayFake struct {
	mu               sync.Mutex
	submits, queries int
	err              error
	result           Result
}

func (*gatewayFake) Identity() string                             { return "trusted-gateway|operator" }
func (*gatewayFake) ValidateConfig(context.Context, Intent) error { return nil }
func (g *gatewayFake) Submit(context.Context, Intent, string) (Result, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.submits++
	return g.result, g.err
}
func (g *gatewayFake) Find(context.Context, Intent) (Result, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.queries++
	return g.result, g.err
}

type sourceFake struct{}

func (sourceFake) Reference(context.Context, Intent) (string, error) {
	return "https://example.org/fixed-source", nil
}

func testIntent() Intent {
	return Intent{"11111111-1111-4111-8111-111111111111", "ws_test", "proj_test", "layered",
		"22222222-2222-4222-8222-222222222222", "ast_abc", SHA([]byte("source"))}
}

func TestAuditFailurePreventsSubmission(t *testing.T) {
	g := &gatewayFake{}
	if _, err := Run(context.Background(), &journalFake{fail: true}, g, sourceFake{}, testIntent()); err == nil {
		t.Fatal("audit failure accepted")
	}
	if g.submits != 0 || g.queries != 0 {
		t.Fatal("gateway reached after audit failure")
	}
}

func TestUnknownThenResumeNeverResubmits(t *testing.T) {
	j, g, i := &journalFake{}, &gatewayFake{err: errors.New("lost receipt")}, testIntent()
	if r, err := Run(context.Background(), j, g, sourceFake{}, i); err == nil || r.State != "unknown" {
		t.Fatal("lost receipt must remain unknown")
	}
	g.err = nil
	g.result = Result{TaskID: "original-task", ConfigID: i.ConfigID, State: "processing"}
	r, err := Run(context.Background(), j, g, sourceFake{}, i)
	if err != nil || r.TaskID != "original-task" || g.submits != 1 || g.queries != 1 {
		t.Fatalf("resume failed: %+v %v; submits=%d queries=%d", r, err, g.submits, g.queries)
	}
	i.SourceSHA = SHA([]byte("different source"))
	if _, err := Run(context.Background(), j, g, sourceFake{}, i); err == nil || g.queries != 1 {
		t.Fatal("changed intent queried or submitted")
	}
}

func TestConcurrentRunsSubmitOnce(t *testing.T) {
	i, j := testIntent(), &journalFake{}
	g := &gatewayFake{result: Result{TaskID: "original", ConfigID: i.ConfigID, State: "queued"}}
	var wg sync.WaitGroup
	for range 12 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := Run(context.Background(), j, g, sourceFake{}, i); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	if g.submits != 1 || g.queries != 11 {
		t.Fatalf("submits=%d queries=%d", g.submits, g.queries)
	}
}

func TestConfigMismatchAndMalformedDeliveryNeverSuccess(t *testing.T) {
	i := testIntent()
	for _, r := range []Result{
		{TaskID: "task", ConfigID: "different", State: "queued"},
		{TaskID: "task", ConfigID: i.ConfigID, State: "succeeded", OutputFormat: "psd_zip"},
		{TaskID: "task", ConfigID: i.ConfigID, State: "succeeded", OutputFormat: "image",
			Files: []File{{ID: "file", SHA256: SHA(nil), Bytes: 2, MIME: "application/zip"}}},
	} {
		got, err := Run(context.Background(), &journalFake{}, &gatewayFake{result: r}, sourceFake{}, i)
		if err != nil || got.State != "unknown" {
			t.Fatalf("invalid result accepted: %+v %v", got, err)
		}
	}
}
