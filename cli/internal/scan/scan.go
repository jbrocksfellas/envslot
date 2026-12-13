package scan

import (
	"bytes"
	"errors"
	"io/fs"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

const MaxBytes = 1 << 20

type Candidate struct {
	Path string
	Size int64
	// Secret means the name looks like it holds secrets, so it's suggested by default.
	Secret bool
	// Exposed means git neither ignores nor tracks it yet, so it would be committed with the next `git add`.
	Exposed bool
	// MCP is the format of an MCP config file, if it is one.
	MCP string
}

var junkDirs = map[string]bool{
	".git": true, "node_modules": true, "dist": true, "build": true, "out": true, ".next": true, ".nuxt": true,
	".output": true, ".astro": true, ".svelte-kit": true, ".wrangler": true, ".turbo": true, ".vercel": true,
	".cache": true, ".parcel-cache": true, ".venv": true, "venv": true, "__pycache__": true, ".pytest_cache": true,
	".mypy_cache": true, ".ruff_cache": true, ".tox": true, "target": true, "coverage": true, ".nyc_output": true,
	".gradle": true, ".terraform": true, ".idea": true, ".playwright-mcp": true, "playwright-report": true,
	"test-results": true, "tmp": true, ".tmp": true, "logs": true, ".DS_Store": true, "bower_components": true,
	".expo": true, ".dart_tool": true, "Pods": true, "DerivedData": true,
}

var (
	noiseRE   = regexp.MustCompile(`(?i)\.(log|tsbuildinfo|pyc|pyo|swp|swo|sqlite3?|db|db-shm|db-wal|png|jpe?g|gif|webp|svg|ico|mp[34]|mov|webm|wav|pdf|zip|tar|gz|tgz|bz2|xz|7z|jar|class|o|so|dylib|dll|exe|bin|map|lock)$|^\.ds_store$|^thumbs\.db$`)
	exampleRE = regexp.MustCompile(`(?i)[._-](example|sample|template|dist|defaults?)$`)
	secretRE  = regexp.MustCompile(`(?i)^(\.env(\..+)?|.+\.env|\.dev\.vars|\.npmrc|\.pypirc|\.netrc|.+\.(pem|key|p12|pfx|jks|keystore|tfvars)|credentials.*\.json|service[-_]?account.*\.json|.*secret.*)$`)
)

// MCPFormat reports which MCP config format a path is, if any.
func MCPFormat(p string) string {
	switch base := path.Base(p); {
	case base == ".mcp.json":
		return "claude"
	case base == "mcp_config.json":
		return "antigravity"
	case base == "opencode.json":
		return "opencode"
	case p == ".codex/config.toml" || strings.HasSuffix(p, "/.codex/config.toml"):
		return "codex"
	}
	return ""
}

func looksSecret(p string) bool {
	base := path.Base(p)
	if exampleRE.MatchString(base) {
		return false
	}
	return secretRE.MatchString(base) || MCPFormat(p) != ""
}

func skipFile(p string) bool {
	base := path.Base(p)
	return noiseRE.MatchString(base) || base == "envslot.toml" || base == "envslot.local.toml"
}

// Scan lists files under root worth syncing: everything git ignores (minus build output, caches and noise),
// plus secret-looking files git neither ignores nor tracks, flagged as exposed. Files git tracks are left out:
// they're already shared through git. Outside git, only secret-looking files.
func Scan(root string) ([]Candidate, error) {
	found := map[string]*Candidate{}
	add := func(rel string, exposed bool) {
		rel = filepath.ToSlash(rel)
		if _, seen := found[rel]; seen || skipFile(rel) {
			return
		}
		info, err := os.Lstat(filepath.Join(root, filepath.FromSlash(rel)))
		if err != nil || !info.Mode().IsRegular() || info.Size() == 0 || info.Size() > MaxBytes {
			return
		}
		secret := looksSecret(rel)
		if exposed && !secret {
			return
		}
		found[rel] = &Candidate{Path: rel, Size: info.Size(), Secret: secret, Exposed: exposed, MCP: MCPFormat(rel)}
	}

	ignored, err := git(root, "ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory")
	if err != nil {
		walk(root, ".", func(rel string) {
			if looksSecret(rel) {
				add(rel, false)
			}
		})
		return sorted(found), nil
	}
	for _, p := range ignored {
		if strings.HasSuffix(p, "/") {
			dir := strings.TrimSuffix(p, "/")
			if !junk(dir) {
				walk(root, dir, func(rel string) { add(rel, false) })
			}
			continue
		}
		if !junk(path.Dir(p)) {
			add(p, false)
		}
	}
	untracked, err := git(root, "ls-files", "-z", "--others", "--exclude-standard")
	if err != nil {
		return nil, err
	}
	for _, p := range untracked {
		if !junk(path.Dir(p)) {
			add(p, true)
		}
	}
	return sorted(found), nil
}

func junk(dir string) bool {
	if dir == "." || dir == "" {
		return false
	}
	for _, part := range strings.Split(dir, "/") {
		if junkDirs[part] {
			return true
		}
	}
	return false
}

func walk(root, dir string, fn func(rel string)) {
	count := 0
	_ = filepath.WalkDir(filepath.Join(root, filepath.FromSlash(dir)), func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			if junkDirs[d.Name()] {
				return filepath.SkipDir
			}
			return nil
		}
		if count++; count > 5000 {
			return filepath.SkipAll
		}
		if rel, err := filepath.Rel(root, p); err == nil {
			fn(rel)
		}
		return nil
	})
}

