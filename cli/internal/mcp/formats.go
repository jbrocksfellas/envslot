package mcp

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strings"

	"github.com/BurntSushi/toml"
)

var claude = Format{
	Name:  "claude",
	Label: "Claude Code",
	Path:  ".mcp.json",
	render: func(s Servers, existing []byte) ([]byte, error) {
		type entry struct {
			Type    string            `json:"type,omitempty"`
			Command string            `json:"command,omitempty"`
			Args    []string          `json:"args,omitempty"`
			Env     map[string]string `json:"env,omitempty"`
			URL     string            `json:"url,omitempty"`
			Headers map[string]string `json:"headers,omitempty"`
		}
		out := map[string]entry{}
		for n, v := range s {
			e := entry(v)
			if e.Type == "stdio" {
				e.Type = ""
			}
			out[n] = e
		}
		return mergeJSON(existing, "mcpServers", out, nil)
	},
	extract: func(data []byte) (Servers, []string, error) {
		return extractJSON(data, "mcpServers", func(name string, f map[string]json.RawMessage) (Server, []string, error) {
			var v Server
			typ := str(f, "type")
			switch typ {
			case "", "stdio":
				v.Type = "stdio"
				if typ == "" && str(f, "command") == "" && str(f, "url") != "" {
					v.Type = "http"
				}
			case "http", "streamable-http", "streamableHttp":
				v.Type = "http"
			case "sse":
				v.Type = "sse"
			default:
				return v, nil, fmt.Errorf("unsupported type %q", typ)
			}
			err := readFields(f, &v, map[string]string{"command": "command", "args": "args", "env": "env", "url": "url", "headers": "headers"}, "type")
			return v, nil, err
		})
	},
}

var antigravity = Format{
	Name:     "antigravity",
	Label:    "Antigravity",
	Path:     ".agents/mcp_config.json",
	supports: func(v Server) bool { return v.Type != "sse" },
	render: func(s Servers, existing []byte) ([]byte, error) {
		type entry struct {
			Command   string            `json:"command,omitempty"`
			Args      []string          `json:"args,omitempty"`
			Env       map[string]string `json:"env,omitempty"`
			ServerURL string            `json:"serverUrl,omitempty"`
			Headers   map[string]string `json:"headers,omitempty"`
		}
		out := map[string]entry{}
		for n, v := range s {
			out[n] = entry{Command: v.Command, Args: v.Args, Env: v.Env, ServerURL: v.URL, Headers: v.Headers}
		}
		return mergeJSON(existing, "mcpServers", out, nil)
	},
	extract: func(data []byte) (Servers, []string, error) {
		return extractJSON(data, "mcpServers", func(name string, f map[string]json.RawMessage) (Server, []string, error) {
			v := Server{Type: "stdio"}
			if str(f, "command") == "" && (str(f, "serverUrl") != "" || str(f, "url") != "") {
				v.Type = "http"
			}
			err := readFields(f, &v, map[string]string{"command": "command", "args": "args", "env": "env", "serverUrl": "url", "url": "url", "headers": "headers"})
			return v, nil, err
		})
	},
}

var opencode = Format{
	Name:     "opencode",
	Label:    "OpenCode",
	Path:     "opencode.json",
	supports: func(v Server) bool { return v.Type != "sse" },
	render: func(s Servers, existing []byte) ([]byte, error) {
		type entry struct {
			Type        string            `json:"type"`
			Command     []string          `json:"command,omitempty"`
			Environment map[string]string `json:"environment,omitempty"`
			URL         string            `json:"url,omitempty"`
			Headers     map[string]string `json:"headers,omitempty"`
		}
		out := map[string]entry{}
		for n, v := range s {
			if v.Type == "stdio" {
				out[n] = entry{Type: "local", Command: append([]string{v.Command}, v.Args...), Environment: v.Env}
			} else {
				out[n] = entry{Type: "remote", URL: v.URL, Headers: v.Headers}
			}
		}
		return mergeJSON(existing, "mcp", out, [][2]string{{"$schema", `"https://opencode.ai/config.json"`}})
	},
	extract: func(data []byte) (Servers, []string, error) {
		return extractJSON(data, "mcp", func(name string, f map[string]json.RawMessage) (Server, []string, error) {
			var v Server
			switch str(f, "type") {
			case "local":
				v.Type = "stdio"
				var cmd []string
				if raw, ok := f["command"]; ok {
					if err := json.Unmarshal(raw, &cmd); err != nil {
						return v, nil, errors.New("command must be a list of strings")
					}
				}
				if len(cmd) > 0 {
					v.Command, v.Args = cmd[0], cmd[1:]
				}
				delete(f, "command")
			case "remote":
				v.Type = "http"
			default:
				return v, nil, errors.New("type must be local or remote")
			}
			err := readFields(f, &v, map[string]string{"environment": "env", "url": "url", "headers": "headers"}, "type")
			return v, nil, err
		})
	},
}

