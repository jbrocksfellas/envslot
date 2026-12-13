package scan

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func write(t *testing.T, root, rel, body string) {
	t.Helper()
	p := filepath.Join(root, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestScanGitRepo(t *testing.T) {
	root := t.TempDir()
	run := func(args ...string) {
		cmd := exec.Command("git", args...)
		cmd.Dir = root
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
	run("init", "-q")
	write(t, root, ".gitignore", ".env*\n!.env.example\n.mcp.json\nsecrets/\nnode_modules/\ndist/\n*.log\nnotes.txt\nempty.env\nbig.env\n.codex/\n")
	write(t, root, ".env", "A=1")
	write(t, root, ".env.local", "B=1")
	write(t, root, ".env.example", "A=")
	write(t, root, "apps/api/.env", "C=1")
	write(t, root, ".mcp.json", "{}")
	write(t, root, ".codex/config.toml", "model = \"x\"")
	write(t, root, "secrets/service.pem", "k")
	write(t, root, "node_modules/x/.env", "nope")
	write(t, root, "dist/app.js", "x")
	write(t, root, "debug.log", "x")
	write(t, root, "notes.txt", "plain ignored file")
	write(t, root, "empty.env", "")
	write(t, root, "big.env", strings.Repeat("x", MaxBytes+1))
	write(t, root, "config/prod.tfvars", "tracked secret")
	write(t, root, "deploy/staging.tfvars", "untracked secret")
	write(t, root, "README.md", "x")
	run("add", "config/prod.tfvars", "README.md", ".gitignore")

	got, err := Scan(root)
	if err != nil {
		t.Fatal(err)
	}
	by := map[string]Candidate{}
	var paths []string
	for _, c := range got {
		by[c.Path] = c
		paths = append(paths, c.Path)
	}
	want := []string{".codex/config.toml", ".env", ".env.local", ".mcp.json", "apps/api/.env", "deploy/staging.tfvars", "secrets/service.pem", "notes.txt"}
	if strings.Join(paths, ",") != strings.Join(want, ",") {
		t.Fatalf("paths = %v\nwant    %v", paths, want)
	}
	if !by[".env"].Secret || by[".env"].Exposed || by["notes.txt"].Secret {
		t.Errorf("flags wrong: %+v %+v", by[".env"], by["notes.txt"])
	}
	if !by["deploy/staging.tfvars"].Exposed {
		t.Error("untracked, unignored secret should be flagged as exposed")
	}
	if by[".mcp.json"].MCP != "claude" || by[".codex/config.toml"].MCP != "codex" {
		t.Errorf("mcp formats: %+v %+v", by[".mcp.json"], by[".codex/config.toml"])
	}
}

func TestScanOutsideGit(t *testing.T) {
	root := t.TempDir()
	write(t, root, ".env", "A=1")
	write(t, root, "main.go", "package main")
	write(t, root, "node_modules/.env", "x")
	got, err := Scan(root)
	if err != nil || len(got) != 1 || got[0].Path != ".env" {
		t.Fatalf("got %+v %v", got, err)
	}
}

func TestParseRemoteAndNames(t *testing.T) {
	for url, want := range map[string]string{
		"https://github.com/acme/web.git": "acme/web",
		"git@github.com:acme/web.git":     "acme/web",
		"https://github.com/Acme/My.Repo_v2/":                "acme/my-repo-v2",
	} {
		g, p := ParseRemote(url)
		if g+"/"+p != want {
			t.Errorf("ParseRemote(%q) = %s/%s", url, g, p)
		}
	}
	if FileName("apps/my app/.env") != "apps/my-app/.env" || FileName("a..b/.env") != "a.b/.env" {
		t.Errorf("FileName: %q %q", FileName("apps/my app/.env"), FileName("a..b/.env"))
	}
}
