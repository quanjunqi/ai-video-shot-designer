package managementtest

import (
	"context"
	"errors"
	"testing"
)

type recoveryFake struct {
	gatewayFake
	recoveries int
	recoverErr error
}

func (g *recoveryFake) Recover(context.Context, string, string) error {
	g.recoveries++
	return g.recoverErr
}

func TestRecoveryAuditAndOriginalBinding(t *testing.T) {
	i := testIntent()
	op := "33333333-3333-4333-8333-333333333333"
	g := &recoveryFake{gatewayFake: gatewayFake{result: Result{
		TaskID: "44444444-4444-4444-8444-444444444444", ConfigID: i.ConfigID,
		State: "failed", ErrorCode: "INVALID_LAYERED_PACKAGE",
	}}}
	if _, err := RecoverOriginal(context.Background(), &journalFake{fail: true}, g, i, op); err == nil ||
		g.queries != 0 || g.recoveries != 0 {
		t.Fatal("gateway reached without audit")
	}
	j := &journalFake{}
	g.recoverErr = errors.New("lost receipt")
	if r, err := RecoverOriginal(context.Background(), j, g, i, op); err == nil || r.State != "unknown" {
		t.Fatal("lost receipt accepted")
	}
	g.recoverErr = nil
	if _, err := RecoverOriginal(context.Background(), j, g, i, op); err != nil ||
		g.recoveries != 1 || g.submits != 0 {
		t.Fatal("recovery repeated or generation reached")
	}
	i.SourceSHA = SHA([]byte("changed"))
	if _, err := RecoverOriginal(context.Background(), j, g, i, op); err == nil || g.recoveries != 1 {
		t.Fatal("changed recovery intent accepted")
	}
}

func TestRecoveryRejectsChangedTaskConfigAndUnsafeOutput(t *testing.T) {
	i := testIntent()
	for _, result := range []Result{
		{TaskID: "44444444-4444-4444-8444-444444444444", ConfigID: "wrong", State: "failed", ErrorCode: "INVALID_LAYERED_PACKAGE"},
		{TaskID: "../another", ConfigID: i.ConfigID, State: "failed", ErrorCode: "INVALID_LAYERED_PACKAGE"},
		{TaskID: "44444444-4444-4444-8444-444444444444", ConfigID: i.ConfigID, State: "succeeded"},
	} {
		g := &recoveryFake{gatewayFake: gatewayFake{result: result}}
		r, _ := RecoverOriginal(context.Background(), &journalFake{}, g, i, "33333333-3333-4333-8333-333333333333")
		if r.State != "unknown" || g.recoveries != 0 {
			t.Fatal("invalid task or delivery accepted")
		}
	}
}
