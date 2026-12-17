package cmd

import (
	"errors"
	"fmt"
	"net/url"
	"strconv"
	"strings"

	"github.com/spf13/cobra"

	"envslot/internal/client"
	"envslot/internal/config"
)

const allProjects = "*"

func tokenScope(target string) string {
	rest, ok := strings.CutPrefix(target, allProjects+":")
	if !ok {
		return target
	}
	if rest == config.PersonalEnv {
		return "every project:your own env"
	}
	return "every project:" + rest
}

func queryEnv(c *ctx) url.Values { return client.EnvQuery(c.project, c.env) }

func api(needProject bool, fn func(c *ctx, args []string) error) func(*cobra.Command, []string) error {
	return func(cmd *cobra.Command, args []string) error {
		c, err := load(false, needProject, false)
		if err != nil {
			return err
		}
		return fn(c, args)
	}
}

func ok(format string, a ...any) error {
	fmt.Printf(format+"\n", a...)
	return nil
}

func groupCmd() *cobra.Command {
	cmd := &cobra.Command{Use: "group", Short: "Manage groups (folders of projects)"}
	var name, desc string
	create := &cobra.Command{
		Use: "create <slug>", Short: "Create a group (admin)", Args: cobra.ExactArgs(1),
		RunE: api(false, func(c *ctx, args []string) error {
			if err := c.client.Do("POST", "/groups", nil, map[string]string{"slug": args[0], "name": name, "description": desc}, nil); err != nil {
				return err
			}
			return ok("Created group %s", args[0])
		}),
	}
	create.Flags().StringVar(&name, "name", "", "display name")
	create.Flags().StringVar(&desc, "description", "", "description")
	cmd.AddCommand(
		&cobra.Command{
			Use: "ls", Short: "List groups",
			RunE: api(false, func(c *ctx, args []string) error {
				var groups []struct{ Slug, Name, Description string }
				if err := c.client.Do("GET", "/groups", nil, nil, &groups); err != nil {
					return err
				}
				w := table("SLUG", "NAME", "DESCRIPTION")
				for _, g := range groups {
					row(w, g.Slug, g.Name, g.Description)
				}
				return w.Flush()
			}),
		},
		create,
		&cobra.Command{
			Use: "rm <slug>", Short: "Delete an empty group (admin)", Args: cobra.ExactArgs(1),
			RunE: api(false, func(c *ctx, args []string) error {
				if err := c.client.Do("DELETE", "/groups/"+url.PathEscape(args[0]), nil, nil, nil); err != nil {
					return err
				}
				return ok("Deleted group %s", args[0])
			}),
		},
	)
	return cmd
}

