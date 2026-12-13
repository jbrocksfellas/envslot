package syncer

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"envslot/internal/client"
	"envslot/internal/config"
	"envslot/internal/mcp"
)

type mcpTarget struct {
	config.Target
	mapping  config.Mapping
	remote   client.RemoteFile
	inRemote bool
	err      error
	want     mcp.Servers
	dropped  []string
	local    local
	have     mcp.Servers
	haveErr  error
	state    *Entry
}

func (s *Syncer) mcpTargets(remote map[string]client.RemoteFile) []mcpTarget {
	if s.Repo.MCP == nil {
		return nil
	}
	name := s.Repo.MCP.File
	rf, inRemote := remote[name]
	var servers mcp.Servers
	var perr error
	if inRemote {
		if rf.Kind != "mcp" {
			perr = fmt.Errorf("%q in envslot is a plain file, not MCP servers", name)
		} else {
			servers, perr = mcp.Parse(rf.Content)
		}
	}
	var out []mcpTarget
	for _, t := range s.Repo.Targets() {
		x := mcpTarget{Target: t, remote: rf, inRemote: inRemote, err: perr}
		x.mapping = config.Mapping{Path: t.Path, Name: fmt.Sprintf("%s (%s)", name, t.Format.Name)}
		if perr == nil && inRemote {
			x.want, x.dropped = t.Format.For(servers)
		}
		loc, err := readLocal(s.Repo.Abs(x.mapping))
		x.local = loc
		if x.err == nil {
			x.err = err
		}
		if x.local.exists {
			x.have, _, x.haveErr = t.Format.Extract(x.local.data)
		}
		x.state = s.entry(x.mapping)
		out = append(out, x)
	}
	return out
}

func (x mcpTarget) inSync() bool {
	return x.local.exists && x.haveErr == nil && x.have.Equal(x.want)
}

// localEdits reports servers in the local file that envslot didn't write there.
func (x mcpTarget) localEdits() bool {
	return x.local.exists && len(x.have) > 0 && (x.state == nil || x.state.SHA256 != Hash(x.have.Marshal()))
}

func (x mcpTarget) note() string {
	n := fmt.Sprintf("v%d", x.remote.Version)
	if len(x.dropped) > 0 {
		n += fmt.Sprintf("; skipped %s (%s doesn't support sse)", strings.Join(x.dropped, ", "), x.Format.Label)
	}
	return n
}

func (s *Syncer) pullMCP(remote map[string]client.RemoteFile, force, dryRun bool) []Result {
	var results []Result
	for _, x := range s.mcpTargets(remote) {
		m := x.mapping
		switch {
		case !x.inRemote:
			results = append(results, Result{m, Missing, fmt.Sprintf("no MCP servers file %q in %s:%s", s.Repo.MCP.File, s.Project, s.Env)})
			continue
		case x.err != nil:
			results = append(results, Result{m, Failed, x.err.Error()})
			continue
		case x.haveErr != nil:
			results = append(results, Result{m, Failed, "can't read the MCP servers in it: " + x.haveErr.Error()})
			continue
		case x.inSync():
			if !dryRun {
				s.record(m, x.remote.Version, Hash(x.want.Marshal()))
			}
			results = append(results, Result{m, UpToDate, x.note()})
			continue
		case !force && x.localEdits():
			results = append(results, Result{m, Skipped, fmt.Sprintf("has MCP servers not in envslot (run `envslot mcp import %s`, or pull --force)", m.Path)})
			continue
		}
		if dryRun {
			results = append(results, Result{m, DryRun, x.note()})
			continue
		}
		out, err := x.Format.Render(x.want, x.local.data)
		if err == nil {
			abs := s.Repo.Abs(m)
			if err = os.MkdirAll(filepath.Dir(abs), 0o755); err == nil {
				err = config.WriteFileAtomic(abs, out, 0o600)
			}
		}
		if err != nil {
			results = append(results, Result{m, Failed, err.Error()})
			continue
		}
		s.record(m, x.remote.Version, Hash(x.want.Marshal()))
		results = append(results, Result{m, Wrote, x.note()})
	}
	return results
}

func (s *Syncer) statusMCP(remote map[string]client.RemoteFile) []Status {
	var out []Status
	for _, x := range s.mcpTargets(remote) {
		v := ""
		switch {
		case !x.inRemote && x.local.exists:
			v = "no MCP servers in envslot → mcp import"
		case !x.inRemote:
			v = "missing everywhere"
		case x.err != nil:
			v = "error: " + x.err.Error()
		case !x.local.exists:
			v = "not pulled → pull"
		case x.haveErr != nil:
			v = "unreadable: " + x.haveErr.Error()
		case x.inSync():
			v = "in sync"
		case x.localEdits():
			v = "local edits → mcp import, or pull --force"
		default:
			v = "remote changed → pull"
		}
		out = append(out, Status{Mapping: x.mapping, LocalExists: x.local.exists, RemoteVersion: x.remote.Version, Verdict: v})
	}
	return out
}

// MarkImported records that the servers now in a target's file are known to envslot, so the next pull may replace them.
func (s *Syncer) MarkImported(t config.Target, version int, have mcp.Servers) error {
	m := config.Mapping{Path: t.Path, Name: fmt.Sprintf("%s (%s)", s.Repo.MCP.File, t.Format.Name)}
	s.record(m, version, Hash(have.Marshal()))
	return s.State.Save()
}

// PullMCP writes only the [mcp] targets, leaving the plain files alone.
func (s *Syncer) PullMCP(force bool) ([]Result, error) {
	r, err := s.Client.Pull(s.Project, s.Env)
	if err != nil {
		return nil, err
	}
	results := s.pullMCP(r.Files, force, false)
	return results, s.State.Save()
}
