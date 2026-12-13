package syncer

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"

	"envslot/internal/config"
)

type Entry struct {
	Name    string `json:"name"`
	Version int    `json:"version"`
	SHA256  string `json:"sha256"`
}

type State struct {
	Root    string            `json:"root"`
	Entries map[string]*Entry `json:"entries"`
	path    string
}

func Hash(b []byte) string {
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

func stateDir() (string, error) {
	if d := os.Getenv("ENVSLOT_STATE_DIR"); d != "" {
		return d, nil
	}
	d, err := os.UserCacheDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(d, "envslot", "state"), nil
}

func LoadState(root string) (*State, error) {
	dir, err := stateDir()
	if err != nil {
		return nil, err
	}
	s := &State{Root: root, Entries: map[string]*Entry{}, path: filepath.Join(dir, Hash([]byte(root))[:24]+".json")}
	data, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	if json.Unmarshal(data, s) != nil || s.Entries == nil {
		s.Entries = map[string]*Entry{}
	}
	return s, nil
}

func (s *State) Save() error {
	if err := os.MkdirAll(filepath.Dir(s.path), 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	return config.WriteFileAtomic(s.path, data, 0o600)
}

func key(server, project, env, path string) string {
	return server + "|" + project + "|" + env + "|" + path
}

func (s *State) Get(server, project, env, path, name string) *Entry {
	e := s.Entries[key(server, project, env, path)]
	if e == nil || e.Name != name {
		return nil
	}
	return e
}

func (s *State) Set(server, project, env, path string, e Entry) {
	s.Entries[key(server, project, env, path)] = &e
}