func projectCmd() *cobra.Command {
	cmd := &cobra.Command{Use: "project", Short: "Manage projects"}
	var group string
	ls := &cobra.Command{
		Use: "ls", Short: "List projects you can access",
		RunE: api(false, func(c *ctx, args []string) error {
			var q url.Values
			if group != "" {
				q = url.Values{"group": {group}}
			}
			var projects []struct{ Path, Name, Description string }
			if err := c.client.Do("GET", "/projects", q, nil, &projects); err != nil {
				return err
			}
			w := table("PATH", "NAME", "DESCRIPTION")
			for _, p := range projects {
				row(w, p.Path, p.Name, p.Description)
			}
			return w.Flush()
		}),
	}
	ls.Flags().StringVarP(&group, "group", "g", "", "only projects in this group")

	var cGroup, cName string
	create := &cobra.Command{
		Use: "create <slug>", Short: "Create a project (admin, or group admin with --group)", Args: cobra.ExactArgs(1),
		Long: `Create a project. It starts with two protected shared environments, development and production.
To open one to everyone on the project, run ` + "`envslot env protect development`" + ` with --off. Add more with ` + "`envslot env create`" + `.`,
		RunE: api(false, func(c *ctx, args []string) error {
			var res struct{ Path string }
			if err := c.client.Do("POST", "/projects", nil, map[string]string{"slug": args[0], "group": cGroup, "name": cName}, &res); err != nil {
				return err
			}
			return ok("Created project %s with development and production environments", res.Path)
		}),
	}
	create.Flags().StringVarP(&cGroup, "group", "g", "", "group to put it in")
	create.Flags().StringVar(&cName, "name", "", "display name")

	var toGroup string
	move := &cobra.Command{
		Use: "move <project-path>", Short: "Move a project to another group (admin); --group '' to ungroup", Args: cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			if !boolFlagSet(cmd, "group") {
				return fmt.Errorf("--group is required (use --group '' to remove it from its group)")
			}
			return api(false, func(c *ctx, _ []string) error {
				var g any = toGroup
				if toGroup == "" {
					g = nil
				}
				var res struct{ Path string }
				if err := c.client.Do("PATCH", "/project", url.Values{"project": {args[0]}}, map[string]any{"group": g}, &res); err != nil {
					return err
				}
				return ok("Moved: %s → %s (update envslot.toml in its repos)", args[0], res.Path)
			})(cmd, args)
		},
	}
	move.Flags().StringVarP(&toGroup, "group", "g", "", "target group slug")

	rm := &cobra.Command{
		Use: "rm <project-path>", Short: "Delete a project with all its environments and files (admin)", Args: cobra.ExactArgs(1),
		RunE: api(false, func(c *ctx, args []string) error {
			answer, _ := prompt(fmt.Sprintf("Type %q to delete it and all its files: ", args[0]))
			if answer != args[0] {
				return fmt.Errorf("aborted")
			}
			if err := c.client.Do("DELETE", "/project", url.Values{"project": {args[0]}}, nil, nil); err != nil {
				return err
			}
			return ok("Deleted project %s", args[0])
		}),
	}
	cmd.AddCommand(ls, create, move, rm)
	return cmd
}

