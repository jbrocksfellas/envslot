package syncer

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"envslot/internal/client"
	"envslot/internal/config"
)

type Syncer struct {
	Client  *client.Client
	Repo    *config.Repo
	Server  string
	Project string
	Env     string
	State   *State
}

type Action string

const (
	Wrote     Action = "wrote"
	UpToDate  Action = "up to date"
	Skipped   Action = "skipped"
	Missing   Action = "missing"
	Pushed    Action = "pushed"
	Unchanged Action = "unchanged"
	Conflict  Action = "conflict"
	DryRun    Action = "would write"
	Failed    Action = "failed"
)

type Result struct {
	Mapping config.Mapping
	Action  Action
	Detail  string
}

type local struct {
	exists bool
	data   []byte
	hash   string
}

func readLocal(path string) (local, error) {
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return local{}, nil
	}
	if err != nil {
		return local{}, err
	}
	return local{exists: true, data: b, hash: Hash(b)}, nil
}

func (s *Syncer) entry(m config.Mapping) *Entry {
	return s.State.Get(s.Server, s.Project, s.Env, m.Path, m.Name)
}

func (s *Syncer) record(m config.Mapping, version int, hash string) {
	s.State.Set(s.Server, s.Project, s.Env, m.Path, Entry{Name: m.Name, Version: version, SHA256: hash})
}

func (s *Syncer) Pull(force, dryRun bool) ([]Result, error) {
	r, err := s.Client.Pull(s.Project, s.Env)
	if err != nil {
		return nil, err
	}
	remote := r.Files
	var results []Result
	for _, m := range s.Repo.Mappings() {
		rf, ok := remote[m.Name]
		if !ok {
			results = append(results, Result{m, Missing, fmt.Sprintf("no file %q in %s:%s", m.Name, s.Project, s.Env)})
			continue
		}
		abs := s.Repo.Abs(m)
		loc, err := readLocal(abs)
		if err != nil {
			results = append(results, Result{m, Failed, err.Error()})
			continue
		}
		rhash := Hash(rf.Content)
		st := s.entry(m)
		switch {
		case loc.exists && loc.hash == rhash:
			if !dryRun {
				s.record(m, rf.Version, rhash)
			}
			results = append(results, Result{m, UpToDate, fmt.Sprintf("v%d", rf.Version)})
			continue
		case loc.exists && !force && (st == nil || st.SHA256 != loc.hash):
			results = append(results, Result{m, Skipped, "local file has changes not in envslot (push them, or pull --force to overwrite)"})
			continue
		}
		if dryRun {
			results = append(results, Result{m, DryRun, fmt.Sprintf("v%d", rf.Version)})
			continue
		}
		if err := os.MkdirAll(filepath.Dir(abs), 0o755); err != nil {
			results = append(results, Result{m, Failed, err.Error()})
			continue
		}
		if err := config.WriteFileAtomic(abs, rf.Content, 0o600); err != nil {
			results = append(results, Result{m, Failed, err.Error()})
			continue
		}
		s.record(m, rf.Version, rhash)
		results = append(results, Result{m, Wrote, fmt.Sprintf("v%d", rf.Version)})
	}
	results = append(results, s.pullMCP(remote, force, dryRun)...)
	if !dryRun {
		if err := s.State.Save(); err != nil {
			return results, err
		}
	}
	return results, nil
}

func (s *Syncer) Push(only map[string]bool, force bool, message string) ([]Result, error) {
	r, err := s.Client.Pull(s.Project, s.Env)
	if err != nil {
		return nil, err
	}
	if r.Role == "read" {
		return nil, fmt.Errorf("you have read-only access to %s:%s", s.Project, s.Env)
	}
	remote := r.Files
	var results []Result
	for _, m := range s.Repo.Mappings() {
		if len(only) > 0 && !only[m.Path] && !only[m.Name] {
			continue
		}
		loc, err := readLocal(s.Repo.Abs(m))
		if err != nil {
			results = append(results, Result{m, Failed, err.Error()})
			continue
		}
		if !loc.exists {
			results = append(results, Result{m, Missing, "no local file"})
			continue
		}
		rf, inRemote := remote[m.Name]
		if inRemote && Hash(rf.Content) == loc.hash {
			s.record(m, rf.Version, loc.hash)
			results = append(results, Result{m, Unchanged, fmt.Sprintf("v%d", rf.Version)})
			continue
		}
		st := s.entry(m)
		var base *int
		switch {
		case force:
			base = nil
		case !inRemote:
			zero := 0
			base = &zero
		case st == nil:
			results = append(results, Result{m, Conflict, fmt.Sprintf("server has v%d that you never pulled (pull first, or push --force)", rf.Version)})
			continue
		default:
			v := st.Version
			base = &v
		}
		res, err := s.Client.PutFile(s.Project, s.Env, m.Name, loc.data, base, message, "")
		if client.IsStatus(err, 409) {
			results = append(results, Result{m, Conflict, err.Error() + " (pull first, or push --force)"})
			continue
		}
		if err != nil {
			results = append(results, Result{m, Failed, err.Error()})
			continue
		}
		s.record(m, res.Version, loc.hash)
		results = append(results, Result{m, Pushed, fmt.Sprintf("v%d", res.Version)})
	}
	results = append(results, s.pushMCP(remote, only, force, message)...)
	if err := s.State.Save(); err != nil {
		return results, err
	}
	return results, nil
}

type Status struct {
	Mapping       config.Mapping
	LocalExists   bool
	RemoteVersion int
	Verdict       string
}

func (s *Syncer) Status() ([]Status, error) {
	r, err := s.Client.Pull(s.Project, s.Env)
	if err != nil {
		return nil, err
	}
	remote := r.Files
	var out []Status
	for _, m := range s.Repo.Mappings() {
		loc, err := readLocal(s.Repo.Abs(m))
		if err != nil {
			return nil, err
		}
		rf, inRemote := remote[m.Name]
		st := s.entry(m)
		v := ""
		switch {
		case !inRemote && !loc.exists:
			v = "missing everywhere"
		case !inRemote:
			v = "new locally → push"
		case !loc.exists:
			v = "not pulled → pull"
		case Hash(rf.Content) == loc.hash:
			v = "in sync"
		case st == nil:
			v = "differs, never synced → pull --force or push --force"
		default:
			localChanged := st.SHA256 != loc.hash
			remoteChanged := st.Version != rf.Version
			switch {
			case localChanged && remoteChanged:
				v = "both changed → conflict"
			case localChanged:
				v = "local changes → push"
			default:
				v = "remote changed → pull"
			}
		}
		out = append(out, Status{Mapping: m, LocalExists: loc.exists, RemoteVersion: rf.Version, Verdict: v})
	}
	return append(out, s.statusMCP(remote)...), nil
}
