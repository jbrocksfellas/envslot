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
	all      mcp.Servers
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
	name := config.MCPFile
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
			x.all = servers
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
			results = append(results, Result{m, Missing, fmt.Sprintf("no MCP servers file %q in %s:%s", config.MCPFile, s.Project, s.Env)})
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
			results = append(results, Result{m, Skipped, "has MCP servers not in envslot (push them, or pull --force to overwrite)"})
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
			v = "no MCP servers in envslot → push"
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
			v = "local edits → push, or pull --force"
		default:
			v = "remote changed → pull"
		}
		out = append(out, Status{Mapping: x.mapping, LocalExists: x.local.exists, RemoteVersion: x.remote.Version, Verdict: v})
	}
	return out
}

// MarkImported records that the servers now in a target's file are known to envslot, so the next pull may replace them.
func (s *Syncer) MarkImported(t config.Target, version int, have mcp.Servers) error {
	m := config.Mapping{Path: t.Path, Name: fmt.Sprintf("%s (%s)", config.MCPFile, t.Format.Name)}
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

// pushMCP uploads the servers from the one [mcp] target edited locally, then writes them into the other targets.
func (s *Syncer) pushMCP(remote map[string]client.RemoteFile, only map[string]bool, force bool, message string) []Result {
	var results []Result
	var edited []mcpTarget
	targets := s.mcpTargets(remote)
	for _, x := range targets {
		if len(only) > 0 && !only[x.Path] {
			continue
		}
		m := x.mapping
		switch {
		case x.err != nil:
			results = append(results, Result{m, Failed, x.err.Error()})
		case x.haveErr != nil:
			results = append(results, Result{m, Failed, "can't read the MCP servers in it: " + x.haveErr.Error()})
		case !x.local.exists:
			if len(only) > 0 {
				results = append(results, Result{m, Missing, "no local file"})
			}
		case x.inSync():
			results = append(results, Result{m, Unchanged, fmt.Sprintf("v%d", x.remote.Version)})
		case !x.inRemote || force || x.localEdits():
			edited = append(edited, x)
		default:
			results = append(results, Result{m, Unchanged, fmt.Sprintf("envslot has newer servers (v%d); pull them", x.remote.Version)})
		}
	}
	if len(edited) == 0 {
		return results
	}
	for _, x := range edited[1:] {
		if !x.have.Equal(edited[0].have) {
			for _, e := range edited {
				results = append(results, Result{e.mapping, Conflict, "more than one MCP config was edited; push one of them (`envslot push <path>`)"})
			}
			return results
		}
	}

	x := edited[0]
	next := mcp.Servers{}
	for n, v := range x.have {
		next[n] = v
	}
	for _, n := range x.dropped {
		if _, ok := next[n]; !ok {
			next[n] = x.all[n]
		}
	}
	var base *int
	switch {
	case force:
	case !x.inRemote:
		zero := 0
		base = &zero
	case x.state == nil:
		for _, e := range edited {
			results = append(results, Result{e.mapping, Conflict, fmt.Sprintf("envslot has v%d that you never pulled (run `envslot mcp import %s` to merge, or push --force)", x.remote.Version, x.Path)})
		}
		return results
	default:
		v := x.state.Version
		base = &v
	}
	res, err := s.Client.PutFile(s.Project, s.Env, config.MCPFile, next.Marshal(), base, message, "mcp")
	if client.IsStatus(err, 409) {
		for _, e := range edited {
			results = append(results, Result{e.mapping, Conflict, fmt.Sprintf("envslot changed since your last pull (run `envslot mcp import %s` to merge, or push --force)", x.Path)})
		}
		return results
	}
	if err != nil {
		for _, e := range edited {
			results = append(results, Result{e.mapping, Failed, err.Error()})
		}
		return results
	}

	updated := make(map[string]client.RemoteFile, len(remote)+1)
	for k, v := range remote {
		updated[k] = v
	}
	rf := x.remote
	rf.Name, rf.Kind, rf.Version, rf.Content = config.MCPFile, "mcp", res.Version, next.Marshal()
	updated[config.MCPFile] = rf
	pushed := map[string]bool{}
	for _, e := range edited {
		pushed[e.Path] = true
	}
	results = nil
	for _, r := range s.pullMCP(updated, false, false) {
		if pushed[r.Mapping.Path] && r.Action == UpToDate {
			r.Action = Pushed
		}
		results = append(results, r)
	}
	return results
}