func envCmd() *cobra.Command {
	cmd := &cobra.Command{Use: "env", Short: "Manage environments of a project (uses --project or envslot.toml)"}
	var name, forUser, copyFrom string
	var open bool
	create := &cobra.Command{
		Use:   "create [slug]",
		Short: "Create an environment, or someone's own environment with --for",
		Long: `Create a shared environment beyond the development and production every project starts with, like staging.
New environments are protected: only project admins and people granted the environment directly can see it,
unless you pass --open to let everyone on the project use it.

With --for, create a user's own environment instead. It's named after them and only they (and server admins)
can see it. --copy-from fills it with the current files of another environment, so their first pull works.
People get their own environment automatically the first time they pull or push without an env set.`,
		Example: `  envslot env create staging
  envslot env create preview --open
  envslot env create --for sam --copy-from development`,
		Args: cobra.MaximumNArgs(1),
		RunE: api(true, func(c *ctx, args []string) error {
			if forUser != "" || copyFrom != "" {
				if len(args) > 0 || open || forUser == "" {
					return errors.New("--for takes no slug or --open; personal environments are named after the user (use --copy-from with --for)")
				}
				var res struct {
					Slug, Owner string
					Created     bool
					Copied      int
				}
				if err := c.client.Do("POST", "/envs/personal", url.Values{"project": {c.project}}, map[string]any{"user": forUser, "copy_from": copyFrom}, &res); err != nil {
					return err
				}
				if !res.Created {
					return ok("%s already has %s:%s", res.Owner, c.project, res.Slug)
				}
				extra := ""
				if copyFrom != "" {
					extra = fmt.Sprintf(", with %d files copied from %s", res.Copied, copyFrom)
				}
				return ok("Created %s:%s for %s%s. They get it by default when they pull.", c.project, res.Slug, res.Owner, extra)
			}
			if len(args) == 0 {
				return errors.New("give the environment a slug, or use --for <user>")
			}
			if err := c.client.Do("POST", "/envs", url.Values{"project": {c.project}}, map[string]any{"slug": args[0], "name": name, "protected": !open}, nil); err != nil {
				return err
			}
			if open {
				return ok("Created %s:%s, open to everyone on the project", c.project, args[0])
			}
			return ok("Created %s:%s (protected: grant access with `envslot grant <user> environment %s:%s read`)", c.project, args[0], c.project, args[0])
		}),
	}
	create.Flags().StringVar(&name, "name", "", "display name")
	create.Flags().BoolVar(&open, "open", false, "let everyone with access to the project use it")
	create.Flags().Bool("protected", true, "")
	_ = create.Flags().MarkHidden("protected")
	create.Flags().StringVar(&forUser, "for", "", "create this user's own environment")
	create.Flags().StringVar(&copyFrom, "copy-from", "", "with --for: copy the files of this environment into it")

	var off bool
	protect := &cobra.Command{
		Use: "protect <slug>", Short: "Protect an environment (only project admins and direct grants); --off opens it to the project", Args: cobra.ExactArgs(1),
		RunE: api(true, func(c *ctx, args []string) error {
			if err := c.client.Do("PATCH", "/env", url.Values{"project": {c.project}, "env": {args[0]}}, map[string]any{"protected": !off}, nil); err != nil {
				return err
			}
			return ok("%s:%s protected=%v", c.project, args[0], !off)
		}),
	}
	protect.Flags().BoolVar(&off, "off", false, "remove protection")

	cmd.AddCommand(
		&cobra.Command{
			Use: "ls", Short: "List environments you can access",
			RunE: api(true, func(c *ctx, args []string) error {
				var envs []struct {
					Slug, Name, Role string
					Protected        int
					Owner            *string
					Mine             bool
				}
				if err := c.client.Do("GET", "/envs", url.Values{"project": {c.project}}, nil, &envs); err != nil {
					return err
				}
				w := table("SLUG", "ACCESS", "YOUR ROLE")
				for _, e := range envs {
					access := "open to the project"
					switch {
					case e.Mine:
						access = "yours"
					case e.Owner != nil:
						access = "personal (" + *e.Owner + ")"
					case e.Protected == 1:
						access = "protected"
					}
					row(w, e.Slug, access, e.Role)
				}
				return w.Flush()
			}),
		},
		create, protect,
		&cobra.Command{
			Use: "rm <slug>", Short: "Delete an environment and its files (admin)", Args: cobra.ExactArgs(1),
			RunE: api(true, func(c *ctx, args []string) error {
				target := c.project + ":" + args[0]
				answer, _ := prompt(fmt.Sprintf("Type %q to delete it and all its files: ", target))
				if answer != target {
					return fmt.Errorf("aborted")
				}
				if err := c.client.Do("DELETE", "/env", url.Values{"project": {c.project}, "env": {args[0]}}, nil, nil); err != nil {
					return err
				}
				return ok("Deleted %s", target)
			}),
		},
	)
	return cmd
}

func userCmd() *cobra.Command {
	cmd := &cobra.Command{Use: "user", Short: "Manage users (admin)"}
	var admin bool
	create := &cobra.Command{
		Use: "create <username>", Short: "Create a user", Args: cobra.ExactArgs(1),
		RunE: api(false, func(c *ctx, args []string) error {
			pw, err := promptPassword("Initial password for " + args[0] + ": ")
			if err != nil {
				return err
			}
			if err := c.client.Do("POST", "/users", nil, map[string]any{"username": args[0], "password": pw, "is_admin": admin}, nil); err != nil {
				return err
			}
			return ok("Created user %s", args[0])
		}),
	}
	create.Flags().BoolVar(&admin, "admin", false, "make the user an admin")

	patch := func(use, short string, body map[string]any) *cobra.Command {
		return &cobra.Command{
			Use: use + " <username>", Short: short, Args: cobra.ExactArgs(1),
			RunE: api(false, func(c *ctx, args []string) error {
				if err := c.client.Do("PATCH", "/users/"+url.PathEscape(args[0]), nil, body, nil); err != nil {
					return err
				}
				return ok("%s: %s", args[0], use)
			}),
		}
	}

	passwd := &cobra.Command{
		Use: "passwd [username]", Short: "Change your password, or reset another user's (admin)", Args: cobra.MaximumNArgs(1),
		RunE: api(false, func(c *ctx, args []string) error {
			var me struct{ Username string }
			if err := c.client.Do("GET", "/me", nil, nil, &me); err != nil {
				return err
			}
			target := me.Username
			if len(args) == 1 {
				target = args[0]
			}
			body := map[string]any{}
			if target == me.Username {
				cur, err := promptPassword("Current password: ")
				if err != nil {
					return err
				}
				body["current_password"] = cur
			}
			pw, err := promptPassword("New password: ")
			if err != nil {
				return err
			}
			body["password"] = pw
			if err := c.client.Do("PATCH", "/users/"+url.PathEscape(target), nil, body, nil); err != nil {
				return err
			}
			return ok("Password changed for %s (their other sessions were signed out)", target)
		}),
	}

	cmd.AddCommand(
		&cobra.Command{
			Use: "ls", Short: "List users",
			RunE: api(false, func(c *ctx, args []string) error {
				var users []struct {
					Username string
					A        int `json:"is_admin"`
					D        int `json:"disabled"`
				}
				if err := c.client.Do("GET", "/users", nil, nil, &users); err != nil {
					return err
				}
				w := table("USERNAME", "ADMIN", "DISABLED")
				for _, u := range users {
					row(w, u.Username, yes(u.A), yes(u.D))
				}
				return w.Flush()
			}),
		},
		create, passwd,
		patch("disable", "Disable a user and revoke their tokens", map[string]any{"disabled": true}),
		patch("enable", "Re-enable a user", map[string]any{"disabled": false}),
		patch("promote", "Make a user admin", map[string]any{"is_admin": true}),
		patch("demote", "Remove admin rights", map[string]any{"is_admin": false}),
	)
	return cmd
}

