package client

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type Client struct {
	Server string
	Token  string
	HTTP   *http.Client
	Agent  string
}

func New(server, token, agent string) *Client {
	return &Client{Server: strings.TrimRight(server, "/"), Token: token, HTTP: &http.Client{Timeout: 60 * time.Second}, Agent: agent}
}

type APIError struct {
	Status         int
	Message        string
	CurrentVersion *int
}

func (e *APIError) Error() string { return e.Message }

func IsStatus(err error, status int) bool {
	var apiErr *APIError
	return errors.As(err, &apiErr) && apiErr.Status == status
}

func (c *Client) Do(method, path string, query url.Values, body, out any) error {
	u := c.Server + "/api/v1" + path
	if len(query) > 0 {
		u += "?" + query.Encode()
	}
	var reader io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		reader = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, u, reader)
	if err != nil {
		return err
	}
	req.Header.Set("content-type", "application/json")
	req.Header.Set("user-agent", c.Agent)
	if c.Token != "" {
		req.Header.Set("authorization", "Bearer "+c.Token)
	}
	res, err := c.HTTP.Do(req)
	if err != nil {
		return fmt.Errorf("cannot reach %s: %w", c.Server, err)
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 64<<20))
	if err != nil {
		return err
	}
	if res.StatusCode >= 400 {
		var e struct {
			Error          string `json:"error"`
			CurrentVersion *int   `json:"current_version"`
		}
		if json.Unmarshal(data, &e) != nil || e.Error == "" {
			e.Error = fmt.Sprintf("server returned %s", res.Status)
		}
		return &APIError{Status: res.StatusCode, Message: e.Error, CurrentVersion: e.CurrentVersion}
	}
	if out != nil {
		if err := json.Unmarshal(data, out); err != nil {
			return fmt.Errorf("unexpected response from server: %w", err)
		}
	}
	return nil
}

func EnvQuery(project, env string, extra ...string) url.Values {
	q := url.Values{"project": {project}, "env": {env}}
	for i := 0; i+1 < len(extra); i += 2 {
		q.Set(extra[i], extra[i+1])
	}
	return q
}

type RemoteFile struct {
	Name    string `json:"name"`
	Kind    string `json:"kind"`
	Version int    `json:"version"`
	Content []byte `json:"-"`
	Raw     string `json:"content"`
}

type Remote struct {
	Role  string
	Files map[string]RemoteFile
}

func (c *Client) Pull(project, env string) (Remote, error) {
	var res struct {
		Role  string       `json:"role"`
		Files []RemoteFile `json:"files"`
	}
	if err := c.Do("GET", "/pull", EnvQuery(project, env), nil, &res); err != nil {
		return Remote{}, err
	}
	out := make(map[string]RemoteFile, len(res.Files))
	for _, f := range res.Files {
		b, err := base64.StdEncoding.DecodeString(f.Raw)
		if err != nil {
			return Remote{}, fmt.Errorf("bad content for %s: %w", f.Name, err)
		}
		f.Content = b
		f.Raw = ""
		out[f.Name] = f
	}
	return Remote{Role: res.Role, Files: out}, nil
}

func (c *Client) GetFile(project, env, name string, version int) (RemoteFile, error) {
	q := EnvQuery(project, env, "name", name)
	if version > 0 {
		q.Set("version", fmt.Sprint(version))
	}
	var f RemoteFile
	if err := c.Do("GET", "/file", q, nil, &f); err != nil {
		return f, err
	}
	b, err := base64.StdEncoding.DecodeString(f.Raw)
	f.Content = b
	return f, err
}

type PutResult struct {
	Version   int  `json:"version"`
	Unchanged bool `json:"unchanged"`
}

func (c *Client) PutFile(project, env, name string, content []byte, base *int, message, kind string) (PutResult, error) {
	var res PutResult
	body := map[string]any{"content": base64.StdEncoding.EncodeToString(content), "base_version": base, "message": message}
	if kind != "" {
		body["kind"] = kind
	}
	err := c.Do("PUT", "/file", EnvQuery(project, env, "name", name), body, &res)
	return res, err
}