func git(dir string, args ...string) ([]string, error) {
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	var out, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &stderr
	if err := cmd.Run(); err != nil {
		if msg := strings.TrimSpace(stderr.String()); msg != "" {
			return nil, errors.New(msg)
		}
		return nil, err
	}
	var paths []string
	for _, p := range strings.Split(out.String(), "\x00") {
		if p != "" {
			paths = append(paths, p)
		}
	}
	return paths, nil
}

func sorted(m map[string]*Candidate) []Candidate {
	out := make([]Candidate, 0, len(m))
	for _, c := range m {
		out = append(out, *c)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Secret != out[j].Secret {
			return out[i].Secret
		}
		return out[i].Path < out[j].Path
	})
	return out
}

// GitRemoteProject suggests a "group/project" path from the origin remote, like acme/web.
func GitRemoteProject(dir string) (group, project string) {
	out, err := git(dir, "remote", "get-url", "origin")
	if err != nil || len(out) == 0 {
		return "", ""
	}
	return ParseRemote(strings.TrimSpace(out[0]))
}

var remoteRE = regexp.MustCompile(`[:/]([^/:]+)/([^/]+?)(\.git)?/?$`)

func ParseRemote(url string) (group, project string) {
	m := remoteRE.FindStringSubmatch(url)
	if m == nil {
		return "", ""
	}
	return Slug(m[1]), Slug(m[2])
}

var slugBad = regexp.MustCompile(`[^a-z0-9]+`)

func Slug(s string) string {
	s = strings.Trim(slugBad.ReplaceAllString(strings.ToLower(s), "-"), "-")
	if len(s) > 63 {
		s = strings.TrimRight(s[:63], "-")
	}
	return s
}

var nameBad = regexp.MustCompile(`[^A-Za-z0-9._/-]+`)

// FileName turns a local path into a valid file name in envslot, keeping it recognisable.
func FileName(p string) string {
	n := nameBad.ReplaceAllString(p, "-")
	for strings.Contains(n, "..") {
		n = strings.ReplaceAll(n, "..", ".")
	}
	n = strings.Trim(n, "/")
	if len(n) > 200 {
		n = n[len(n)-200:]
	}
	return n
}