func yes(v int) string {
	if v == 1 {
		return "yes"
	}
	return ""
}

func grantCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "grant <user> <group|project|environment> <target> <read|write|admin>",
		Short: "Give a user access (admin)",
		Long: `Give a user access to a group, project or environment (admin only).

Targets: group "acme", project "acme/web", environment "acme/web:production".
A group grant covers all its projects; a project grant covers its environments,
except protected ones, which need an environment grant.`,
		Example: "  envslot grant sam project acme/web write\n  envslot grant sam environment acme/web:production read",
		Args:    cobra.ExactArgs(4),
		RunE: api(false, func(c *ctx, args []string) error {
			body := map[string]string{"user": args[0], "scope": args[1], "target": args[2], "role": args[3]}
			if err := c.client.Do("POST", "/grants", nil, body, nil); err != nil {
				return err
			}
			return ok("Granted %s %s on %s %s", args[0], args[3], args[1], args[2])
		}),
	}
}

func revokeCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "revoke <user> <group|project|environment> <target>",
		Short: "Remove a user's access (admin)",
		Args:  cobra.ExactArgs(3),
		RunE: api(false, func(c *ctx, args []string) error {
			if err := c.client.Do("DELETE", "/grants", nil, map[string]string{"user": args[0], "scope": args[1], "target": args[2]}, nil); err != nil {
				return err
			}
			return ok("Revoked %s on %s %s", args[0], args[1], args[2])
		}),
	}
}

func grantsCmd() *cobra.Command {
	var user string
	cmd := &cobra.Command{
		Use:   "grants",
		Short: "List access grants (admin)",
		RunE: api(false, func(c *ctx, args []string) error {
			var q url.Values
			if user != "" {
				q = url.Values{"user": {user}}
			}
			var grants []struct{ Username, Scope, Target, Role string }
			if err := c.client.Do("GET", "/grants", q, nil, &grants); err != nil {
				return err
			}
			w := table("USER", "SCOPE", "TARGET", "ROLE")
			for _, g := range grants {
				row(w, g.Username, g.Scope, g.Target, g.Role)
			}
			return w.Flush()
		}),
	}
	cmd.Flags().StringVarP(&user, "user", "u", "", "only this user")
	return cmd
}

