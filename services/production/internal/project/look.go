package project

import (
	"strings"
	"unicode/utf8"
)

// Look is a project-owned snapshot; the shared template is only its provenance.
type Look struct {
	Revision         int    `json:"revision"`
	TemplateID       string `json:"template_id"`
	TemplateVersion  string `json:"template_version"`
	Name             string `json:"name"`
	Prompt           string `json:"prompt"`
	Requirements     string `json:"requirements"`
	ReferenceAssetID string `json:"reference_asset_id,omitempty"`
}

func (look Look) Validate() error {
	if look.Revision < 1 || strings.TrimSpace(look.Name) == "" || strings.TrimSpace(look.Prompt) == "" {
		return ErrInvalid
	}
	for _, field := range []struct {
		value string
		max   int
	}{{look.TemplateID, 128}, {look.TemplateVersion, 128}, {look.Name, 128}, {look.Prompt, 8000}, {look.Requirements, 4000}, {look.ReferenceAssetID, 128}} {
		if !utf8.ValidString(field.value) || strings.ContainsRune(field.value, 0) || utf8.RuneCountInString(field.value) > field.max {
			return ErrInvalid
		}
	}
	if look.ReferenceAssetID != "" && !strings.HasPrefix(look.ReferenceAssetID, "ast_") {
		return ErrInvalid
	}
	return nil
}
