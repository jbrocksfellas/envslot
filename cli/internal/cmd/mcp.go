package cmd

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/charmbracelet/huh"
	"github.com/spf13/cobra"

	"envslot/internal/client"
	"envslot/internal/config"
	"envslot/internal/mcp"

	"envslot/internal/syncer"
)

func mcpCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "mcp",
		Short: "Work with MCP servers stored in envslot",
		Long: `MCP servers are kept in envslot once, in a format no tool uses directly. ` + "`envslot pull`" + ` writes them
into the project config of every tool listed under [mcp] in envslot.toml, in that tool's format:
` + toolPaths() + `
Run on its own in a terminal, it lists these tools with the ones that already have a config ticked. Tick a tool to
write the same servers into its config, untick one to stop updating it (the file stays). If envslot has no servers
yet, it uploads them from the configs you already have first.`,
		Args: cobra.NoArgs,
		RunE: func(cmd *cobra.Command, args []string) error {
			if !interactive() {
				return cmd.Help()
			}
			return pickMCPTools()
		},
	}
	cmd.AddCommand(mcpImportCmd())
	return cmd
}

func toolPaths() string {
	var b strings.Builder
	for _, name := range mcp.FormatNames() {
		f, _ := mcp.Lookup(name)
		fmt.Fprintf(&b, "  %-12s %s\n", f.Label, f.Path)
	}
	return b.String()
}

func pickMCPTools() error {
	c, err := load(true, true, true)
	if err != nil {
		return err
	}
	if !serverFeatures(c.client)["mcp"] {
		return fmt.Errorf("%s doesn't support the MCP servers type yet; update the server first", c.server)
	}
	repo := c.repo
	current, base, err := remoteServers(c)
	if err != nil {
		return err
	}
	if len(current) > 0 {
		fmt.Fprintf(os.Stderr, "MCP servers in %s:%s: %s (%d)\n", c.project, c.env, strings.Join(current.Names(), ", "), len(current))
	} else {
		fmt.Fprintf(os.Stderr, "No MCP servers in %s:%s yet.\n", c.project, c.env)
	}

	var opts []huh.Option[string]
	for _, name := range mcp.FormatNames() {
		f, _ := mcp.Lookup(name)
		state := "new"
		switch {
		case repo.HasTool(name):
			state = "synced"
		case mcpFileExists(repo, f.Path):
			state = "exists"
		}
		label := fmt.Sprintf("%-12s %-24s %s", f.Label, f.Path, state)
		opts = append(opts, huh.NewOption(label, name).Selected(state != "new"))
	}
	var picked []string
	if err := ask(huh.NewMultiSelect[string]().
		Title("Which tools should get these servers?").
		Description("Ticked: tools with a config already. Space toggles, enter confirms.").
		Options(opts...).
		Value(&picked)); err != nil {
		return err
	}

	var added []config.Target
	var removed []mcp.Format
	for _, name := range mcp.FormatNames() {
		f, _ := mcp.Lookup(name)
		switch on := slices.Contains(picked, name); {
		case on && !repo.HasTool(name):
			added = append(added, config.Target{Path: f.Path, Format: f})
		case !on && repo.HasTool(name):
			removed = append(removed, f)
		}
	}
	if len(added) == 0 && len(removed) == 0 {
		fmt.Println("No changes.")
		return nil
	}

	fmt.Fprintln(os.Stderr)
	for _, t := range added {
		if mcpFileExists(repo, t.Path) {
			fmt.Fprintf(os.Stderr, "  + %s: keep %s up to date (its servers are added to envslot)\n", t.Format.Label, t.Path)
		} else {
			fmt.Fprintf(os.Stderr, "  + %s: write %s\n", t.Format.Label, t.Path)
		}
	}
	for _, f := range removed {
		fmt.Fprintf(os.Stderr, "  - %s: stop updating %s (the file stays)\n", f.Label, f.Path)
	}
	ok, err := confirm("Save this?", true)
	if err != nil {
		return err
	}
	if !ok {
		return errCancelled
	}

	for _, f := range removed {
		repo.SetTool(f.Name, false)
	}
	var addedPaths []string
	for _, t := range added {
		if _, plain := repo.Files[t.Path]; plain {
			delete(repo.Files, t.Path)
			fmt.Fprintf(os.Stderr, "%s was synced as a plain file; it now gets the MCP servers instead.\n", t.Path)
		}
		repo.SetTool(t.Format.Name, true)
		addedPaths = append(addedPaths, t.Path)
	}
	if err := saveChecked(repo); err != nil {
		return err
	}
	if err := gitignoreFor(repo, addedPaths); err != nil {
		return err
	}
	if repo.MCP == nil {
		fmt.Printf("Updated %s: no tools get MCP servers now.\n", config.RepoFile)
		return nil
	}

	c, err = load(true, true, true)
	if err != nil {
		return err
	}
	// Servers in configs that are new to envslot are merged in first, so writing the other formats loses nothing.
	for _, t := range c.repo.Targets() {
		isNew := slices.ContainsFunc(added, func(a config.Target) bool { return a.Path == t.Path })
		if (isNew || base == 0) && mcpFileExists(c.repo, t.Path) {
			if err := importMCP(c, c.repo.Abs(config.Mapping{Path: t.Path}), t.Format, &t, false, "import "+t.Path); err != nil {
				return fmt.Errorf("%s: %w", t.Path, err)
			}
		}
	}
	s, err := newSyncer(c)
	if err != nil {
		return err
	}
	results, err := s.PullMCP(false)
	if err != nil && results == nil {
		return err
	}
	if perr := printResults(results); perr != nil {
		return perr
	}
	if err != nil {
		return err
	}
	for _, r := range results {
		if r.Action == syncer.Missing {
			fmt.Println("Add servers in the web UI, then run `envslot pull`.")
			break
		}
	}
	return nil
}