func tokenCmd() *cobra.Command {
	cmd := &cobra.Command{Use: "token", Short: "Manage your tokens (machine tokens for servers/CI)"}
	var role string
	var ttl int
	var everyProject bool
	create := &cobra.Command{
		Use:   "create <name>",
		Short: "Create a machine token for one environment, or the same environment in every project",
		Long: "Create a machine token for servers, CI and agents.\n\n" +
			"Without --all-projects it reaches one environment of one project. With --all-projects it reaches\n" +
			"the same environment in every project you can see, including projects created later.\n" +
			"--env @me means your own personal environment, so the token never reaches development,\n" +
			"production or anyone else's environment. A token never gets more access than you have.",
		Example: "  envslot token create prod-vm-1 --project acme/web --env production --role read\n" +
			"  envslot token create laptop-agent --all-projects --env @me --role write\n" +
			"  envslot token create ci --all-projects --env development",
		Args: cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			c, err := load(false, !everyProject, false)
			if err != nil {
				return err
			}
			project, env := c.project, c.env
			if everyProject {
				project, env = allProjects, flagEnv
			}
			if env == "" {
				env = config.PersonalEnv
			}
			body := map[string]any{"name": args[0], "project": project, "env": env, "role": role}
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
			scope := tokenScope(res.Project + ":" + res.Env)
			pull := fmt.Sprintf("  envslot pull --project %s --env %s", res.Project, res.Env)
			if res.Project == allProjects {
				pull = fmt.Sprintf("  export ENVSLOT_ENV=%s\n  envslot pull   # in any repo with %s", res.Env, config.RepoFile)
			}
			fmt.Printf("Machine token for %s (%s). Shown once:\n\n  %s\n\nOn the machine:\n  export ENVSLOT_SERVER=%s\n  export ENVSLOT_TOKEN=%s\n%s\n",
				scope, role, res.Token, c.server, res.Token, pull)
			return nil
		},
	}
	create.Flags().StringVar(&role, "role", "read", "read or write")
	create.Flags().IntVar(&ttl, "ttl-days", 0, "expire after N days (default: never)")
	create.Flags().BoolVar(&everyProject, "all-projects", false, "reach --env in every project instead of one (default env: @me, your own)")

	cmd.AddCommand(
		&cobra.Command{
			Use: "ls", Short: "List your tokens and sessions",
			RunE: api(false, func(c *ctx, args []string) error {
				var tokens []struct {
					ID       int
					Kind     string
					Name     string
					T        *string `json:"target"`
					R        *string `json:"role_cap"`
					LastUsed int64   `json:"last_used_at"`
					Expires  int64   `json:"expires_at"`
					Current  int
				}
				if err := c.client.Do("GET", "/tokens", nil, nil, &tokens); err != nil {
					return err
				}
				w := table("ID", "KIND", "NAME", "SCOPE", "LAST USED", "EXPIRES")
				for _, t := range tokens {
					scope := "your access"
					if t.T != nil {
						scope = tokenScope(*t.T) + " (" + *t.R + ")"
					}
					name := t.Name
					if t.Current == 1 {
						name += " (this)"
					}
					exp := "never"
					if t.Expires > 0 {
						exp = fmtTime(t.Expires)
					}
					row(w, t.ID, t.Kind, name, scope, fmtTime(t.LastUsed), exp)
				}
				return w.Flush()
			}),
		},
		create,
		&cobra.Command{
			Use: "revoke <id|name>", Short: "Revoke one of your tokens", Args: cobra.ExactArgs(1),
			RunE: api(false, func(c *ctx, args []string) error {
				id, err := strconv.Atoi(args[0])
				if err != nil {
					var tokens []struct {
						ID   int
						Name string
					}
					if err := c.client.Do("GET", "/tokens", nil, nil, &tokens); err != nil {
						return err
					}
					var ids []int
					for _, t := range tokens {
						if t.Name == args[0] {
							ids = append(ids, t.ID)
						}
					}
					switch len(ids) {
					case 0:
						return fmt.Errorf("no token named %q (see `envslot token ls`)", args[0])
					case 1:
						id = ids[0]
					default:
						return fmt.Errorf("%d tokens are named %q; revoke one by id (see `envslot token ls`)", len(ids), args[0])
					}
				}
				if err := c.client.Do("DELETE", fmt.Sprintf("/tokens/%d", id), nil, nil, nil); err != nil {
					return err
				}
				return ok("Revoked token %d", id)
			}),
		},
	)
	return cmd
}
