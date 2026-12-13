package mcp

import (
	"strings"
	"testing"
)

var sample = Servers{
	"browser": {Type: "stdio", Command: "npx", Args: []string{"-y", "@playwright/mcp@0.0.86", "--profile-dir-name", "Profile 4"}, Env: map[string]string{"PLAYWRIGHT_MCP_EXTENSION_TOKEN": "tok\"en\\with\nline\x01"}},
	"docs":    {Type: "http", URL: "https://example.com/mcp?a=1&b=2", Headers: map[string]string{"Authorization": "Bearer x"}},
	"legacy":  {Type: "sse", URL: "https://example.com/sse"},
}

func TestRoundTrip(t *testing.T) {
	for _, name := range FormatNames() {
		f, _ := Lookup(name)
		out, err := f.Render(sample, nil)
		if err != nil {
			t.Fatalf("%s render: %v", name, err)
		}
		got, warn, err := f.Extract(out)
		if err != nil {
			t.Fatalf("%s extract: %v\n%s", name, err, out)
		}
		if len(warn) > 0 {
			t.Errorf("%s: unexpected warnings %v", name, warn)
		}
		want, dropped := f.For(sample)
		if !got.Equal(want) {
			t.Errorf("%s round trip:\n got %s\nwant %s", name, got.Marshal(), want.Marshal())
		}
		if name == "claude" && len(dropped) != 0 || name != "claude" && strings.Join(dropped, ",") != "legacy" {
			t.Errorf("%s dropped %v", name, dropped)
		}
		if strings.Contains(string(out), "\\u0026") {
			t.Errorf("%s escaped &:\n%s", name, out)
		}
	}
}

func TestClaudeShape(t *testing.T) {
	out, _ := claude.Render(Servers{"a": sample["browser"], "d": sample["docs"]}, nil)
	s := string(out)
	if !strings.HasPrefix(s, "{\n  \"mcpServers\": {") || strings.Contains(s, `"type": "stdio"`) || !strings.Contains(s, `"type": "http"`) {
		t.Errorf("unexpected claude output:\n%s", s)
	}
}

func TestCodexMergeKeepsOtherSettings(t *testing.T) {
	existing := `model = "o5"
approval_policy = "on-request"

[mcp_servers.old]
command = "old"

[mcp_servers.old.env]
X = "1"

# sandbox settings
[sandbox_workspace_write]
network_access = true

[mcp_servers.other]
url = "https://x"
`
	out, err := codex.Render(Servers{"browser": sample["browser"]}, []byte(existing))
	if err != nil {
		t.Fatal(err)
	}
	s := string(out)
	for _, want := range []string{`model = "o5"`, "# sandbox settings\n[sandbox_workspace_write]\nnetwork_access = true", "[mcp_servers.browser]", codexMarker} {
		if !strings.Contains(s, want) {
			t.Errorf("missing %q in:\n%s", want, s)
		}
	}
	if strings.Contains(s, "mcp_servers.old") || strings.Contains(s, "mcp_servers.other") {
		t.Errorf("old servers kept:\n%s", s)
	}
	again, err := codex.Render(Servers{"browser": sample["browser"]}, out)
	if err != nil || string(again) != s {
		t.Errorf("render isn't stable:\n%s\n---\n%s", s, again)
	}
	empty, _ := codex.Render(Servers{}, out)
	if strings.Contains(string(empty), "mcp_servers") || strings.Contains(string(empty), codexMarker) {
		t.Errorf("empty render kept servers:\n%s", empty)
	}
}

func TestCodexRejectsDottedRootKeys(t *testing.T) {
	if _, err := codex.Render(sample, []byte("mcp_servers.a.command = \"x\"\n")); err == nil {
		t.Fatal("expected an error")
	}
}

func TestCodexExtractWarnsAboutIgnoredKeys(t *testing.T) {
	got, warn, err := codex.Extract([]byte("[mcp_servers.a]\ncommand = \"x\"\nstartup_timeout_sec = 20\nenabled = false\n"))
	if err != nil || len(got) != 1 || len(warn) != 1 || !strings.Contains(warn[0], "enabled, startup_timeout_sec") {
		t.Fatalf("got %v %v %v", got, warn, err)
	}
}

func TestOpenCodeMergeKeepsKeyOrder(t *testing.T) {
	existing := `{"$schema": "https://opencode.ai/config.json", "model": "x/y", "mcp": {"old": {"type": "local", "command": ["a"]}}, "theme": "dark"}`
	out, err := opencode.Render(Servers{"docs": sample["docs"]}, []byte(existing))
	if err != nil {
		t.Fatal(err)
	}
	s := string(out)
	iSchema, iModel, iMCP, iTheme := strings.Index(s, "$schema"), strings.Index(s, `"model"`), strings.Index(s, `"mcp"`), strings.Index(s, `"theme"`)
	if !(iSchema < iModel && iModel < iMCP && iMCP < iTheme) || strings.Contains(s, `"old"`) || !strings.Contains(s, `"type": "remote"`) {
		t.Errorf("unexpected opencode output:\n%s", s)
	}
	fresh, _ := opencode.Render(Servers{}, nil)
	if !strings.Contains(string(fresh), `"$schema": "https://opencode.ai/config.json"`) {
		t.Errorf("new opencode.json has no $schema:\n%s", fresh)
	}
}

func TestExtractClaudeFile(t *testing.T) {
	got, warn, err := claude.Extract([]byte(`{"mcpServers": {
		"a": {"command": "npx", "args": ["-y"], "env": {"K": "v"}},
		"b": {"type": "streamable-http", "url": "https://x", "disabled": true}
	}}`))
	if err != nil {
		t.Fatal(err)
	}
	if got["a"].Type != "stdio" || got["b"].Type != "http" || len(warn) != 1 || !strings.Contains(warn[0], `"b": ignored disabled`) {
		t.Fatalf("got %+v %v", got, warn)
	}
	if _, _, err := claude.Extract([]byte(`{"mcpServers": {"a": {"command": 1}}}`)); err == nil {
		t.Fatal("expected a type error")
	}
	if _, _, err := claude.Extract([]byte("// comment\n{}")); err == nil {
		t.Fatal("expected a parse error")
	}
}

func TestParseValidates(t *testing.T) {
	if _, err := Parse(sample.Marshal()); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{`{"servers": {"a b": {"type": "stdio", "command": "x"}}}`, `{"servers": {"a": {"type": "stdio"}}}`, `{"mcpServers": {}}`} {
		if _, err := Parse([]byte(bad)); err == nil {
			t.Errorf("expected an error for %s", bad)
		}
	}
}

func TestDetect(t *testing.T) {
	for p, want := range map[string]string{".mcp.json": "claude", "x/.codex/config.toml": "codex", ".agents/plugins/b/mcp_config.json": "antigravity", "opencode.json": "opencode"} {
		if f, ok := Detect(p); !ok || f.Name != want {
			t.Errorf("Detect(%q) = %q", p, f.Name)
		}
	}
	if _, ok := Detect("random.json"); ok {
		t.Error("random.json detected")
	}
}
