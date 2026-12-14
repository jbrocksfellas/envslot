package mcp

import (
	"bytes"
	"encoding/json"
	"fmt"
	"path"
	"regexp"
	"sort"
	"strings"
)

type Server struct {
	Type    string            `json:"type"`
	Command string            `json:"command,omitempty"`
	Args    []string          `json:"args,omitempty"`
	Env     map[string]string `json:"env,omitempty"`
	URL     string            `json:"url,omitempty"`
	Headers map[string]string `json:"headers,omitempty"`
}

type Servers map[string]Server

var nameRE = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

func Parse(data []byte) (Servers, error) {
	var doc struct {
		Servers Servers `json:"servers"`
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&doc); err != nil {
		return nil, fmt.Errorf("not a valid MCP servers file: %w", err)
	}
	if doc.Servers == nil {
		doc.Servers = Servers{}
	}
	return doc.Servers, doc.Servers.Validate()
}

func (s Servers) Validate() error {
	for _, name := range s.Names() {
		v := s[name]
		if !nameRE.MatchString(name) {
			return fmt.Errorf("server name %q may only use letters, digits, _ and -", name)
		}
		switch v.Type {
		case "stdio":
			if strings.TrimSpace(v.Command) == "" {
				return fmt.Errorf("server %q: command is required", name)
			}
			if v.URL != "" || len(v.Headers) > 0 {
				return fmt.Errorf("server %q: url and headers are only for http or sse servers", name)
			}
		case "http", "sse":
			if !strings.HasPrefix(v.URL, "http://") && !strings.HasPrefix(v.URL, "https://") {
				return fmt.Errorf("server %q: url must start with http:// or https://", name)
			}
			if v.Command != "" || len(v.Args) > 0 || len(v.Env) > 0 {
				return fmt.Errorf("server %q: command, args and env are only for stdio servers", name)
			}
		default:
			return fmt.Errorf("server %q: type must be stdio, http or sse", name)
		}
	}
	return nil
}

func (s Servers) Names() []string {
	out := make([]string, 0, len(s))
	for n := range s {
		out = append(out, n)
	}
	sort.Strings(out)
	return out
}

func (s Servers) Marshal() []byte {
	return append(encodeJSON(struct {
		Servers Servers `json:"servers"`
	}{s}), '\n')
}

func (s Servers) Equal(o Servers) bool {
	return bytes.Equal(s.Marshal(), o.Marshal())
}

func (s Servers) normalized() Servers {
	out := Servers{}
	for n, v := range s {
		if len(v.Args) == 0 {
			v.Args = nil
		}
		if len(v.Env) == 0 {
			v.Env = nil
		}
		if len(v.Headers) == 0 {
			v.Headers = nil
		}
		out[n] = v
	}
	return out
}

type Format struct {
	Name  string
	Label string
	// Path is where the tool reads a project's MCP servers, relative to the repo root.
	Path     string
	supports func(Server) bool
	render   func(Servers, []byte) ([]byte, error)
	extract  func([]byte) (Servers, []string, error)
}

var formats = []Format{claude, codex, antigravity, opencode}

func FormatNames() []string {
	out := make([]string, len(formats))
	for i, f := range formats {
		out[i] = f.Name
	}
	return out
}

func Lookup(name string) (Format, bool) {
	for _, f := range formats {
		if f.Name == name {
			return f, true
		}
	}
	return Format{}, false
}

// ForPath returns the format whose project config lives at p.
func ForPath(p string) (Format, bool) {
	for _, f := range formats {
		if f.Path == p {
			return f, true
		}
	}
	return Format{}, false
}

func Detect(p string) (Format, bool) {
	base := path.Base(strings.ReplaceAll(p, "\\", "/"))
	switch {
	case base == ".mcp.json":
		return claude, true
	case base == "mcp_config.json":
		return antigravity, true
	case base == "opencode.json":
		return opencode, true
	case strings.HasSuffix(base, ".toml"):
		return codex, true
	}
	return Format{}, false
}

// For returns the servers this format can express, and the names of the ones it can't.
func (f Format) For(s Servers) (Servers, []string) {
	out := Servers{}
	var dropped []string
	for _, n := range s.Names() {
		if f.supports == nil || f.supports(s[n]) {
			out[n] = s[n]
		} else {
			dropped = append(dropped, n)
		}
	}
	return out, dropped
}

// Render writes the servers into existing (which may be nil), keeping everything else in it.
func (f Format) Render(s Servers, existing []byte) ([]byte, error) {
	want, _ := f.For(s)
	return f.render(want.normalized(), existing)
}

// Extract reads the servers from a file in this format; warnings name settings envslot doesn't keep.
func (f Format) Extract(data []byte) (Servers, []string, error) {
	s, warn, err := f.extract(data)
	if err != nil {
		return nil, nil, err
	}
	s = s.normalized()
	return s, warn, s.Validate()
}

func ignored(name string, keys []string) []string {
	if len(keys) == 0 {
		return nil
	}
	sort.Strings(keys)
	return []string{fmt.Sprintf("server %q: ignored %s", name, strings.Join(keys, ", "))}
}
