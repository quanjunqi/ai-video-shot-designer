// Package taskrun defines the nested deadlines for synchronous model execution.
package taskrun

import (
	"errors"
	"net/http"
	"strings"
	"time"
)

const Ordinary = 5 * time.Minute
const Default = 10*time.Minute + 30*time.Second
const ProxyGrace = 30 * time.Second

// Load keeps execution beyond the model center's ten-minute streaming deadline.
// Outer proxies must allow Execution + ProxyGrace (and their own delivery grace).
func Load(getenv func(string) string) (time.Duration, error) {
	if getenv == nil {
		return Default, nil
	}
	raw := strings.TrimSpace(getenv("TASK_RUN_TIMEOUT"))
	if raw == "" {
		return Default, nil
	}
	d, err := time.ParseDuration(raw)
	if err != nil || d < Default || d > time.Hour {
		return 0, errors.New("TASK_RUN_TIMEOUT must be between 10m30s and 1h")
	}
	return d, nil
}

func Effective(d time.Duration) time.Duration {
	if d <= 0 {
		return Default
	}
	return d
}

func IsRun(r *http.Request) bool {
	return r.Method == http.MethodPost && (r.URL.Path == "/api/v1/tasks/run" || r.URL.Path == "/internal/v1/tasks/run")
}

func Deadline(r *http.Request, execution time.Duration, proxy bool) time.Duration {
	if !IsRun(r) {
		return Ordinary
	}
	d := Effective(execution)
	if proxy {
		d += ProxyGrace
	}
	return d
}
