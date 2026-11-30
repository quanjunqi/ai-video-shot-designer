package store

import "testing"

func TestKeyHintNeverLeaksMoreThanFourChars(t *testing.T) {
	cases := map[string]string{
		"":                         "****",
		"short":                    "****",
		"abcdefg":                  "****",
		"abcdefgh":                 "****efgh",
		"gw_live_0123456789ABCDEF": "****CDEF",
	}
	for in, want := range cases {
		if got := KeyHint(in); got != want {
			t.Errorf("KeyHint(%q) = %q, want %q", in, got, want)
		}
	}
}
