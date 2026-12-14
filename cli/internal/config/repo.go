package config

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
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

// MCPFile is the name of the MCP servers file in envslot.
const MCPFile = "mcp"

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
	Tools []string `toml:"tools"`
	// Targets is the older path = tool form; only the tools are kept.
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
	if r.MCP != nil {
		tools := r.MCP.Tools
		for _, f := range r.MCP.Targets {
			tools = append(tools, f)
		}
		r.MCP = &MCP{}
		for _, t := range tools {
			if _, ok := mcp.Lookup(t); !ok {
				return nil, fmt.Errorf("%s: [mcp] has unknown tool %q (use %s)", RepoFile, t, strings.Join(mcp.FormatNames(), ", "))
			}
			r.SetTool(t, true)
		}
		if len(r.MCP.Tools) == 0 {
			r.MCP = nil
		}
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
	for _, t := range r.Targets() {
		if _, dup := r.Files[t.Path]; dup {
			return fmt.Errorf("%s: %q is in [files], but [mcp] also writes %s's MCP servers there", RepoFile, t.Path, t.Format.Label)
		}
	}
	return nil
}

// Targets lists the turned-on tools in a fixed order, each at its project config path.
func (r *Repo) Targets() []Target {
	var out []Target
	for _, name := range mcp.FormatNames() {
		if r.HasTool(name) {
			f, _ := mcp.Lookup(name)
			out = append(out, Target{Path: f.Path, Format: f})
		}
	}
	return out
}

func (r *Repo) HasTool(name string) bool {
	return r.MCP != nil && slices.Contains(r.MCP.Tools, name)
}

// SetTool turns writing a tool's MCP config on or off; [mcp] goes away with the last tool.
func (r *Repo) SetTool(name string, on bool) {
	if on == r.HasTool(name) {
		return
	}
	if !on {
		r.MCP.Tools = slices.DeleteFunc(r.MCP.Tools, func(t string) bool { return t == name })
		if len(r.MCP.Tools) == 0 {
			r.MCP = nil
		}
		return
	}
	if r.MCP == nil {
		r.MCP = &MCP{}
	}
	r.MCP.Tools = append(r.MCP.Tools, name)
	order := mcp.FormatNames()
	slices.SortFunc(r.MCP.Tools, func(a, b string) int { return slices.Index(order, a) - slices.Index(order, b) })
}

// Target returns the turned-on tool whose MCP config is at path.
func (r *Repo) Target(path string) (Target, bool) {
	for _, t := range r.Targets() {
		if t.Path == path {
			return t, true
		}
	}
	return Target{}, false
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
	_, ok := r.Target(path)
	return ok
}

func (r *Repo) Remove(path string) bool {
	if _, ok := r.Files[path]; ok {
		delete(r.Files, path)
		return true
	}
	if t, ok := r.Target(path); ok {
		r.SetTool(t.Format.Name, false)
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
	b.WriteString("\n# MCP servers kept in envslot, written by `envslot pull` into each tool's project config:\n")
	for _, name := range mcp.FormatNames() {
		f, _ := mcp.Lookup(name)
		fmt.Fprintf(&b, "#   %-12s %s\n", name, f.Path)
	}
	if r.MCP == nil {
		b.WriteString("# [mcp]\n# tools = [\"claude\", \"codex\"]\n")
	} else {
		quoted := make([]string, len(r.MCP.Tools))
		for i, t := range r.MCP.Tools {
			quoted[i] = strconv.Quote(t)
		}
		fmt.Fprintf(&b, "[mcp]\ntools = [%s]\n", strings.Join(quoted, ", "))
	}
	return os.WriteFile(filepath.Join(dir, RepoFile), []byte(b.String()), 0o644)
}
