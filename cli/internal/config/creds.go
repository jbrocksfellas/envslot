package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"github.com/zalando/go-keyring"
)

const keyringService = "envslot"

type ServerCreds struct {
	Username  string `json:"username"`
	Token     string `json:"token,omitempty"`
	InKeyring bool   `json:"in_keyring,omitempty"`
}

type Creds struct {
	DefaultServer string                  `json:"default_server,omitempty"`
	Servers       map[string]*ServerCreds `json:"servers"`
	path          string
}

func ConfigDir() (string, error) {
	if d := os.Getenv("ENVSLOT_CONFIG_DIR"); d != "" {
		return d, nil
	}
	d, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(d, "envslot"), nil
}

func LoadCreds() (*Creds, error) {
	dir, err := ConfigDir()
	if err != nil {
		return nil, err
	}
	c := &Creds{Servers: map[string]*ServerCreds{}, path: filepath.Join(dir, "credentials.json")}
	data, err := os.ReadFile(c.path)
	if errors.Is(err, os.ErrNotExist) {
		return c, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(data, c); err != nil {
		return nil, fmt.Errorf("%s is corrupt: %w", c.path, err)
	}
	if c.Servers == nil {
		c.Servers = map[string]*ServerCreds{}
	}
	return c, nil
}

func (c *Creds) Save() error {
	if err := os.MkdirAll(filepath.Dir(c.path), 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}
	return writeFileAtomic(c.path, data, 0o600)
}

func useKeyring() bool {
	v := strings.ToLower(os.Getenv("ENVSLOT_NO_KEYRING"))
	return v == "" || v == "0" || v == "false"
}

func (c *Creds) Set(server, username, token string) (storedIn string, err error) {
	sc := &ServerCreds{Username: username}
	if useKeyring() && keyring.Set(keyringService, server, token) == nil {
		sc.InKeyring = true
		storedIn = "system keyring"
	} else {
		sc.Token = token
		storedIn = c.path
	}
	c.Servers[server] = sc
	c.DefaultServer = server
	return storedIn, c.Save()
}

func (c *Creds) Token(server string) (string, string) {
	sc := c.Servers[server]
	if sc == nil {
		return "", ""
	}
	if sc.InKeyring {
		t, err := keyring.Get(keyringService, server)
		if err != nil {
			return "", sc.Username
		}
		return t, sc.Username
	}
	return sc.Token, sc.Username
}

func (c *Creds) Remove(server string) error {
	if sc := c.Servers[server]; sc != nil && sc.InKeyring {
		_ = keyring.Delete(keyringService, server)
	}
	delete(c.Servers, server)
	if c.DefaultServer == server {
		c.DefaultServer = ""
		for s := range c.Servers {
			c.DefaultServer = s
			break
		}
	}
	return c.Save()
}

func NormalizeServer(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "", errors.New("server URL is empty")
	}
	if !strings.Contains(s, "://") {
		if isPrivateHost(strings.Split(s, "/")[0]) {
			s = "http://" + s
		} else {
			s = "https://" + s
		}
	}
	u, err := url.Parse(s)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return "", fmt.Errorf("invalid server URL %q", raw)
	}
	return strings.TrimRight(u.Scheme+"://"+u.Host+u.Path, "/"), nil
}

var cgnat = netip.MustParsePrefix("100.64.0.0/10")

// isPrivateHost reports whether a scheme-less server address is on a local or private network,
// where envslot is usually served over plain HTTP.
func isPrivateHost(hostport string) bool {
	host := hostport
	if h, _, err := net.SplitHostPort(hostport); err == nil {
		host = h
	}
	host = strings.Trim(strings.ToLower(host), "[]")
	if host == "localhost" || strings.HasSuffix(host, ".localhost") {
		return true
	}
	for _, suffix := range []string{".local", ".lan", ".internal", ".home.arpa"} {
		if strings.HasSuffix(host, suffix) {
			return true
		}
	}
	ip, err := netip.ParseAddr(host)
	if err != nil {
		return false
	}
	return ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || cgnat.Contains(ip)
}

func writeFileAtomic(path string, data []byte, perm os.FileMode) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), ".envslot-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Chmod(tmp.Name(), perm); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), path)
}

func WriteFileAtomic(path string, data []byte, perm os.FileMode) error {
	if info, err := os.Stat(path); err == nil {
		perm = info.Mode().Perm()
	}
	return writeFileAtomic(path, data, perm)
}
