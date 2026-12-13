package cmd

import (
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/spf13/cobra"

	"envslot/internal/config"
	"envslot/internal/syncer"
)

func newSyncer(c *ctx) (*syncer.Syncer, error) {
	if len(c.repo.Files) == 0 && c.repo.MCP == nil {
		return nil, fmt.Errorf("no [files] or [mcp] mappings in %s", config.RepoFile)
	}
	st, err := syncer.LoadState(c.repo.Root)
	if err != nil {
		return nil, err
	}
	return &syncer.Syncer{Client: c.client, Repo: c.repo, Server: c.server, Project: c.project, Env: c.env, State: st}, nil
}

func printResults(results []syncer.Result) error {
	bad := 0
	w := table("PATH", "FILE", "RESULT", "")
	for _, r := range results {
		switch r.Action {
		case syncer.Skipped, syncer.Conflict, syncer.Failed:
			bad++
		}
		row(w, r.Mapping.Path, r.Mapping.Name, r.Action, r.Detail)
	}
	w.Flush()
	if bad > 0 {
		return fmt.Errorf("%d of %d files need attention", bad, len(results))
	}
	return nil
}

func pullCmd() *cobra.Command {
	var force, dryRun bool
	cmd := &cobra.Command{
		Use:   "pull",
		Short: "Write the files mapped in envslot.toml from the server",
		RunE: func(cmd *cobra.Command, args []string) error {
			c, err := load(true, true, true)
			if err != nil {
				return err
			}
			s, err := newSyncer(c)
			if err != nil {
				return err
			}
			fmt.Fprintf(os.Stderr, "Pulling %s:%s from %s\n", c.project, c.env, c.server)
			results, err := s.Pull(force, dryRun)
			if err != nil && results == nil {
				return err
			}
			if perr := printResults(results); perr != nil {
				return perr
			}
			return err
		},
	}
	cmd.Flags().BoolVarP(&force, "force", "f", false, "overwrite local files even if they have unpushed changes")
	cmd.Flags().BoolVarP(&dryRun, "dry-run", "n", false, "show what would be written")
	return cmd
}

func pushCmd() *cobra.Command {
	var force bool
	var message string
	cmd := &cobra.Command{
		Use:   "push [path-or-name...]",
		Short: "Upload local changes to the server (all mapped files, or the ones given)",
		RunE: func(cmd *cobra.Command, args []string) error {
			c, err := load(true, true, true)
			if err != nil {
				return err
			}
			s, err := newSyncer(c)
			if err != nil {
				return err
			}
			only := map[string]bool{}
			for _, a := range args {
				p := strings.TrimPrefix(a, "./")
				if c.repo.MCP != nil && c.repo.MCP.Targets[p] != "" {
					return fmt.Errorf("%s is written from the MCP servers in envslot; edit them in the dashboard, or run `envslot mcp import %s`", p, p)
				}
				only[p] = true
			}
			fmt.Fprintf(os.Stderr, "Pushing to %s:%s on %s\n", c.project, c.env, c.server)
			results, err := s.Push(only, force, message)
			if err != nil && results == nil {
				return err
			}
			if len(results) == 0 && len(only) > 0 {
				return fmt.Errorf("none of %v are mapped in %s", args, config.RepoFile)
			}
			if perr := printResults(results); perr != nil {
				return perr
			}
			return err
		},
	}
	cmd.Flags().BoolVarP(&force, "force", "f", false, "overwrite the server version even if it changed since your last pull")
	cmd.Flags().StringVarP(&message, "message", "m", "", "note stored with the new version")
	return cmd
}

func statusCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "status",
		Short: "Compare local files with the server",
		RunE: func(cmd *cobra.Command, args []string) error {
			c, err := load(true, true, true)
			if err != nil {
				return err
			}
			s, err := newSyncer(c)
			if err != nil {
				return err
			}
			st, err := s.Status()
			if err != nil {
				return err
			}
			fmt.Printf("%s:%s on %s\n\n", c.project, c.env, c.server)
			w := table("PATH", "FILE", "REMOTE", "STATUS")
			for _, x := range st {
				remote := "—"
				if x.RemoteVersion > 0 {
					remote = fmt.Sprintf("v%d", x.RemoteVersion)
				}
				row(w, x.Mapping.Path, x.Mapping.Name, remote, x.Verdict)
			}
			if err := w.Flush(); err != nil {
				return err
			}
			if hint := unsyncedHint(c.repo); hint != "" {
				fmt.Printf("\n%s\n", hint)
			}
			return nil
		},
	}
}

func lsCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "ls",
		Short: "List files stored in an environment",
		RunE: func(cmd *cobra.Command, args []string) error {
			c, err := load(false, true, true)
			if err != nil {
				return err
			}
			var files []struct {
				Name      string `json:"name"`
				Kind      string `json:"kind"`
				Version   int    `json:"version"`
				Size      int    `json:"size"`
				UpdatedAt int64  `json:"updated_at"`
				UpdatedBy string `json:"updated_by"`
			}
			if err := c.client.Do("GET", "/files", queryEnv(c), nil, &files); err != nil {
				return err
			}
			w := table("NAME", "TYPE", "VERSION", "SIZE", "UPDATED", "BY")
			for _, f := range files {
				row(w, f.Name, f.Kind, fmt.Sprintf("v%d", f.Version), f.Size, fmtTime(f.UpdatedAt), f.UpdatedBy)
			}
			return w.Flush()
		},
	}
}

func catCmd() *cobra.Command {
	var version int
	cmd := &cobra.Command{
		Use:   "cat <name>",
		Short: "Print a stored file to stdout",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			c, err := load(false, true, true)
			if err != nil {
				return err
			}
			f, err := c.client.GetFile(c.project, c.env, args[0], version)
			if err != nil {
				return err
			}
			_, err = os.Stdout.Write(f.Content)
			return err
		},
	}
	cmd.Flags().IntVar(&version, "version", 0, "specific version (default: latest)")
	return cmd
}

func historyCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "history <name>",
		Short: "Show the versions of a stored file",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			c, err := load(false, true, true)
			if err != nil {
				return err
			}
			var versions []struct {
				Version   int    `json:"version"`
				Size      int    `json:"size"`
				Message   string `json:"message"`
				CreatedBy string `json:"created_by"`
				CreatedAt int64  `json:"created_at"`
			}
			q := queryEnv(c)
			q.Set("name", args[0])
			if err := c.client.Do("GET", "/history", q, nil, &versions); err != nil {
				return err
			}
			w := table("VERSION", "WHEN", "BY", "SIZE", "NOTE")
			for _, v := range versions {
				row(w, fmt.Sprintf("v%d", v.Version), fmtTime(v.CreatedAt), v.CreatedBy, v.Size, v.Message)
			}
			return w.Flush()
		},
	}
}

func fmtTime(ms int64) string {
	if ms == 0 {
		return "never"
	}
	return time.UnixMilli(ms).Local().Format("2006-01-02 15:04")
}