func mcpFileExists(repo *config.Repo, p string) bool {
	_, err := os.Stat(filepath.Join(repo.Root, filepath.FromSlash(p)))
	return err == nil
}

func mcpImportCmd() *cobra.Command {
	var format, message string
	var replace bool
	cmd := &cobra.Command{
		Use:   "import <path>",
		Short: "Upload the MCP servers from a tool's config file",
		Long: `Read the MCP servers from a Claude, Codex, Antigravity or OpenCode config file and store them in envslot.

Servers in the file are added, or replace a server of the same name. Servers only in envslot are kept,
unless --replace is given. Settings envslot doesn't keep (like timeouts) are listed and left out.`,
		Example: `  envslot mcp import .mcp.json
  envslot mcp import ~/.codex/config.toml --replace`,
		Args: cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			c, err := load(false, true, true)
			if err != nil {
				return err
			}
			path := args[0]
			target := matchTarget(c.repo, path)
			f, err := pickFormat(format, target, path)
			if err != nil {
				return err
			}
			return importMCP(c, path, f, target, replace, message)
		},
	}
	cmd.Flags().StringVar(&format, "format", "", "format of the file: "+strings.Join(mcp.FormatNames(), ", ")+" (default: from envslot.toml or the file name)")
	cmd.Flags().BoolVar(&replace, "replace", false, "remove servers that aren't in the file")
	cmd.Flags().StringVarP(&message, "message", "m", "", "note stored with the new version")
	return cmd
}

func importMCP(c *ctx, path string, f mcp.Format, target *config.Target, replace bool, message string) error {
	name := config.MCPFile
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	local, warnings, err := f.Extract(data)
	if err != nil {
		return fmt.Errorf("%s (%s format): %w", path, f.Name, err)
	}
	for _, w := range warnings {
		fmt.Fprintln(os.Stderr, "note:", w)
	}

	current, base, err := remoteServers(c)
	if err != nil {
		return err
	}
	next := mcp.Servers{}
	if !replace {
		for n, v := range current {
			next[n] = v
		}
	}
	for n, v := range local {
		next[n] = v
	}
	summary := describeChanges(current, next)
	if base > 0 && next.Equal(current) {
		fmt.Printf("%s:%s %s is already up to date (v%d).\n", c.project, c.env, name, base)
	} else {
		if message == "" {
			message = "import " + filepath.Base(path)
		}
		res, err := c.client.PutFile(c.project, c.env, name, next.Marshal(), &base, message, "mcp")
		if client.IsStatus(err, 409) {
			return fmt.Errorf("%s changed while importing; run the import again", name)
		}
		if err != nil {
			return err
		}
		base = res.Version
		fmt.Printf("Imported into %s:%s %s v%d: %s.\n", c.project, c.env, name, base, summary)
	}
	if target != nil {
		st, err := syncer.LoadState(c.repo.Root)
		if err != nil {
			return err
		}
		s := &syncer.Syncer{Repo: c.repo, Server: c.server, Project: c.project, Env: c.env, State: st}
		if err := s.MarkImported(*target, base, local); err != nil {
			return err
		}
	}
	return nil
}

func matchTarget(repo *config.Repo, path string) *config.Target {
	if repo == nil {
		return nil
	}
	abs, err := filepath.Abs(path)
	if err != nil {
		return nil
	}
	rel, err := filepath.Rel(repo.Root, abs)
	if err != nil {
		return nil
	}
	for _, t := range repo.Targets() {
		if filepath.ToSlash(rel) == t.Path {
			return &t
		}
	}
	return nil
}

func pickFormat(flag string, target *config.Target, path string) (mcp.Format, error) {
	if flag != "" {
		f, ok := mcp.Lookup(flag)
		if !ok {
			return f, fmt.Errorf("unknown format %q (use %s)", flag, strings.Join(mcp.FormatNames(), ", "))
		}
		return f, nil
	}
	if target != nil {
		return target.Format, nil
	}
	if f, ok := mcp.Detect(path); ok {
		return f, nil
	}
	return mcp.Format{}, fmt.Errorf("can't tell the format of %s; pass --format (%s)", path, strings.Join(mcp.FormatNames(), ", "))
}

func remoteServers(c *ctx) (mcp.Servers, int, error) {
	name := config.MCPFile
	rf, err := c.client.GetFile(c.project, c.env, name, 0)
	if client.IsStatus(err, 404) {
		return mcp.Servers{}, 0, nil
	}
	if err != nil {
		return nil, 0, err
	}
	if rf.Kind != "mcp" {
		return nil, 0, fmt.Errorf("%q in %s:%s is a plain file, not MCP servers; rename or delete it in the web UI", name, c.project, c.env)
	}
	s, err := mcp.Parse(rf.Content)
	return s, rf.Version, err
}

func describeChanges(before, after mcp.Servers) string {
	var added, changed, removed []string
	for _, n := range after.Names() {
		old, ok := before[n]
		switch {
		case !ok:
			added = append(added, n)
		case !(mcp.Servers{n: old}).Equal(mcp.Servers{n: after[n]}):
			changed = append(changed, n)
		}
	}
	for _, n := range before.Names() {
		if _, ok := after[n]; !ok {
			removed = append(removed, n)
		}
	}
	var parts []string
	for _, p := range []struct {
		label string
		names []string
	}{{"added", added}, {"updated", changed}, {"removed", removed}} {
		if len(p.names) > 0 {
			parts = append(parts, p.label+" "+strings.Join(p.names, ", "))
		}
	}
	if len(parts) == 0 {
		return "no changes"
	}
	return strings.Join(parts, "; ")
}
