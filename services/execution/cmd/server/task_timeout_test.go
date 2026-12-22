package main

import (
	"context"
	"strings"
	"testing"
)

func TestInvalidTaskTimeoutFailsBeforeDatabaseConnection(t *testing.T) {
	_, err := New(context.Background(), Config{}, func(string) string { return "5m" })
	if err == nil || !strings.Contains(err.Error(), "TASK_RUN_TIMEOUT") {
		t.Fatalf("invalid timeout accepted: %v", err)
	}
}
