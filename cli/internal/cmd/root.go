package cmd

import (
	"bufio"
	"errors"
	"fmt"
	"net/url"
	"os"
	"strings"
	"text/tabwriter"

	"github.com/spf13/cobra"
	"golang.org/x/term"

	"envslot/internal/client"
	"envslot/internal/config"
)

var (
	flagServer  string
	flagProject string
	flagEnv     string
	appVersion  string
)

type ctx struct {
	client   *client.Client
	server   string
	username string
	repo     *config.Repo
	project  string
	env      string
}

func NewRoot(version string) *cobra.Command {
	appVersion = version
	root := &cobra.Command{
		Use:           "envslot",
		Short:         "Sync .env files, MCP servers and other config from a self-hosted envslot server",
		Version:       version,
		SilenceUsage:  true,
		SilenceErrors: true,
	}
	root.PersistentFlags().StringVar(&flagServer, "server", "", "server URL (default: $ENVSLOT_SERVER, envslot.toml, or last login)")
	root.PersistentFlags().StringVarP(&flagProject, "project", "p", "", "project path, e.g. group/project (default: from envslot.toml)")
	root.PersistentFlags().StringVarP(&flagEnv, "env", "e", "", "environment (default: $ENVSLOT_ENV, envslot.local.toml, envslot.toml)")

	root.AddCommand(loginCmd(), logoutCmd(), whoamiCmd(), initCmd(), pullCmd(), pushCmd(), statusCmd(), lsCmd(), catCmd(), historyCmd(), mcpCmd(),
		groupCmd(), projectCmd(), envCmd(), userCmd(), grantCmd(), revokeCmd(), grantsCmd(), tokenCmd())
	return root
}

func Execute(version string) int {
	if err := NewRoot(version).Execute(); err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		return 1
	}
	return 0
}

func resolveServer(repo *config.Repo, creds *config.Creds) (string, error) {
	raw := flagServer
	if raw == "" {
		raw = os.Getenv("ENVSLOT_SERVER")
	}
	if raw == "" && repo != nil {
		raw = repo.Server
	}
	if raw == "" {
		raw = creds.DefaultServer
	}
	if raw == "" {
		return "", errors.New("no server configured: run `envslot login <server-url>`")
	}
	return config.NormalizeServer(raw)
}

// load builds the request context. needRepo: the command needs envslot.toml; needEnv: it needs a project+env.
func load(needRepo, needProject, needEnv bool) (*ctx, error) {
	repo, repoErr := config.FindRepo(".")
	if needRepo && repoErr != nil {
		return nil, repoErr
	}
	creds, err := config.LoadCreds()
	if err != nil {
		return nil, err
	}
	server, err := resolveServer(repo, creds)
	if err != nil {
		return nil, err
	}
	token := os.Getenv("ENVSLOT_TOKEN")
	if token == "" {
		token, _ = creds.Token(server)
	}
	if token == "" {
		return nil, fmt.Errorf("not logged in to %s: run `envslot login %s`", server, server)
	}
	c := &ctx{client: client.New(server, token, "envslot-cli/"+appVersion), server: server, repo: repo}

	c.project = flagProject
	if c.project == "" && repo != nil {
		c.project = repo.Project
	}
	c.env = flagEnv
	if c.env == "" {
		c.env = os.Getenv("ENVSLOT_ENV")
	}
	if c.env == "" && repo != nil {
		c.env = repo.Env
	}
	if (needProject || needEnv) && c.project == "" {
		return nil, errors.New("no project: pass --project group/name or run inside a repo with envslot.toml")
	}
	if needEnv && (c.env == "" || c.env == config.PersonalEnv) {
		env, err := personalEnv(c)
		if err != nil {
			return nil, err
		}
		c.env = env
	}
	return c, nil
}

// personalEnv finds (or creates) the caller's own environment in c.project, used when no environment is set.
func personalEnv(c *ctx) (string, error) {
	var res struct {
		Slug    string
		Created bool
	}
	if err := c.client.Do("POST", "/envs/personal", url.Values{"project": {c.project}}, map[string]any{}, &res); err != nil {
		var apiErr *client.APIError
		if errors.As(err, &apiErr) && apiErr.Status == 404 && apiErr.Message == "not found" {
			return "", fmt.Errorf("this server doesn't have personal environments yet; pass --env or set env in %s", config.RepoFile)
		}
		return "", fmt.Errorf("finding your own environment in %s: %w", c.project, err)
	}
	if res.Created {
		fmt.Fprintf(os.Stderr, "Created your own environment %q in %s. Only you (and server admins) can see it.\n", res.Slug, c.project)
		fmt.Fprintf(os.Stderr, "It starts empty: push your files, or ask a project admin to fill it with `envslot env create --for <you> --copy-from development`.\n")
	}
	return res.Slug, nil
}

func table(header ...string) *tabwriter.Writer {
	w := tabwriter.NewWriter(os.Stdout, 0, 4, 2, ' ', 0)
	fmt.Fprintln(w, strings.Join(header, "\t"))
	return w
}

func row(w *tabwriter.Writer, cols ...any) {
	parts := make([]string, len(cols))
	for i, c := range cols {
		parts[i] = fmt.Sprint(c)
	}
	fmt.Fprintln(w, strings.Join(parts, "\t"))
}

var stdin = bufio.NewReader(os.Stdin)

func prompt(label string) (string, error) {
	fmt.Fprint(os.Stderr, label)
	s, err := stdin.ReadString('\n')
	if err != nil && s == "" {
		return "", err
	}
	return strings.TrimSpace(s), nil
}

func promptPassword(label string) (string, error) {
	if pw := os.Getenv("ENVSLOT_PASSWORD"); pw != "" {
		return pw, nil
	}
	fd := int(os.Stdin.Fd())
	if !term.IsTerminal(fd) {
		return prompt("")
	}
	fmt.Fprint(os.Stderr, label)
	b, err := term.ReadPassword(fd)
	fmt.Fprintln(os.Stderr)
	return string(b), err
}

func boolFlagSet(cmd *cobra.Command, name string) bool {
	f := cmd.Flags().Lookup(name)
	return f != nil && f.Changed
}
