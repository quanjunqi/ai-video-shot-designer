// Package scriptedit owns atomic draft saving and immutable source replacement.
package scriptedit

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

var (
	ErrInvalid  = errors.New("invalid script edit")
	ErrConflict = errors.New("script changed; reload before editing")
	ErrNotFound = errors.New("script edit target not found")
)

type Input struct {
	Action                string `json:"action"`
	Content               string `json:"content"`
	ExpectedSourceVersion int    `json:"expected_source_version"`
	ExpectedDraftHash     string `json:"expected_draft_hash"`
}

type Span struct {
	ID    string `json:"id"`
	Start int    `json:"start"`
	End   int    `json:"end"`
}

type Result struct {
	SourceVersion int     `json:"source_version"`
	SourceText    string  `json:"source_text"`
	SourceHash    string  `json:"source_hash"`
	EpisodeID     string  `json:"episode_id"`
	ScriptDraft   *string `json:"script_draft"`
	Spans         []Span  `json:"spans"`
}

func Hash(text string) string {
	sum := sha256.Sum256([]byte(text))
	return hex.EncodeToString(sum[:])
}

func (in Input) Validate(key string) error {
	if key == "" || len(key) > 128 || in.ExpectedSourceVersion < 1 || len(in.ExpectedDraftHash) != 64 {
		return ErrInvalid
	}
	for _, ch := range key {
		if ch < 33 || ch > 126 {
			return ErrInvalid
		}
	}
	if _, err := hex.DecodeString(in.ExpectedDraftHash); err != nil {
		return ErrInvalid
	}
	if in.Action != "draft" && in.Action != "apply" && in.Action != "clear_draft" {
		return ErrInvalid
	}
	if !utf8.ValidString(in.Content) || strings.ContainsRune(in.Content, 0) || len(in.Content) > 2*1024*1024 {
		return ErrInvalid
	}
	if in.Action != "clear_draft" && strings.TrimSpace(in.Content) == "" {
		return ErrInvalid
	}
	return nil
}

// Replace uses JavaScript UTF-16 code-unit offsets, including surrogate pairs.
// A boundary inside a surrogate pair is invalid, never silently rounded.
func Replace(source string, start, end int, replacement string) (string, int, error) {
	units := utf16.Encode([]rune(source))
	if start < 0 || end <= start || end > len(units) {
		return "", 0, ErrInvalid
	}
	boundary := func(n int) bool {
		return n == 0 || n == len(units) || !(units[n-1] >= 0xd800 && units[n-1] <= 0xdbff && units[n] >= 0xdc00 && units[n] <= 0xdfff)
	}
	if !boundary(start) || !boundary(end) {
		return "", 0, ErrInvalid
	}
	inserted := utf16.Encode([]rune(replacement))
	next := append(append(append([]uint16{}, units[:start]...), inserted...), units[end:]...)
	return string(utf16.Decode(next)), len(inserted) - (end - start), nil
}
