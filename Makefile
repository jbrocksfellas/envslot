VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
LDFLAGS := -s -w -X main.version=$(VERSION)
PLATFORMS := linux/amd64 linux/arm64 darwin/amd64 darwin/arm64 windows/amd64 windows/arm64

.PHONY: cli cli-all web web-dev server-dev dev test e2e docker docs-cli docs-dev docs-build

cli:
	cd cli && go build -ldflags "$(LDFLAGS)" -o ../dist/envslot .

cli-all:
	@for p in $(PLATFORMS); do \
		os=$${p%/*}; arch=$${p#*/}; ext=""; [ $$os = windows ] && ext=.exe; \
		echo "building $$os/$$arch"; \
		(cd cli && CGO_ENABLED=0 GOOS=$$os GOARCH=$$arch go build -ldflags "$(LDFLAGS)" -o ../dist/envslot-$$os-$$arch$$ext .) || exit 1; \
	done

web:
	cd web && bun install --frozen-lockfile && bun run build

web-dev:
	cd web && bun run dev

server-dev:
	cd server && ENVSLOT_SETUP_TOKEN=dev-setup bun --watch src/bun.ts

dev:
	@$(MAKE) -j2 server-dev web-dev

test:
	cd server && bun test && bunx tsc --noEmit
	cd web && bunx tsc -b
	cd cli && go vet ./... && go test ./...

e2e:
	./scripts/e2e.sh

docker:
	docker build -f server/Dockerfile -t envslot:latest .

docs-cli:
	cd cli && go run ./tools/gendocs ../docs/src/content/docs/reference/cli

docs-dev: docs-cli
	cd docs && npm run dev

docs-build: docs-cli
	cd docs && npm run build

-include local.mk
