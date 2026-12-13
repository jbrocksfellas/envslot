package config

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/BurntSushi/toml"

	"envslot/internal/mcp"
)

const (
	RepoFile  = "envslot.toml"
	LocalFile = "envslot.local.toml"
)

// PersonalEnv as env means each person's own environment, which is also what an unset env means.
const PersonalEnv = "@me"

type Repo struct {
	Root    string            `toml:"-"`
	Server  string            `toml:"server,omitempty"`
	Project string            `toml:"project"`
	Env     string            `toml:"env,omitempty"`
	Files   map[string]string `toml:"files"`
	MCP     *MCP              `toml:"mcp,omitempty"`

	shared struct{ server, env string }
}

type MCP struct {
	File    string            `toml:"file"`
	Targets map[string]string `toml:"targets"`
}

type Target struct {
	Path   string
	Format mcp.Format
}

type Mapping struct {
	Path string
	Name string
}

func FindRepo(start string) (*Repo, error) {
	dir, err := filepath.Abs(start)
	if err != nil {
		return nil, err
	}
	for {
		p := filepath.Join(dir, RepoFile)
		if _, err := os.Stat(p); err == nil {
			return loadRepo(dir)
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return nil, fmt.Errorf("no %s found here or in any parent directory (run `envslot init`)", RepoFile)
		}
		dir = parent
	}
}

func loadRepo(root string) (*Repo, error) {
	r := &Repo{Root: root}
	if _, err := toml.DecodeFile(filepath.Join(root, RepoFile), r); err != nil {
		return nil, fmt.Errorf("%s: %w", RepoFile, err)
	}
	r.shared.server, r.shared.env = r.Server, r.Env
	var local struct {
		Server string `toml:"server"`
		Env    string `toml:"env"`
	}
	if _, err := toml.DecodeFile(filepath.Join(root, LocalFile), &local); err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, fmt.Errorf("%s: %w", LocalFile, err)
	}
	if local.Server != "" {
		r.Server = local.Server
	}
	if local.Env != "" {
		r.Env = local.Env
	}
	if r.Project == "" {
		return nil, fmt.Errorf("%s: `project` is required", RepoFile)
	}
	if err := r.validate(); err != nil {
		return nil, err
	}
	return r, nil
}

func validPath(p string) error {
	if p == "" || filepath.IsAbs(p) || strings.HasPrefix(p, "/") || strings.HasPrefix(p, "\\") || filepath.VolumeName(p) != "" {
		return fmt.Errorf("%s: path %q must be relative to the repo root", RepoFile, p)
	}
	clean := filepath.Clean(filepath.FromSlash(p))
	if clean == "." || clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) {
		return fmt.Errorf("%s: path %q escapes the repo root", RepoFile, p)
	}
	return nil
}

func (r *Repo) validate() error {
	for p := range r.Files {
		if err := validPath(p); err != nil {
			return err
		}
	}
	if r.MCP == nil {
		return nil
	}
	if r.MCP.File == "" {
		return fmt.Errorf("%s: [mcp] needs `file`, the name of the MCP servers file in envslot", RepoFile)
	}
	if len(r.MCP.Targets) == 0 {
		return fmt.Errorf("%s: [mcp.targets] needs at least one local path = format (%s)", RepoFile, strings.Join(mcp.FormatNames(), ", "))
	}
	for p, f := range r.MCP.Targets {
		if err := validPath(p); err != nil {
			return err
		}
		if _, ok := mcp.Lookup(f); !ok {
			return fmt.Errorf("%s: [mcp.targets] %q has unknown format %q (use %s)", RepoFile, p, f, strings.Join(mcp.FormatNames(), ", "))
		}
		if _, dup := r.Files[p]; dup {
			return fmt.Errorf("%s: %q is in both [files] and [mcp.targets]", RepoFile, p)
		}
	}
	return nil
}

func (r *Repo) Targets() []Target {
	if r.MCP == nil {
		return nil
	}
	out := make([]Target, 0, len(r.MCP.Targets))
	for p, f := range r.MCP.Targets {
		format, _ := mcp.Lookup(f)
		out = append(out, Target{Path: p, Format: format})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Path < out[j].Path })
	return out
}

func (r *Repo) Mappings() []Mapping {
	out := make([]Mapping, 0, len(r.Files))
	for p, n := range r.Files {
		out = append(out, Mapping{Path: p, Name: n})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Path < out[j].Path })
	return out
}

func (r *Repo) Abs(m Mapping) string {
	return filepath.Join(r.Root, filepath.FromSlash(m.Path))
}

// Save rewrites envslot.toml, keeping the shared server and env rather than any envslot.local.toml overrides.
func (r *Repo) Save() error {
	shared := *r
	shared.Server, shared.Env = r.shared.server, r.shared.env
	return WriteRepo(r.Root, &shared)
}

func (r *Repo) Mapped(path string) bool {
	if _, ok := r.Files[path]; ok {
		return true
	}
	return r.MCP != nil && r.MCP.Targets[path] != ""
}

func (r *Repo) Remove(path string) bool {
	if _, ok := r.Files[path]; ok {
		delete(r.Files, path)
		return true
	}
	if r.MCP != nil && r.MCP.Targets[path] != "" {
		delete(r.MCP.Targets, path)
		if len(r.MCP.Targets) == 0 {
			r.MCP = nil
		}
		return true
	}
	return false
}

func WriteRepo(dir string, r *Repo) error {
	var b strings.Builder
	if r.Server != "" {
		fmt.Fprintf(&b, "server = %q\n", r.Server)
	}
	fmt.Fprintf(&b, "project = %q\n", r.Project)
	if r.Env != "" {
		fmt.Fprintf(&b, "env = %q\n", r.Env)
	}
	b.WriteString("\n# local path (relative to this file) = file name in envslot\n[files]\n")
	if len(r.Files) == 0 {
		b.WriteString("# \".env\" = \".env\"\n# \"apps/api/.env\" = \"apps/api/.env\"\n")
	}
	for _, m := range r.Mappings() {
		fmt.Fprintf(&b, "%q = %q\n", m.Path, m.Name)
	}
	if r.MCP == nil {
		b.WriteString("\n# MCP servers kept in envslot, written in each tool's format by `envslot pull`\n# [mcp]\n# file = \"mcp\"\n#\n# [mcp.targets]\n# \".mcp.json\" = \"claude\"\n# \".codex/config.toml\" = \"codex\"\n")
	} else {
		fmt.Fprintf(&b, "\n# MCP servers kept in envslot, written in each tool's format by `envslot pull`\n[mcp]\nfile = %q\n\n[mcp.targets]\n", r.MCP.File)
		for _, t := range r.Targets() {
			fmt.Fprintf(&b, "%q = %q\n", t.Path, t.Format.Name)
		}
	}
	return os.WriteFile(filepath.Join(dir, RepoFile), []byte(b.String()), 0o644)
}
