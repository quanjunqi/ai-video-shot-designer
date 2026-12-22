package taskrun

import (
	"net/http/httptest"
	"testing"
	"time"
)

func TestLoad(t *testing.T) {
	for _, tc := range []struct {
		raw   string
		want  time.Duration
		valid bool
	}{
		{"", Default, true}, {"12m", 12 * time.Minute, true}, {"5m", 0, false}, {"0", 0, false}, {"2h", 0, false}, {"bad", 0, false},
	} {
		d, err := Load(func(string) string { return tc.raw })
		if (err == nil) != tc.valid || d != tc.want {
			t.Fatalf("%q: %v %v", tc.raw, d, err)
		}
	}
}

func TestOnlyExactRunPostGetsLongBudget(t *testing.T) {
	for _, tc := range []struct {
		method, path string
		long         bool
	}{
		{"POST", "/api/v1/tasks/run", true}, {"POST", "/internal/v1/tasks/run", true},
		{"GET", "/api/v1/tasks/run", false}, {"POST", "/api/v1/tasks/run/", false},
		{"POST", "/api/v1/tasks/x/retry", false}, {"GET", "/ready", false},
	} {
		r := httptest.NewRequest(tc.method, tc.path, nil)
		inner, outer := Deadline(r, 0, false), Deadline(r, 0, true)
		if tc.long {
			if inner <= 10*time.Minute || outer <= inner {
				t.Fatalf("invalid nesting: %v %v", inner, outer)
			}
		} else if inner != Ordinary || outer != Ordinary {
			t.Fatalf("ordinary route changed: %s", tc.path)
		}
	}
}