var codex = Format{
	Name:     "codex",
	Label:    "Codex",
	Path:     ".codex/config.toml",
	supports: func(v Server) bool { return v.Type != "sse" },
	render:   renderCodex,
	extract:  extractCodex,
}

func extractCodex(data []byte) (Servers, []string, error) {
	var doc struct {
		MCP map[string]struct {
			Command string            `toml:"command"`
			Args    []string          `toml:"args"`
			Env     map[string]string `toml:"env"`
			URL     string            `toml:"url"`
			Headers map[string]string `toml:"http_headers"`
		} `toml:"mcp_servers"`
	}
	md, err := toml.Decode(string(data), &doc)
	if err != nil {
		return nil, nil, err
	}
	extra := map[string][]string{}
	for _, k := range md.Undecoded() {
		if len(k) >= 3 && k[0] == "mcp_servers" {
			extra[k[1]] = append(extra[k[1]], k[2])
		}
	}
	out := Servers{}
	var warn []string
	for n, c := range doc.MCP {
		v := Server{Type: "stdio", Command: c.Command, Args: c.Args, Env: c.Env, URL: c.URL, Headers: c.Headers}
		if c.Command == "" && c.URL != "" {
			v.Type = "http"
		}
		out[n] = v
		warn = append(warn, ignored(n, extra[n])...)
	}
	return out, warn, nil
}

func str(f map[string]json.RawMessage, key string) string {
	var s string
	if raw, ok := f[key]; ok {
		_ = json.Unmarshal(raw, &s)
	}
	return s
}

// readFields copies known keys of f into v (keys maps the file's key to the Server field) and errors on bad values.
func readFields(f map[string]json.RawMessage, v *Server, keys map[string]string, skip ...string) error {
	for _, k := range skip {
		delete(f, k)
	}
	for from, to := range keys {
		raw, ok := f[from]
		if !ok {
			continue
		}
		delete(f, from)
		var err error
		switch to {
		case "command":
			err = json.Unmarshal(raw, &v.Command)
		case "args":
			err = json.Unmarshal(raw, &v.Args)
		case "env":
			err = json.Unmarshal(raw, &v.Env)
		case "url":
			err = json.Unmarshal(raw, &v.URL)
		case "headers":
			err = json.Unmarshal(raw, &v.Headers)
		}
		if err != nil {
			return fmt.Errorf("%s has the wrong type: %w", from, err)
		}
	}
	return nil
}

func extractJSON(data []byte, key string, conv func(string, map[string]json.RawMessage) (Server, []string, error)) (Servers, []string, error) {
	_, top, err := orderedObject(data)
	if err != nil {
		return nil, nil, err
	}
	out := Servers{}
	raw, ok := top[key]
	if !ok {
		return out, nil, nil
	}
	var entries map[string]map[string]json.RawMessage
	if err := json.Unmarshal(raw, &entries); err != nil {
		return nil, nil, fmt.Errorf("%q must be an object of servers: %w", key, err)
	}
	var warn []string
	for n, f := range entries {
		v, w, err := conv(n, f)
		if err != nil {
			return nil, nil, fmt.Errorf("server %q: %w", n, err)
		}
		out[n] = v
		warn = append(warn, w...)
		rest := make([]string, 0, len(f))
		for k := range f {
			rest = append(rest, k)
		}
		warn = append(warn, ignored(n, rest)...)
	}
	sort.Strings(warn)
	return out, warn, nil
}

func encodeJSON(v any) []byte {
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", "  ")
	_ = enc.Encode(v)
	return bytes.TrimRight(b.Bytes(), "\n")
}

