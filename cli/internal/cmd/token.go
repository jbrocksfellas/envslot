package cmd

import (
	"errors"
	"fmt"
	"net/url"
	"os"
	"slices"
	"strings"

	"github.com/charmbracelet/huh"
	"github.com/spf13/cobra"

	"envslot/internal/config"
)

func tokenCreateCmd() *cobra.Command {
	var role string
	var ttl int
	var everyProject bool
	cmd := &cobra.Command{
		Use:   "create [name]",
		Short: "Create a machine token (default: your own environment)",
		Long: "Create a machine token for servers, CI and agents.\n\n" +
			"It reaches your own personal environment unless you pass --env, so it never reaches\n" +
			"development, production or anyone else's environment by accident. Choose one project\n" +
			"with --project, or every project (including ones created later) with --all-projects.\n" +
			"In a terminal, anything you leave out is asked for. A token never gets more access than you have.",
		Example: "  envslot token create                                  # asks for everything\n" +
			"  envslot token create laptop-agent --all-projects --role write\n" +
			"  envslot token create prod-vm-1 -p acme/web -e production --role read\n" +
			"  envslot token create ci --all-projects -e development",
		Args: cobra.MaximumNArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			if everyProject && flagProject != "" {
				return errors.New("use either --project or --all-projects, not both")
			}
			c, err := load(false, false, false)
			if err != nil {
				return err
			}
			prompting := interactive()

			name := ""
			if len(args) == 1 {
				name = args[0]
			}
			if name == "" {
				if !prompting {
					return errors.New("name the token: envslot token create <name>")
				}
				name, _ = os.Hostname()
				if err := inputText("Token name", "Something that tells you where it's used", &name, required); err != nil {
					return err
				}
			}

			project := flagProject
			switch {
			case everyProject:
				project = allProjects
			case project != "":
			case prompting:
				if project, err = pickTokenProject(c); err != nil {
					return err
				}
			case c.project != "":
				project = c.project
			default:
				return errors.New("choose where the token works: --all-projects, or --project group/name")
			}

			env := flagEnv
			if env == "" {
				env = config.PersonalEnv
				if prompting {
					if env, err = pickTokenEnv(c, project); err != nil {
						return err
					}
				}
			}

			if !cmd.Flags().Changed("role") && prompting {
				if err := choose("Access", []huh.Option[string]{
					huh.NewOption("Read · pull only", "read"),
					huh.NewOption("Write · pull and push", "write"),
				}, &role); err != nil {
					return err
				}
			}

			scope := tokenScope(project + ":" + env)
			if prompting {
				yes, err := confirm(fmt.Sprintf("Create %q for %s (%s)?", name, scope, role), true)
				if err != nil {
					return err
				}
				if !yes {
					return errCancelled
				}
			}

			body := map[string]any{"name": name, "project": project, "env": env, "role": role}
			if ttl > 0 {
				body["ttl_days"] = ttl
			}
			var res struct{ Token, Project, Env string }
			if err := c.client.Do("POST", "/tokens", nil, body, &res); err != nil {
				return err
			}
			if res.Project == "" {
				res.Project, res.Env = project, env
			}
			pull := fmt.Sprintf("  envslot pull --project %s --env %s", res.Project, res.Env)
			if res.Project == allProjects {
				pull = fmt.Sprintf("  export ENVSLOT_ENV=%s\n  envslot pull   # in any repo with %s", res.Env, config.RepoFile)
			}
			fmt.Printf("Machine token for %s (%s). Shown once:\n\n  %s\n\nOn the machine:\n  export ENVSLOT_SERVER=%s\n  export ENVSLOT_TOKEN=%s\n%s\n",
				tokenScope(res.Project+":"+res.Env), role, res.Token, c.server, res.Token, pull)
			return nil
		},
	}
	cmd.Flags().StringVar(&role, "role", "read", "read or write")
	cmd.Flags().IntVar(&ttl, "ttl-days", 0, "expire after N days (default: never)")
	cmd.Flags().BoolVar(&everyProject, "all-projects", false, "work in every project, including ones created later")
	return cmd
}

func required(s string) error {
	if strings.TrimSpace(s) == "" {
		return errors.New("required")
	}
	return nil
}

func pickTokenProject(c *ctx) (string, error) {
	var projects []struct{ Path string }
	if err := c.client.Do("GET", "/projects", nil, nil, &projects); err != nil {
		return "", err
	}
	choice := allProjects
	opts := []huh.Option[string]{huh.NewOption("All projects (including ones created later)", allProjects)}
	for _, p := range projects {
		label := p.Path
		if p.Path == c.project {
			label += " (this repo)"
		}
		opts = append(opts, huh.NewOption(label, p.Path))
	}
	return choice, choose("Projects", opts, &choice)
}

func pickTokenEnv(c *ctx, project string) (string, error) {
	var me struct{ Username string }
	if err := c.client.Do("GET", "/me", nil, nil, &me); err != nil {
		return "", err
	}
	projects := []string{project}
	if project == allProjects {
		var all []struct{ Path string }
		if err := c.client.Do("GET", "/projects", nil, nil, &all); err != nil {
			return "", err
		}
		projects = projects[:0]
		for _, p := range all {
			projects = append(projects, p.Path)
		}
	}
	var shared []string
	for _, p := range projects {
		var envs []struct {
			Slug  string
			Owner *string
		}
		if err := c.client.Do("GET", "/envs", url.Values{"project": {p}}, nil, &envs); err != nil {
			return "", err
		}
		for _, e := range envs {
			if e.Owner == nil && !slices.Contains(shared, e.Slug) {
				shared = append(shared, e.Slug)
			}
		}
	}
	slices.Sort(shared)
	choice := config.PersonalEnv
	opts := []huh.Option[string]{huh.NewOption(fmt.Sprintf("My own environment (%s) · never shared ones", me.Username), config.PersonalEnv)}
	for _, s := range shared {
		opts = append(opts, huh.NewOption(s, s))
	}
	return choice, choose("Environment", opts, &choice)
}
