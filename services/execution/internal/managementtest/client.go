package managementtest

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"strings"
	"time"
)

type Client struct {
	base, origin, csrf, operator string
	http                         *http.Client
}

func Login(ctx context.Context, base, origin, login, password string) (*Client, error) {
	u, err := url.Parse(base)
	if err != nil || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" ||
		u.Path != "" || (u.Scheme != "https" && !(u.Scheme == "http" && (u.Hostname() == "127.0.0.1" || u.Hostname() == "localhost"))) {
		return nil, errors.New("invalid trusted management base")
	}
	if origin == "" || login == "" || password == "" {
		return nil, errors.New("management credentials and origin required")
	}
	jar, err := cookiejar.New(nil)
	if err != nil {
		return nil, err
	}
	c := &Client{base: base, origin: origin, http: &http.Client{
		Jar: jar, Timeout: 45 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
	var session struct {
		Operator string `json:"operator_id"`
		CSRF     string `json:"csrf_token"`
	}
	if err := c.json(ctx, "POST", "/admin/v1/session", map[string]string{"login_name": login, "password": password}, &session); err != nil {
		return nil, err
	}
	if session.Operator == "" || session.CSRF == "" {
		return nil, errors.New("management session missing identity")
	}
	c.operator, c.csrf = session.Operator, session.CSRF
	return c, nil
}

func (c *Client) Identity() string { return c.base + "|" + c.operator }

func (c *Client) request(ctx context.Context, method, path string, body any) (*http.Response, error) {
	var data []byte
	var err error
	if body != nil {
		data, err = json.Marshal(body)
		if err != nil {
			return nil, err
		}
	}
	req, err := http.NewRequestWithContext(ctx, method, c.base+path, bytes.NewReader(data))
	if err != nil {
		return nil, errors.New("management request configuration failed")
	}
	req.Header.Set("Origin", c.origin)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-CSRF-Token", c.csrf)
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, errors.New("management transport unresolved")
	}
	return resp, nil
}

func (c *Client) json(ctx context.Context, method, path string, body, out any) error {
	resp, err := c.request(ctx, method, path, body)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("management HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, (1<<20)+1))
	if err != nil || len(data) > 1<<20 {
		return errors.New("management response incomplete or oversized")
	}
	if err := json.Unmarshal(data, out); err != nil {
		return errors.New("management response invalid")
	}
	return nil
}

func (c *Client) ValidateConfig(ctx context.Context, i Intent) error {
	var out struct {
		ID     string `json:"config_id"`
		Config struct {
			Format string `json:"output_format"`
		} `json:"config"`
	}
	err := c.json(ctx, "GET", "/admin/v1/image-models/"+i.ModelCode, nil, &out)
	if err != nil {
		return err
	}
	if out.ID != i.ConfigID || out.Config.Format != "psd_zip" {
		return errors.New("layered configuration changed")
	}
	return nil
}

func (c *Client) Submit(ctx context.Context, i Intent, ref string) (Result, error) {
	u, err := url.Parse(ref)
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil {
		return Result{}, errors.New("public HTTPS reference required")
	}
	body := map[string]any{
		"operation_id": i.OperationID, "config_id": i.ConfigID,
		"operation": "generate", "confirmed": true,
		"input": map[string]any{"prompt": "Decompose the fixed source image into editable layers.",
			"count": 1, "reference_image_urls": []string{ref}},
	}
	var out Result
	err = c.json(ctx, "POST", "/admin/v1/image-models/"+i.ModelCode+"/tests", body, &out)
	return out, err
}

func (c *Client) Find(ctx context.Context, i Intent) (Result, error) {
	var out struct {
		Task *Result `json:"task"`
	}
	err := c.json(ctx, "GET", "/admin/v1/image-models/"+i.ModelCode+"/latest-test?operation_id="+i.OperationID, nil, &out)
	if err != nil {
		return Result{}, err
	}
	if out.Task == nil {
		return Result{State: "unknown", Reason: "no_receipt_do_not_resubmit"}, nil
	}
	return *out.Task, nil
}

func (c *Client) Download(ctx context.Context, file File) ([]byte, error) {
	if file.ID == "" || strings.ContainsAny(file.ID, "/\\?#%") || !digest.MatchString(file.SHA256) ||
		file.Bytes <= 0 || file.Bytes > 64<<20 {
		return nil, errors.New("invalid package metadata")
	}
	resp, err := c.request(ctx, "GET", "/admin/v1/image-files/"+file.ID, nil)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("package HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, file.Bytes+1))
	if err != nil || int64(len(data)) != file.Bytes || SHA(data) != file.SHA256 {
		return nil, errors.New("package length or digest mismatch")
	}
	return data, nil
}
