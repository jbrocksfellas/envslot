package cmd

import (
	"errors"
	"fmt"
	"net/url"
	"os"
	"time"

	"github.com/spf13/cobra"

	"envslot/internal/browser"
	"envslot/internal/client"
	"envslot/internal/config"
	"envslot/internal/scan"
)

type loginResult struct {
	Token string `json:"token"`
	User  struct {
		Username string `json:"username"`
		IsAdmin  bool   `json:"is_admin"`
	} `json:"user"`
}

func loginCmd() *cobra.Command {
	var username string
	var withPassword, noBrowser bool
	cmd := &cobra.Command{
		Use:   "login [server-url]",
		Short: "Log in to an envslot server and store the token",
		Long: `Log in to an envslot server and store the token.

By default this opens the server's web UI in your browser, where you approve the
login. On a machine without a browser, such as over SSH, it prints a link and a
code to open on any other device instead. Use --password to type a username and
password in the terminal, for example in scripts.`,
		Args: cobra.MaximumNArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			creds, err := config.LoadCreds()
			if err != nil {
				return err
			}
			raw := flagServer
			if len(args) == 1 {
				raw = args[0]
			}
			if raw == "" {
				raw = os.Getenv("ENVSLOT_SERVER")
			}
			if raw == "" {
				if repo, err := config.FindRepo("."); err == nil {
					raw = repo.Server
				}
			}
			if raw == "" {
				raw = creds.DefaultServer
			}
			if raw == "" {
				return errors.New("usage: envslot login <server-url>")
			}
			server, err := config.NormalizeServer(raw)
			if err != nil {
				return err
			}
			c := client.New(server, "", "envslot-cli/"+appVersion)
			host, _ := os.Hostname()
			name := "cli@" + host

			var res loginResult
			if withPassword || os.Getenv("ENVSLOT_PASSWORD") != "" {
				err = passwordLogin(c, username, name, &res)
			} else {
				err = browserLogin(c, server, name, noBrowser, &res)
			}
			if err != nil {
				return err
			}
			where, err := creds.Set(server, res.User.Username, res.Token)
			if err != nil {
				return err
			}
			role := ""
			if res.User.IsAdmin {
				role = " (admin)"
			}
			fmt.Printf("Logged in to %s as %s%s. Token stored in %s.\n", server, res.User.Username, role, where)
			return nil
		},
	}
	cmd.Flags().BoolVar(&withPassword, "password", false, "log in with a username and password instead of the browser")
	cmd.Flags().StringVarP(&username, "username", "u", "", "username, with --password")
	cmd.Flags().BoolVar(&noBrowser, "no-browser", false, "print the login link instead of opening a browser")
	return cmd
}

func passwordLogin(c *client.Client, username, name string, res *loginResult) error {
	var err error
	if username == "" {
		if username, err = prompt("Username: "); err != nil {
			return err
		}
	}
	password, err := promptPassword("Password: ")
	if err != nil {
		return err
	}
	return c.Do("POST", "/login", nil, map[string]string{"username": username, "password": password, "name": name}, res)
}

func browserLogin(c *client.Client, server, name string, noBrowser bool, res *loginResult) error {
	var start struct {
		DeviceCode       string `json:"device_code"`
		UserCode         string `json:"user_code"`
		VerificationPath string `json:"verification_path"`
		ExpiresIn        int    `json:"expires_in"`
		Interval         int    `json:"interval"`
	}
	if err := c.Do("POST", "/device/start", nil, map[string]string{"name": name}, &start); err != nil {
		return err
	}
	link := server + start.VerificationPath + "?code=" + url.QueryEscape(start.UserCode)

	opened := false
	if !noBrowser && browser.Available() {
		opened = browser.Open(link) == nil
	}
	if opened {
		fmt.Fprintf(os.Stderr, "Opened your browser to approve this login. If it didn't open, visit:\n\n  %s\n\n", link)
	} else {
		fmt.Fprintf(os.Stderr, "Open this link in a browser where you can log in to envslot:\n\n  %s\n\n", link)
	}
	fmt.Fprintf(os.Stderr, "Check that it shows the code %s, then approve. Waiting… (Ctrl+C to cancel)\n", start.UserCode)

	interval := time.Duration(max(start.Interval, 1)) * time.Second
	deadline := time.Now().Add(time.Duration(start.ExpiresIn) * time.Second)
	failures := 0
	for time.Now().Before(deadline) {
		time.Sleep(interval)
		var poll struct {
			Status string `json:"status"`
			loginResult
		}
		err := c.Do("POST", "/device/poll", nil, map[string]string{"device_code": start.DeviceCode}, &poll)
		var apiErr *client.APIError
		switch {
		case errors.As(err, &apiErr):
			return err
		case err != nil:
			if failures++; failures >= 5 {
				return err
			}
		case poll.Status == "approved":
			*res = poll.loginResult
			return nil
		default:
			failures = 0
		}
	}
	return errors.New("login request expired; run `envslot login` again")
}

func logoutCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "logout",
		Short: "Revoke the stored token and forget it",
		RunE: func(cmd *cobra.Command, args []string) error {
			creds, err := config.LoadCreds()
			if err != nil {
				return err
			}
			repo, _ := config.FindRepo(".")
			server, err := resolveServer(repo, creds)
			if err != nil {
				return err
			}
			if token, _ := creds.Token(server); token != "" {
				_ = client.New(server, token, "envslot-cli/"+appVersion).Do("POST", "/logout", nil, nil, nil)
			}
			if err := creds.Remove(server); err != nil {
				return err
			}
			fmt.Println("Logged out of", server)
			return nil
		},
	}
}

func whoamiCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "whoami",
		Short: "Show the current user, server, project and environment",
		RunE: func(cmd *cobra.Command, args []string) error {
			c, err := load(false, false, false)
			if err != nil {
				return err
			}
			var me struct {
				Username string `json:"username"`
				IsAdmin  bool   `json:"is_admin"`
				Token    struct {
					Kind string `json:"kind"`
					Name string `json:"name"`
				} `json:"token"`
			}
			if err := c.client.Do("GET", "/me", nil, nil, &me); err != nil {
				return err
			}
			fmt.Printf("user:    %s", me.Username)
			if me.IsAdmin {
				fmt.Print(" (admin)")
			}
			fmt.Printf("\nserver:  %s\ntoken:   %s (%s)\n", c.server, me.Token.Name, me.Token.Kind)
			if c.project != "" {
				fmt.Printf("project: %s\n", c.project)
			}
			if c.env != "" && c.env != config.PersonalEnv {
				fmt.Printf("env:     %s\n", c.env)
			} else if c.project != "" && me.Token.Kind != "machine" {
				fmt.Printf("env:     %s (your own)\n", scan.Slug(me.Username))
			}
			if c.repo != nil {
				fmt.Printf("repo:    %s\n", c.repo.Root)
			}
			return nil
		},
	}
}
