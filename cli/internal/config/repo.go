package config

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/BurntSushi/toml"
)

const (
	RepoFile  = "envslot.toml"
	LocalFile = "envslot.local.toml"
)

type Repo struct {
	Root    string            `toml:"-"`
	Server  string            `toml:"server,omitempty"`
	Project string            `toml:"project"`
	Env     string            `toml:"env,omitempty"`
	Files   map[string]string `toml:"files"`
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

func (r *Repo) validate() error {
	for p := range r.Files {
		if p == "" || filepath.IsAbs(p) || strings.HasPrefix(p, "/") || strings.HasPrefix(p, "\\") || filepath.VolumeName(p) != "" {
			return fmt.Errorf("%s: path %q must be relative to the repo root", RepoFile, p)
		}
		clean := filepath.Clean(filepath.FromSlash(p))
		if clean == "." || clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) {
			return fmt.Errorf("%s: path %q escapes the repo root", RepoFile, p)
		}
	}
	return nil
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
		b.WriteString("\".env\" = \"root.env\"\n# \"apps/api/.env\" = \"api.env\"\n# \".mcp.json\" = \"mcp.json\"\n")
	}
	for _, m := range r.Mappings() {
		fmt.Fprintf(&b, "%q = %q\n", m.Path, m.Name)
	}
	return os.WriteFile(filepath.Join(dir, RepoFile), []byte(b.String()), 0o644)
}
