package cmd

import (
	"errors"
	"fmt"
	"path/filepath"
	"strings"

	"github.com/spf13/cobra"

	"envslot/internal/config"
	"envslot/internal/mcp"
)

func initCmd() *cobra.Command {
	var server string
	var files, mcpTargets []string
	var mcpFile string
	cmd := &cobra.Command{
		Use:   "init",
		Short: "Set up envslot.toml: pick a project and the files to sync",
		Long: `Create envslot.toml in the current directory, or change which files an existing one syncs.

In a terminal, init asks which server, project and environment to use (creating them if needed, with the
project named after the git remote), scans for git-ignored and secret-looking files, lets you pick which to
sync, and offers to push them.

Run it again later to change what's synced: the same list opens with the synced files ticked. Tick a file to
start syncing it, untick one to stop. That only changes envslot.toml; local files and copies in envslot stay.

With --file or --mcp, or without a terminal, it asks nothing and writes exactly what the flags say.`,
		Example: `  envslot init
  envslot init --project acme/web --env development \
    --file .env=root.env --file apps/api/.env=api.env \
    --mcp .mcp.json=claude --mcp .codex/config.toml=codex`,
		RunE: func(cmd *cobra.Command, args []string) error {
			if repo, err := config.FindRepo("."); err == nil {
				if len(files) > 0 || len(mcpTargets) > 0 || !interactive() {
					return fmt.Errorf("%s already exists; run `envslot init` in a terminal to change which files are synced, or edit it", filepath.Join(repo.Root, config.RepoFile))
				}
				return editFiles(repo)
			}
			if len(files) == 0 && len(mcpTargets) == 0 && interactive() {
				return initInteractive(server)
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
			for _, t := range mcpTargets {
				path, format, ok := strings.Cut(t, "=")
				if !ok || path == "" {
					return fmt.Errorf("--mcp must look like local/path=format, got %q", t)
				}
				if _, known := mcp.Lookup(format); !known {
					return fmt.Errorf("--mcp %q: unknown format %q (use %s)", t, format, strings.Join(mcp.FormatNames(), ", "))
				}
				if r.MCP == nil {
					r.MCP = &config.MCP{File: mcpFile, Targets: map[string]string{}}
				}
				r.MCP.Targets[filepath.ToSlash(path)] = format
			}
			if err := config.WriteRepo(".", r); err != nil {
				return err
			}
			fmt.Printf("Wrote %s.\n", config.RepoFile)
			ignore := []string{config.LocalFile}
			for _, m := range r.Mappings() {
				ignore = append(ignore, m.Path)
			}
			for _, t := range r.Targets() {
				ignore = append(ignore, t.Path)
			}
			added, err := ensureGitignore(".", ignore)
			if err != nil {
				return err
			}
			if len(added) > 0 {
				fmt.Printf("Added to .gitignore: %s\n", strings.Join(added, ", "))
			}
			fmt.Println("Next: `envslot pull`, or `envslot push` to upload existing files. Run `envslot init` again to change which files are synced.")
			return nil
		},
	}
	cmd.Flags().StringVar(&server, "server-url", "", "server URL to record in envslot.toml (optional)")
	cmd.Flags().StringArrayVar(&files, "file", nil, "mapping local/path=remote-name (repeatable)")
	cmd.Flags().StringArrayVar(&mcpTargets, "mcp", nil, "write MCP servers to local/path=format, format one of "+strings.Join(mcp.FormatNames(), ", ")+" (repeatable)")
	cmd.Flags().StringVar(&mcpFile, "mcp-file", "mcp", "name of the MCP servers file in envslot")
	return cmd
}