func orderedObject(data []byte) ([]string, map[string]json.RawMessage, error) {
	vals := map[string]json.RawMessage{}
	if len(bytes.TrimSpace(data)) == 0 {
		return nil, vals, nil
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	if t, err := dec.Token(); err != nil || t != json.Delim('{') {
		return nil, nil, errors.New("not a JSON object (comments aren't supported)")
	}
	var keys []string
	for dec.More() {
		t, err := dec.Token()
		if err != nil {
			return nil, nil, fmt.Errorf("invalid JSON (comments aren't supported): %w", err)
		}
		k := t.(string)
		var raw json.RawMessage
		if err := dec.Decode(&raw); err != nil {
			return nil, nil, fmt.Errorf("invalid JSON (comments aren't supported): %w", err)
		}
		if _, seen := vals[k]; !seen {
			keys = append(keys, k)
		}
		vals[k] = raw
	}
	if _, err := dec.Token(); err != nil {
		return nil, nil, fmt.Errorf("invalid JSON: %w", err)
	}
	return keys, vals, nil
}

// mergeJSON sets key in the top-level object of existing, keeping the other keys and their order.
func mergeJSON(existing []byte, key string, value any, defaults [][2]string) ([]byte, error) {
	keys, vals, err := orderedObject(existing)
	if err != nil {
		return nil, err
	}
	if len(keys) == 0 {
		for _, d := range defaults {
			keys = append(keys, d[0])
			vals[d[0]] = json.RawMessage(d[1])
		}
	}
	if _, ok := vals[key]; !ok {
		keys = append(keys, key)
	}
	vals[key] = encodeJSON(value)
	var b bytes.Buffer
	b.WriteString("{\n")
	for i, k := range keys {
		b.WriteString("  ")
		b.Write(encodeJSON(k))
		b.WriteString(": ")
		if err := json.Indent(&b, vals[k], "  ", "  "); err != nil {
			return nil, err
		}
		if i < len(keys)-1 {
			b.WriteByte(',')
		}
		b.WriteByte('\n')
	}
	b.WriteString("}\n")
	return b.Bytes(), nil
}

const codexMarker = "# MCP servers below are managed by envslot: edit them in the dashboard, then run `envslot pull`."

var (
	tomlHeaderRE  = regexp.MustCompile(`^\s*\[\[?\s*(.+?)\s*\]\]?\s*(#.*)?$`)
	tomlMCPRE     = regexp.MustCompile(`^["']?mcp_servers["']?\s*(\.|$)`)
	tomlRootMCPRE = regexp.MustCompile(`^\s*["']?mcp_servers["']?\s*[.=]`)
	tomlBareRE    = regexp.MustCompile(`^[A-Za-z0-9_-]+$`)
	tomlCommentRE = regexp.MustCompile(`^\s*(#.*)?$`)
)

func renderCodex(s Servers, existing []byte) ([]byte, error) {
	text := strings.ReplaceAll(string(existing), "\r\n", "\n")
	if _, err := toml.Decode(text, &map[string]any{}); err != nil {
		return nil, fmt.Errorf("existing file isn't valid TOML: %w", err)
	}
	var out, pending []string
	inMCP, seenHeader := false, false
	for _, l := range strings.Split(text, "\n") {
		if l == codexMarker {
			continue
		}
		if m := tomlHeaderRE.FindStringSubmatch(l); m != nil {
			seenHeader = true
			isMCP := tomlMCPRE.MatchString(m[1])
			if inMCP && !isMCP {
				out = append(out, pending...)
			}
			pending = nil
			inMCP = isMCP
			if inMCP {
				continue
			}
		} else if !seenHeader && tomlRootMCPRE.MatchString(l) {
			return nil, errors.New("mcp_servers is set with dotted keys at the top of the file; move it into [mcp_servers.<name>] tables so envslot can manage it")
		}
		if inMCP {
			if tomlCommentRE.MatchString(l) {
				pending = append(pending, l)
			} else {
				pending = nil
			}
			continue
		}
		out = append(out, l)
	}
	var b strings.Builder
	b.WriteString(strings.TrimRight(strings.Join(out, "\n"), "\n \t"))
	if len(s) > 0 {
		if b.Len() > 0 {
			b.WriteString("\n\n")
		}
		b.WriteString(codexMarker + "\n")
		for i, n := range s.Names() {
			v := s[n]
			if i > 0 {
				b.WriteByte('\n')
			}
			fmt.Fprintf(&b, "[mcp_servers.%s]\n", tomlKey(n))
			if v.Type == "stdio" {
				fmt.Fprintf(&b, "command = %s\n", tomlStr(v.Command))
				if len(v.Args) > 0 {
					parts := make([]string, len(v.Args))
					for j, a := range v.Args {
						parts[j] = tomlStr(a)
					}
					fmt.Fprintf(&b, "args = [%s]\n", strings.Join(parts, ", "))
				}
				writeTOMLTable(&b, n, "env", v.Env)
			} else {
				fmt.Fprintf(&b, "url = %s\n", tomlStr(v.URL))
				writeTOMLTable(&b, n, "http_headers", v.Headers)
			}
		}
	} else if b.Len() > 0 {
		b.WriteByte('\n')
	}
	result := []byte(b.String())
	got, _, err := extractCodex(result)
	if err != nil || !got.normalized().Equal(s) {
		return nil, errors.New("couldn't update the [mcp_servers] tables safely; remove them by hand and pull again")
	}
	return result, nil
}

func writeTOMLTable(b *strings.Builder, server, name string, m map[string]string) {
	if len(m) == 0 {
		return
	}
	fmt.Fprintf(b, "\n[mcp_servers.%s.%s]\n", tomlKey(server), name)
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		fmt.Fprintf(b, "%s = %s\n", tomlKey(k), tomlStr(m[k]))
	}
}

func tomlKey(k string) string {
	if tomlBareRE.MatchString(k) {
		return k
	}
	return tomlStr(k)
}

func tomlStr(s string) string {
	var b strings.Builder
	b.WriteByte('"')
	for _, r := range s {
		switch r {
		case '"':
			b.WriteString(`\"`)
		case '\\':
			b.WriteString(`\\`)
		case '\n':
			b.WriteString(`\n`)
		case '\t':
			b.WriteString(`\t`)
		case '\r':
			b.WriteString(`\r`)
		default:
			if r < 0x20 || r == 0x7f {
				fmt.Fprintf(&b, `\u%04X`, r)
			} else {
				b.WriteRune(r)
			}
		}
	}
	b.WriteByte('"')
	return b.String()
}
