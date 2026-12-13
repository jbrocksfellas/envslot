package config

import (
	"os"
	"path/filepath"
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
