package main

import (
	"os"

	"envslot/internal/cmd"
)

var version = "dev"

func main() {
	os.Exit(cmd.Execute(version))
}
