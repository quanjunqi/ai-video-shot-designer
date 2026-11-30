package store

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

var ErrGatewayAccessNotFound = errors.New("model gateway access not configured")

// GatewayAccessStatus is the non-secret projection of the workspace's model
// center key: whether one is configured, its last-4 hint, rotation version and
// update time. The plaintext key never leaves the process.
type GatewayAccessStatus struct {
	Configured bool   `json:"configured"`
	KeyHint    string `json:"keyHint"`
	KeyVersion int    `json:"keyVersion"`
	UpdatedAt  string `json:"updatedAt,omitempty"`
}

// KeyHint returns a display-only hint: 末 4 位，短于 8 位时整体打码。
// 为什么不是前缀：模型中心 Key 前缀往往固定，露前缀等于告诉别人"这是哪把"，
// 末 4 位只够人眼区分轮换前后，泄露面最小。
func KeyHint(key string) string {
	key = strings.TrimSpace(key)
	if len(key) < 8 {
		return "****"
	}
	return "****" + key[len(key)-4:]
}

// PutGatewayAccess stores or rotates the workspace key. Rotation increments
// key_version so callers can tell "same key" from "a new key was installed".
func (s Store) PutGatewayAccess(ctx context.Context, workspaceID, apiKey, actor string) (GatewayAccessStatus, error) {
	apiKey = strings.TrimSpace(apiKey)
	if apiKey == "" {
		return GatewayAccessStatus{}, errors.New("api key is required")
	}
	ciphertext, err := encryptSecret(apiKey)
	if err != nil {
		return GatewayAccessStatus{}, err
	}
	var version int
	var updated time.Time
	err = s.Pool.QueryRow(ctx, `
        INSERT INTO model_gateway_access (workspace_id, key_ciphertext, key_hint, key_version, updated_by)
        VALUES ($1,$2,$3,1,$4)
        ON CONFLICT (workspace_id) DO UPDATE
        SET key_ciphertext = EXCLUDED.key_ciphertext,
            key_hint = EXCLUDED.key_hint,
            key_version = model_gateway_access.key_version + 1,
            updated_by = EXCLUDED.updated_by,
            updated_at = now()
        RETURNING key_version, updated_at`,
		workspaceID, ciphertext, KeyHint(apiKey), actor).Scan(&version, &updated)
	if err != nil {
		return GatewayAccessStatus{}, err
	}
	return GatewayAccessStatus{Configured: true, KeyHint: KeyHint(apiKey), KeyVersion: version, UpdatedAt: updated.UTC().Format(time.RFC3339)}, nil
}

// GatewayAccessStatusOf returns the non-secret status; missing row is a normal
// "not configured" state, not an error.
func (s Store) GatewayAccessStatusOf(ctx context.Context, workspaceID string) (GatewayAccessStatus, error) {
	var hint string
	var version int
	var updated time.Time
	err := s.Pool.QueryRow(ctx, `SELECT key_hint, key_version, updated_at FROM model_gateway_access WHERE workspace_id=$1`, workspaceID).
		Scan(&hint, &version, &updated)
	if errors.Is(err, pgx.ErrNoRows) {
		return GatewayAccessStatus{Configured: false}, nil
	}
	if err != nil {
		return GatewayAccessStatus{}, err
	}
	return GatewayAccessStatus{Configured: true, KeyHint: hint, KeyVersion: version, UpdatedAt: updated.UTC().Format(time.RFC3339)}, nil
}

// RevealGatewayKey decrypts the workspace key for the execution service only.
// Callers must never return this value to the browser.
func (s Store) RevealGatewayKey(ctx context.Context, workspaceID string) (string, error) {
	var ciphertext []byte
	err := s.Pool.QueryRow(ctx, `SELECT key_ciphertext FROM model_gateway_access WHERE workspace_id=$1`, workspaceID).Scan(&ciphertext)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrGatewayAccessNotFound
	}
	if err != nil {
		return "", err
	}
	if len(ciphertext) == 0 {
		return "", ErrGatewayAccessNotFound
	}
	return decryptSecret(ciphertext)
}

// DeleteGatewayAccess removes the workspace key (应用将无法再调用模型中心）。
func (s Store) DeleteGatewayAccess(ctx context.Context, workspaceID string) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM model_gateway_access WHERE workspace_id=$1`, workspaceID)
	return err
}
