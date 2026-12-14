package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeRepo(t *testing.T, body string) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, RepoFile), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	return dir
}

func TestRejectsPathsOutsideRepo(t *testing.T) {
	for _, p := range []string{"../x.env", "/etc/passwd", "a/../../b", ".."} {
		dir := writeRepo(t, "project = \"acme/web\"\n[files]\n\""+p+"\" = \"x\"\n")
		if _, err := FindRepo(dir); err == nil {
			t.Errorf("path %q should be rejected", p)
		}
	}
}

func TestLocalOverrideAndParentLookup(t *testing.T) {
	dir := writeRepo(t, "project = \"acme/web\"\nenv = \"development\"\n[files]\n\".env\" = \"root.env\"\n\"apps/api/.env\" = \"api.env\"\n")
	if err := os.WriteFile(filepath.Join(dir, LocalFile), []byte("env = \"sam\"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	sub := filepath.Join(dir, "apps", "api")
	if err := os.MkdirAll(sub, 0o755); err != nil {
		t.Fatal(err)
	}
	r, err := FindRepo(sub)
	if err != nil {
		t.Fatal(err)
	}
	if r.Root != dir || r.Env != "sam" || len(r.Mappings()) != 2 {
		t.Fatalf("unexpected repo: root=%s env=%s mappings=%v", r.Root, r.Env, r.Mappings())
	}
	if got := r.Abs(r.Mappings()[1]); got != filepath.Join(dir, "apps", "api", ".env") {
		t.Fatalf("abs path = %s", got)
	}
}

func TestNormalizeServer(t *testing.T) {
	cases := map[string]string{
		"localhost:8080":              "http://localhost:8080",
		"envslot.example.com/":        "https://envslot.example.com",
		"http://10.0.0.5:8080":        "http://10.0.0.5:8080",
		"https://x.workers.dev/path/": "https://x.workers.dev/path",
		"192.168.1.50:8080":           "http://192.168.1.50:8080",
		"10.0.0.7":                    "http://10.0.0.7",
		"100.101.102.103:8080":        "http://100.101.102.103:8080",
		"nas.local:8080":              "http://nas.local:8080",
		"[::1]:8080":                  "http://[::1]:8080",
		"8.8.8.8:8080":                "https://8.8.8.8:8080",
		"envslot.example.com:8443":    "https://envslot.example.com:8443",
	}
	for in, want := range cases {
		got, err := NormalizeServer(in)
		if err != nil || got != want {
			t.Errorf("NormalizeServer(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	if _, err := NormalizeServer("ftp://x"); err == nil {
		t.Error("ftp scheme should be rejected")
	}
}

func TestMCPTargets(t *testing.T) {
	dir := writeRepo(t, "project = \"p\"\n[mcp]\ntools = [\"codex\", \"claude\"]\n")
	r, err := FindRepo(dir)
	if err != nil {
		t.Fatal(err)
	}
	ts := r.Targets()
	if len(ts) != 2 || ts[0].Path != ".mcp.json" || ts[0].Format.Name != "claude" || ts[1].Path != ".codex/config.toml" {
		t.Fatalf("targets = %+v", ts)
	}

	for _, body := range []string{
		"project = \"p\"\n[mcp]\ntools = [\"cursor\"]\n",
		"project = \"p\"\n[mcp]\n[mcp.targets]\n\".mcp.json\" = \"cursor\"\n",
		"project = \"p\"\n[files]\n\".mcp.json\" = \"mcp.json\"\n[mcp]\ntools = [\"claude\"]\n",
	} {
		if _, err := FindRepo(writeRepo(t, body)); err == nil {
			t.Errorf("expected an error for:\n%s", body)
		}
	}
}

func TestWriteRepoKeepsMCP(t *testing.T) {
	dir := t.TempDir()
	in := &Repo{Project: "p", Files: map[string]string{".env": "root.env"}}
	in.SetTool("codex", true)
	in.SetTool("claude", true)
	if err := WriteRepo(dir, in); err != nil {
		t.Fatal(err)
	}
	data, _ := os.ReadFile(filepath.Join(dir, RepoFile))
	if !strings.Contains(string(data), "tools = [\"claude\", \"codex\"]") {
		t.Fatalf("tools not written in order:\n%s", data)
	}
	r, err := FindRepo(dir)
	if err != nil {
		t.Fatal(err)
	}
	ts := r.Targets()
	if len(ts) != 2 || ts[0].Path != ".mcp.json" || ts[1].Path != ".codex/config.toml" {
		t.Fatalf("targets = %+v", ts)
	}
	if !r.Remove(".codex/config.toml") || r.HasTool("codex") || !r.Remove(".mcp.json") || r.MCP != nil {
		t.Fatalf("Remove left %+v", r.MCP)
	}
}

func TestOldMCPTargetsBecomeTools(t *testing.T) {
	r, err := FindRepo(writeRepo(t, "project = \"p\"\n[mcp]\nfile = \"mcp\"\n[mcp.targets]\n\".mcp.json\" = \"claude\"\n\".agents/plugins/b/mcp_config.json\" = \"antigravity\"\n"))
	if err != nil {
		t.Fatal(err)
	}
	if !r.HasTool("claude") || !r.HasTool("antigravity") || len(r.MCP.Tools) != 2 {
		t.Fatalf("mcp = %+v", r.MCP)
	}
	if _, ok := r.Target(".agents/mcp_config.json"); !ok {
		t.Fatal("antigravity should use its project path")
	}
	empty, err := FindRepo(writeRepo(t, "project = \"p\"\n[mcp]\nfile = \"mcp\"\n"))
	if err != nil || empty.MCP != nil {
		t.Fatalf("empty [mcp]: %v %+v", err, empty)
	}
}

func TestSaveKeepsSharedValuesAndRemoves(t *testing.T) {
	dir := writeRepo(t, "server = \"https://shared\"\nproject = \"p\"\nenv = \"development\"\n[files]\n\".env\" = \".env\"\n\"b.env\" = \"b.env\"\n")
	if err := os.WriteFile(filepath.Join(dir, LocalFile), []byte("env = \"me\"\nserver = \"http://localhost:1\"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	r, err := FindRepo(dir)
	if err != nil {
		t.Fatal(err)
	}
	if !r.Mapped(".env") || !r.Remove(".env") || r.Remove(".env") {
		t.Fatal("Mapped/Remove misbehaved")
	}
	r.Files["c.env"] = "c.env"
	if err := r.Save(); err != nil {
		t.Fatal(err)
	}
	data, _ := os.ReadFile(filepath.Join(dir, RepoFile))
	s := string(data)
	for _, want := range []string{`server = "https://shared"`, `env = "development"`, `"b.env" = "b.env"`, `"c.env" = "c.env"`} {
		if !strings.Contains(s, want) {
			t.Errorf("missing %s in:\n%s", want, s)
		}
	}
	if strings.Contains(s, "localhost") || strings.Contains(s, `"me"`) || strings.Contains(s, `".env" = ".env"`) && !strings.Contains(s, `# ".env"`) {
		t.Errorf("local override or removed file written:\n%s", s)
	}
}
