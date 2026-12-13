package cmd

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/spf13/cobra"

	"envslot/internal/config"
)

func initCmd() *cobra.Command {
	var server string
	var files []string
	cmd := &cobra.Command{
		Use:   "init",
		Short: "Create envslot.toml in the current directory",
		Example: `  envslot init --project acme/web --env development \
    --file .env=root.env --file apps/api/.env=api.env --file .mcp.json=mcp.json`,
		RunE: func(cmd *cobra.Command, args []string) error {
			if _, err := os.Stat(config.RepoFile); err == nil {
				return fmt.Errorf("%s already exists", config.RepoFile)
			}
			if flagProject == "" {
				return errors.New("--project is required (e.g. --project acme/web)")
			}
			r := &config.Repo{Server: server, Project: flagProject, Env: flagEnv, Files: map[string]string{}}
			for _, f := range files {
				path, name, ok := strings.Cut(f, "=")
				if !ok || path == "" || name == "" {
					return fmt.Errorf("--file must look like local/path=remote-name, got %q", f)
				}
				r.Files[filepath.ToSlash(path)] = name
			}
			if err := config.WriteRepo(".", r); err != nil {
				return err
			}
			fmt.Printf("Wrote %s.\n", config.RepoFile)
			added, err := ensureGitignore(append(r.Mappings(), config.Mapping{Path: config.LocalFile}))
			if err != nil {
				return err
			}
			if len(added) > 0 {
				fmt.Printf("Added to .gitignore: %s\n", strings.Join(added, ", "))
			}
			fmt.Println("Next: edit the [files] mappings, then run `envslot pull` (or `envslot push` to upload existing files).")
			return nil
		},
	}
	cmd.Flags().StringVar(&server, "server-url", "", "server URL to record in envslot.toml (optional)")
	cmd.Flags().StringArrayVar(&files, "file", nil, "mapping local/path=remote-name (repeatable)")
	return cmd
}

func ensureGitignore(mappings []config.Mapping) ([]string, error) {
	existing, err := os.ReadFile(".gitignore")
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	have := map[string]bool{}
	for _, l := range strings.Split(string(existing), "\n") {
		have[strings.TrimSpace(l)] = true
	}
	var add []string
	for _, m := range mappings {
		p := "/" + strings.TrimPrefix(m.Path, "./")
		if !have[p] && !have[m.Path] && !have[strings.TrimPrefix(p, "/")] {
			add = append(add, p)
		}
	}
	if len(add) == 0 {
		return nil, nil
	}
	f, err := os.OpenFile(".gitignore", os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	prefix := ""
	if len(existing) > 0 && !strings.HasSuffix(string(existing), "\n") {
		prefix = "\n"
	}
	_, err = f.WriteString(prefix + "# envslot\n" + strings.Join(add, "\n") + "\n")
	return add, err
}
