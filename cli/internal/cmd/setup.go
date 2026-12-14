package cmd

import (
	"cmp"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"github.com/charmbracelet/huh"
	"golang.org/x/term"

	"envslot/internal/client"
	"envslot/internal/config"
	"envslot/internal/scan"
)

var (
	errCancelled = errors.New("cancelled")
	slugRE       = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}$`)
	fileNameRE   = regexp.MustCompile(`^[A-Za-z0-9._/-]{1,200}$`)
)

// ENVSLOT_PROMPT=plain asks questions as numbered lines on stdin (for scripts and screen readers); =never disables them.
func interactive() bool {
	switch os.Getenv("ENVSLOT_PROMPT") {
	case "plain":
		return true
	case "never":
		return false
	}
	return term.IsTerminal(int(os.Stdin.Fd())) && term.IsTerminal(int(os.Stderr.Fd()))
}

type oneByteReader struct{ r io.Reader }

func (o oneByteReader) Read(p []byte) (int, error) {
	if len(p) > 1 {
		p = p[:1]
	}
	return o.r.Read(p)
}

func ask(f huh.Field) error {
	form := huh.NewForm(huh.NewGroup(f)).WithOutput(os.Stderr)
	if os.Getenv("ENVSLOT_PROMPT") == "plain" {
		form = form.WithAccessible(true).WithInput(oneByteReader{os.Stdin})
	}
	if err := form.Run(); errors.Is(err, huh.ErrUserAborted) {
		return errCancelled
	} else if err != nil {
		return err
	}
	return nil
}

func confirm(title string, def bool) (bool, error) {
	v := def
	err := ask(huh.NewConfirm().Title(title).Value(&v))
	return v, err
}

func choose[T comparable](title string, opts []huh.Option[T], v *T) error {
	return ask(huh.NewSelect[T]().Title(title).Options(opts...).Value(v))
}

func inputText(title, desc string, v *string, validate func(string) error) error {
	def := *v
	if def != "" && os.Getenv("ENVSLOT_PROMPT") == "plain" {
		title += " [" + def + "]"
	}
	err := ask(huh.NewInput().Title(title).Description(desc).Value(v).Validate(func(s string) error {
		return validate(cmp.Or(strings.TrimSpace(s), def))
	}))
	*v = cmp.Or(strings.TrimSpace(*v), def)
	return err
}

func validProjectPath(s string) error {
	parts := strings.Split(s, "/")
	if len(parts) > 2 {
		return errors.New("use group/name or just name")
	}
	for _, p := range parts {
		if !slugRE.MatchString(p) {
			return fmt.Errorf("%q: use lowercase letters, digits and -", p)
		}
	}
	return nil
}

func validSlug(s string) error {
	if !slugRE.MatchString(s) {
		return errors.New("use lowercase letters, digits and -")
	}
	return nil
}

func validFileName(s string) error {
	if !fileNameRE.MatchString(s) || strings.Contains(s, "..") || strings.HasPrefix(s, "/") || strings.HasSuffix(s, "/") {
		return errors.New("use letters, digits, . _ - /, and no '..'")
	}
	return nil
}

// serverFeatures reports optional server features; if the server can't be asked, it assumes it has them all.
func serverFeatures(c *client.Client) map[string]bool {
	var h struct{ Features []string }
	if err := c.Do("GET", "/health", nil, nil, &h); err != nil {
		return map[string]bool{"mcp": true, "personal-envs": true}
	}
	out := map[string]bool{}
	for _, f := range h.Features {
		out[f] = true
	}
	return out
}

// pickServer asks which logged-in server to use, unless one was given.
func pickServer(given string) (string, error) {
	creds, err := config.LoadCreds()
	if err != nil {
		return "", err
	}
	if given == "" {
		given = os.Getenv("ENVSLOT_SERVER")
	}
	if given == "" {
		var servers []string
		for s := range creds.Servers {
			servers = append(servers, s)
		}
		sort.Strings(servers)
		switch len(servers) {
		case 0:
			return "", errors.New("not logged in anywhere: run `envslot login <server-url>` first")
		case 1:
			given = servers[0]
		default:
			given = creds.DefaultServer
			var opts []huh.Option[string]
			for _, s := range servers {
				label := s
				if u := creds.Servers[s].Username; u != "" {
					label += "  (" + u + ")"
				}
				opts = append(opts, huh.NewOption(label, s))
			}
			if err := choose("Which server?", opts, &given); err != nil {
				return "", err
			}
		}
	}
	return config.NormalizeServer(given)
}

func connect(server string) (*ctx, error) {
	creds, err := config.LoadCreds()
	if err != nil {
		return nil, err
	}
	token := os.Getenv("ENVSLOT_TOKEN")
	user := ""
	if token == "" {
		token, user = creds.Token(server)
	}
	if token == "" {
		return nil, fmt.Errorf("not logged in to %s: run `envslot login %s`", server, server)
	}
	if user != "" {
		fmt.Fprintf(os.Stderr, "Using %s as %s\n", server, user)
	}
	return &ctx{client: client.New(server, token, "envslot-cli/"+appVersion), server: server, username: user}, nil
}

const createNew = "\x00new"

func pickProject(c *ctx, preset string) (string, error) {
	var projects []struct{ Path string }
	if err := c.client.Do("GET", "/projects", nil, nil, &projects); err != nil {
		return "", err
	}
	exists := func(p string) bool {
		for _, x := range projects {
			if x.Path == p {
				return true
			}
		}
		return false
	}
	if preset != "" {
		if exists(preset) {
			return preset, nil
		}
		return preset, createProject(c, preset)
	}

	suggest := suggestProject()
	choice := createNew
	if len(projects) > 0 {
		opts := []huh.Option[string]{huh.NewOption("+ create a new project", createNew)}
		for _, p := range projects {
			opts = append(opts, huh.NewOption(p.Path, p.Path))
			if p.Path == suggest {
				choice = p.Path
			}
		}
		if err := choose("Project", opts, &choice); err != nil {
			return "", err
		}
	}
	if choice != createNew {
		return choice, nil
	}
	project := suggest
	if err := inputText("New project", "group/name (from the git remote), or just a name", &project, validProjectPath); err != nil {
		return "", err
	}
	project = strings.TrimSpace(project)
	if exists(project) {
		return project, nil
	}
	return project, createProject(c, project)
}

func suggestProject() string {
	if g, p := scan.GitRemoteProject("."); p != "" {
		if g == "" {
			return p
		}
		return g + "/" + p
	}
	wd, _ := os.Getwd()
	return scan.Slug(filepath.Base(wd))
}

func createProject(c *ctx, path string) error {
	if err := validProjectPath(path); err != nil {
		return fmt.Errorf("project %q: %w", path, err)
	}
	ok, err := confirm(fmt.Sprintf("Create project %s on %s?", path, c.server), true)
	if err != nil {
		return err
	}
	if !ok {
		return errCancelled
	}
	group, slug, grouped := strings.Cut(path, "/")
	if !grouped {
		group, slug = "", path
	}
	if group != "" {
		var groups []struct{ Slug string }
		if err := c.client.Do("GET", "/groups", nil, nil, &groups); err != nil {
			return err
		}
		found := false
		for _, g := range groups {
			found = found || g.Slug == group
		}
		if !found {
			if err := c.client.Do("POST", "/groups", nil, map[string]string{"slug": group, "name": group}, nil); err != nil {
				return fmt.Errorf("creating group %s: %w", group, err)
			}
			fmt.Fprintf(os.Stderr, "Created group %s\n", group)
		}
	}
	if err := c.client.Do("POST", "/projects", nil, map[string]string{"slug": slug, "group": group}, nil); err != nil {
		return fmt.Errorf("creating project %s: %w", path, err)
	}
	fmt.Fprintf(os.Stderr, "Created project %s with development and production environments\n", path)
	return nil
}

// pickEnv asks which environment this person uses. config.PersonalEnv means their own one.
func pickEnv(c *ctx, project, preset string, personal bool) (string, error) {
	var envs []struct {
		Slug  string
		Owner *string
	}
	if err := c.client.Do("GET", "/envs", url.Values{"project": {project}}, nil, &envs); err != nil {
		return "", err
	}
	exists := func(e string) bool {
		for _, x := range envs {
			if x.Slug == e && x.Owner == nil {
				return true
			}
		}
		return false
	}
	env := preset
	if env == config.PersonalEnv {
		return env, nil
	}
	if env == "" {
		var opts []huh.Option[string]
		if personal {
			own := "Your own environment, private to you"
			if c.username != "" {
				own = fmt.Sprintf("Your own environment (%s), private to you", scan.Slug(c.username))
			}
			opts = append(opts, huh.NewOption(own, config.PersonalEnv))
		}
		for _, e := range envs {
			if e.Owner == nil {
				opts = append(opts, huh.NewOption(e.Slug+" (shared)", e.Slug))
			}
		}
		var info struct{ Role string }
		if err := c.client.Do("GET", "/project", url.Values{"project": {project}}, nil, &info); err != nil || info.Role == "admin" {
			opts = append(opts, huh.NewOption("+ add another shared environment, like staging", createNew))
		}
		if len(opts) == 0 {
			return "", fmt.Errorf("you have no environment in %s yet; ask a project admin for access", project)
		}
		env = createNew
		if personal {
			env = config.PersonalEnv
		} else if exists("development") {
			env = "development"
		}
		if len(opts) == 1 {
			env = opts[0].Value
		} else if err := choose("Which environment do you work in?", opts, &env); err != nil {
			return "", err
		}
		if env != createNew {
			return env, nil
		}
		env = "staging"
		if !exists("development") {
			env = "development"
		}
		if err := inputText("New shared environment", "Protected: only project admins and people you grant can use it.", &env, validSlug); err != nil {
			return "", err
		}
		if exists(env) {
			return env, nil
		}
	} else if exists(env) {
		return env, nil
	} else {
		if err := validSlug(env); err != nil {
			return "", fmt.Errorf("environment %q: %w", env, err)
		}
		ok, err := confirm(fmt.Sprintf("Create environment %s in %s?", env, project), true)
		if err != nil {
			return "", err
		}
		if !ok {
			return "", errCancelled
		}
	}
	if err := c.client.Do("POST", "/envs", url.Values{"project": {project}}, map[string]any{"slug": env, "name": env}, nil); err != nil {
		return "", fmt.Errorf("creating environment %s: %w", env, err)
	}
	fmt.Fprintf(os.Stderr, "Created environment %s (protected: only project admins and people you grant can use it)\n", env)
	return env, nil
}

func humanSize(n int64) string {
	switch {
	case n >= 1<<20:
		return fmt.Sprintf("%.1f MB", float64(n)/(1<<20))
	case n >= 1<<10:
		return fmt.Sprintf("%.1f KB", float64(n)/(1<<10))
	}
	return fmt.Sprintf("%d B", n)
}

// pickFiles shows the scanned files plus the ones already synced, and returns the ticked ones.
// On first setup the secret-looking files start ticked; afterwards, the synced ones do.
func pickFiles(repo *config.Repo, root string) ([]scan.Candidate, error) {
	cands, err := scan.Scan(root)
	if err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	for _, c := range cands {
		seen[c.Path] = true
	}
	if repo != nil {
		var mapped []string
		for _, m := range repo.Mappings() {
			mapped = append(mapped, m.Path)
		}
		for _, t := range repo.Targets() {
			mapped = append(mapped, t.Path)
		}
		for _, p := range mapped {
			if seen[p] {
				continue
			}
			c := scan.Candidate{Path: p, MCP: scan.MCPFormat(p)}
			if info, err := os.Stat(filepath.Join(root, filepath.FromSlash(p))); err == nil {
				c.Size = info.Size()
			}
			cands = append(cands, c)
		}
	}
	if len(cands) == 0 {
		fmt.Fprintf(os.Stderr, "No git-ignored or secret-looking files found. To sync another file, add it to [files] in %s.\n", config.RepoFile)
		return nil, nil
	}
	width := 0
	for _, c := range cands {
		width = max(width, len(c.Path))
	}
	ticked := func(c scan.Candidate) bool {
		if repo != nil {
			return repo.Mapped(c.Path)
		}
		return c.Secret && !c.Exposed
	}
	var opts []huh.Option[string]
	for _, c := range cands {
		size := "missing"
		if c.Size > 0 {
			size = humanSize(c.Size)
		}
		label := fmt.Sprintf("%-*s  %8s", width, c.Path, size)
		if repo != nil && repo.MCP != nil && repo.MCP.Targets[c.Path] != "" {
			label += "  MCP servers (" + repo.MCP.Targets[c.Path] + ")"
		} else if c.MCP != "" && (repo == nil || !repo.Mapped(c.Path)) {
			label += "  MCP servers (" + c.MCP + ")"
		}
		if c.Exposed {
			label += "  ⚠ not git-ignored"
		}
		if repo != nil && !repo.Mapped(c.Path) && c.Secret {
			label += "  new"
		}
		opts = append(opts, huh.NewOption(label, c.Path).Selected(ticked(c)))
	}
	desc := "Ticked: files that look like secrets. Space toggles, / filters, enter confirms."
	if repo != nil {
		desc = "Ticked: files synced now. Tick to start syncing, untick to stop. Space toggles, / filters, enter confirms."
	}
	var picked []string
	field := huh.NewMultiSelect[string]().
		Title("Which files should envslot sync?").
		Description(desc).
		Options(opts...).
		Value(&picked)
	if len(opts) > 12 {
		field = field.Height(16)
	}
	if err := ask(field); err != nil {
		return nil, err
	}
	want := map[string]bool{}
	for _, p := range picked {
		want[p] = true
	}
	var out []scan.Candidate
	for _, c := range cands {
		if want[c.Path] {
			out = append(out, c)
		}
	}
	return out, nil
}

// applyPicks maps the picked files into repo: MCP configs become [mcp] targets when the server supports them.
func applyPicks(repo *config.Repo, picks []scan.Candidate, mcpOK bool) {
	if repo.Files == nil {
		repo.Files = map[string]string{}
	}
	for _, p := range picks {
		if p.MCP != "" && mcpOK {
			if repo.MCP == nil {
				repo.MCP = &config.MCP{File: "mcp", Targets: map[string]string{}}
			}
			repo.MCP.Targets[p.Path] = p.MCP
			continue
		}
		if p.MCP != "" {
			fmt.Fprintf(os.Stderr, "note: this server doesn't support the MCP servers type yet; syncing %s as a plain file\n", p.Path)
		}
		repo.Files[p.Path] = scan.FileName(p.Path)
	}
}

func describePlan(repo *config.Repo, paths []string) string {
	var b strings.Builder
	width := 0
	for _, p := range paths {
		width = max(width, len(p))
	}
	for _, p := range paths {
		if name, ok := repo.Files[p]; ok {
			fmt.Fprintf(&b, "  %-*s  →  %s\n", width, p, name)
		} else if repo.MCP != nil && repo.MCP.Targets[p] != "" {
			fmt.Fprintf(&b, "  %-*s  →  MCP servers %q, written in %s format\n", width, p, repo.MCP.File, repo.MCP.Targets[p])
		}
	}
	return b.String()
}

// confirmPlan shows what will be synced and lets the user rename files before saving.
func confirmPlan(repo *config.Repo, paths []string, title string, removed []string) error {
	for {
		fmt.Fprintln(os.Stderr)
		if len(paths) > 0 {
			fmt.Fprintf(os.Stderr, "%s\n%s", title, describePlan(repo, paths))
		}
		if len(removed) > 0 {
			fmt.Fprintf(os.Stderr, "Stop syncing (the local files and the copies in envslot are kept):\n  %s\n", strings.Join(removed, "\n  "))
		}
		fmt.Fprintln(os.Stderr)
		opts := []huh.Option[string]{huh.NewOption("Yes, save "+config.RepoFile, "ok")}
		for _, p := range paths {
			if _, ok := repo.Files[p]; ok {
				opts = append(opts, huh.NewOption("Rename files in envslot first", "rename"))
				break
			}
		}
		opts = append(opts, huh.NewOption("Cancel", "cancel"))
		choice := "ok"
		err := choose("Save this?", opts, &choice)
		if err != nil {
			return err
		}
		switch choice {
		case "ok":
			return nil
		case "cancel":
			return errCancelled
		}
		for _, p := range paths {
			name, ok := repo.Files[p]
			if !ok {
				continue
			}
			if err := inputText("Name in envslot for "+p, "", &name, validFileName); err != nil {
				return err
			}
			repo.Files[p] = strings.TrimSpace(name)
		}
	}
}

// pushPaths uploads the given repo paths: plain files with push, MCP configs with an import.
func pushPaths(paths []string) error {
	c, err := load(true, true, true)
	if err != nil {
		return err
	}
	only := map[string]bool{}
	var targets []config.Target
	for _, p := range paths {
		if c.repo.MCP != nil && c.repo.MCP.Targets[p] != "" {
			for _, t := range c.repo.Targets() {
				if t.Path == p {
					targets = append(targets, t)
				}
			}
		} else {
			only[p] = true
		}
	}
	var failed error
	if len(only) > 0 {
		s, err := newSyncer(c)
		if err != nil {
			return err
		}
		fmt.Fprintf(os.Stderr, "Pushing to %s:%s on %s\n", c.project, c.env, c.server)
		results, err := s.Push(only, false, "")
		if err != nil && results == nil {
			return err
		}
		if perr := printResults(results); perr != nil {
			failed = perr
		}
	}
	for _, t := range targets {
		if _, err := os.Stat(c.repo.Abs(config.Mapping{Path: t.Path})); err != nil {
			continue
		}
		if err := importMCP(c, c.repo.Abs(config.Mapping{Path: t.Path}), t.Format, &t, "", false, "import "+t.Path); err != nil {
			fmt.Fprintf(os.Stderr, "%s: %v\n", t.Path, err)
			failed = err
		}
	}
	if len(targets) > 1 && failed == nil {
		fmt.Println("Run `envslot pull` to write the combined MCP servers into every MCP config.")
	}
	return failed
}

func offerPush(paths []string) error {
	if len(paths) == 0 {
		return nil
	}
	if interactive() {
		ok, err := confirm("Push them to envslot now?", true)
		if err != nil || !ok {
			if err == nil {
				fmt.Println("Run `envslot push` when you're ready.")
			}
			return err
		}
		return pushPaths(paths)
	}
	fmt.Println("Next: `envslot push` to upload them (MCP configs: `envslot mcp import <path>`).")
	return nil
}

// ensureGitignore adds paths git doesn't already ignore to root/.gitignore, and warns about ones git already tracks.
func ensureGitignore(root string, paths []string) ([]string, error) {
	gi := filepath.Join(root, ".gitignore")
	existing, err := os.ReadFile(gi)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	have := map[string]bool{}
	for _, l := range strings.Split(string(existing), "\n") {
		have[strings.TrimSpace(l)] = true
	}
	var add []string
	for _, p := range paths {
		p = strings.TrimPrefix(p, "./")
		if gitIgnores(root, p) {
			continue
		}
		if gitTracks(root, p) {
			fmt.Fprintf(os.Stderr, "warning: git tracks %s; run `git rm --cached %s` so it stops being committed\n", p, p)
		}
		if !have["/"+p] && !have[p] {
			add = append(add, "/"+p)
		}
	}
	if len(add) == 0 {
		return nil, nil
	}
	f, err := os.OpenFile(gi, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	prefix := ""
	if len(existing) > 0 && !strings.HasSuffix(string(existing), "\n") {
		prefix = "\n"
	}
	header := "# envslot\n"
	if strings.Contains(string(existing), "# envslot\n") {
		header = ""
	}
	_, err = f.WriteString(prefix + header + strings.Join(add, "\n") + "\n")
	return add, err
}

func gitIgnores(root, p string) bool {
	cmd := exec.Command("git", "check-ignore", "-q", "--no-index", p)
	cmd.Dir = root
	return cmd.Run() == nil
}

func gitTracks(root, p string) bool {
	cmd := exec.Command("git", "ls-files", "--error-unmatch", p)
	cmd.Dir = root
	cmd.Stdout, cmd.Stderr = nil, nil
	return cmd.Run() == nil
}

func gitignoreFor(repo *config.Repo, paths []string) error {
	added, err := ensureGitignore(repo.Root, paths)
	if len(added) > 0 {
		fmt.Printf("Added to .gitignore: %s\n", strings.Join(added, ", "))
	}
	return err
}

// saveChecked writes repo and re-reads it, restoring the previous envslot.toml if the result doesn't load.
func saveChecked(repo *config.Repo) error {
	path := filepath.Join(repo.Root, config.RepoFile)
	before, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	if err := repo.Save(); err != nil {
		return err
	}
	if _, err := config.FindRepo(repo.Root); err != nil {
		_ = os.WriteFile(path, before, 0o644)
		return err
	}
	return nil
}

// unsyncedHint suggests `envslot init` when the repo has secret-looking files that aren't synced.
func unsyncedHint(repo *config.Repo) string {
	cands, err := scan.Scan(repo.Root)
	if err != nil {
		return ""
	}
	var paths []string
	for _, c := range cands {
		if c.Secret && !repo.Mapped(c.Path) {
			paths = append(paths, c.Path)
		}
	}
	if len(paths) == 0 {
		return ""
	}
	list := paths
	if len(list) > 4 {
		list = append(list[:4:4], fmt.Sprintf("and %d more", len(paths)-4))
	}
	if len(paths) == 1 {
		return fmt.Sprintf("%s looks like it holds secrets but isn't synced. Run `envslot init` to pick it.", paths[0])
	}
	return fmt.Sprintf("%d more files look like secrets but aren't synced: %s\nRun `envslot init` to pick them.", len(paths), strings.Join(list, ", "))
}

func initInteractive(serverURL string) error {
	server, err := pickServer(cmp.Or(serverURL, flagServer))
	if err != nil {
		return err
	}
	c, err := connect(server)
	if err != nil {
		return err
	}
	features := serverFeatures(c.client)
	project, err := pickProject(c, flagProject)
	if err != nil {
		return err
	}
	env, err := pickEnv(c, project, flagEnv, features["personal-envs"])
	if err != nil {
		return err
	}
	wd, err := os.Getwd()
	if err != nil {
		return err
	}
	// The shared file leaves env unset so everyone pulls their own environment; a shared one is only this person's choice.
	repo := &config.Repo{Root: wd, Server: server, Project: project, Files: map[string]string{}}
	where := fmt.Sprintf("%s on %s, into your own environment", project, server)
	if !features["personal-envs"] {
		repo.Env = env
		where = fmt.Sprintf("%s:%s on %s", project, env, server)
	} else if env != config.PersonalEnv {
		where = fmt.Sprintf("%s:%s on %s", project, env, server)
	}
	picks, err := pickFiles(nil, wd)
	if err != nil {
		return err
	}
	applyPicks(repo, picks, features["mcp"])
	var paths []string
	for _, p := range picks {
		paths = append(paths, p.Path)
	}
	if len(paths) > 0 {
		if err := confirmPlan(repo, paths, "envslot.toml will sync "+where+":", nil); err != nil {
			return err
		}
	}
	if err := config.WriteRepo(wd, repo); err != nil {
		return err
	}
	fmt.Printf("Wrote %s for %s.\n", config.RepoFile, project)
	if features["personal-envs"] {
		fmt.Println("It leaves the environment unset, so everyone who pulls gets their own environment.")
		if env != config.PersonalEnv {
			if err := writeLocalEnv(wd, env); err != nil {
				return err
			}
		}
	}
	if err := gitignoreFor(repo, append([]string{config.LocalFile}, paths...)); err != nil {
		return err
	}
	if len(paths) == 0 {
		fmt.Println("Pick files later by running `envslot init` again.")
		return nil
	}
	return offerPush(paths)
}

func writeLocalEnv(dir, env string) error {
	path := filepath.Join(dir, config.LocalFile)
	if _, err := os.Stat(path); err == nil {
		fmt.Printf("You chose %s: set env = %q in %s to use it by default (it already exists, so I left it alone).\n", env, env, config.LocalFile)
		return nil
	}
	if err := os.WriteFile(path, []byte(fmt.Sprintf("# Only for you (git-ignored): use this environment instead of your own.\nenv = %q\n", env)), 0o644); err != nil {
		return err
	}
	fmt.Printf("You'll use %s: it's set in %s, which only applies to you.\n", env, config.LocalFile)
	return nil
}

// editFiles reopens the file checklist for an existing envslot.toml: ticking starts syncing a file, unticking stops.
func editFiles(repo *config.Repo) error {
	fmt.Fprintf(os.Stderr, "%s syncs %s. Pick the files to sync.\n", config.RepoFile, repo.Project)
	picks, err := pickFiles(repo, repo.Root)
	if err != nil {
		return err
	}
	want := map[string]bool{}
	var added []scan.Candidate
	var addedPaths []string
	for _, p := range picks {
		want[p.Path] = true
		if !repo.Mapped(p.Path) {
			added = append(added, p)
			addedPaths = append(addedPaths, p.Path)
		}
	}
	var removed []string
	for _, m := range repo.Mappings() {
		if !want[m.Path] {
			removed = append(removed, m.Path)
		}
	}
	for _, t := range repo.Targets() {
		if !want[t.Path] {
			removed = append(removed, t.Path)
		}
	}
	if len(added) == 0 && len(removed) == 0 {
		fmt.Println("No changes.")
		return nil
	}
	if len(added) > 0 {
		mcpOK := true
		if c, err := load(true, true, false); err == nil {
			mcpOK = serverFeatures(c.client)["mcp"]
		}
		applyPicks(repo, added, mcpOK)
	}
	for _, p := range removed {
		repo.Remove(p)
	}
	if err := confirmPlan(repo, addedPaths, "Start syncing:", removed); err != nil {
		return err
	}
	if err := saveChecked(repo); err != nil {
		return err
	}
	fmt.Printf("Updated %s.\n", config.RepoFile)
	if err := gitignoreFor(repo, addedPaths); err != nil {
		return err
	}
	return offerPush(addedPaths)
}
