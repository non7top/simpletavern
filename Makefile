# Every target runs in a disposable container; nothing needs node, npm or
# electron on the host. The host uid/gid keep container-written files owned by you.
export DOCKER_UID ?= $(shell id -u)
export DOCKER_GID ?= $(shell id -g)

# Pass RUN_FLAGS=-T when there is no terminal (CI, scripts).
RUN_FLAGS ?=
COMPOSE := docker compose
RUN := $(COMPOSE) run --rm $(RUN_FLAGS)

# CI sets SERVICE=win so one image does install, checks, bundle and packaging.
SERVICE ?= dev

.PHONY: help volumes image-dev image-win install lock npm lint typecheck test check build win linux publish-win publish-linux start smoke ui storage e2e replay stop destroy

help: ## Show this help
	@grep -hE '^[a-z][a-z-]*:.*?## ' $(MAKEFILE_LIST) \
		| awk -F':.*?## ' '{printf "  \033[36m%-10s\033[0m %s\n", $$1, $$2}'

# State volume: never pruned, removed only by name. Creating it again is a no-op.
volumes: ## Create the labelled state volume
	@docker volume create --label local.repo=non7top/simpletavern --label "local.purpose=Electron userData for dev runs" --label local.lifecycle=state simpletavern_dev-home-state > /dev/null

image-dev: volumes ## Build the dev image
	$(COMPOSE) build dev

image-win: volumes ## Build the Wine cross-build image
	$(COMPOSE) build win

install: volumes ## Install dependencies into the node_modules volume
	$(RUN) $(SERVICE) npm ci

lock: volumes ## Update package-lock.json after changing package.json
	$(RUN) $(SERVICE) npm install

npm: volumes ## Run npm with ARGS="..." in the container
	$(RUN) $(SERVICE) npm $(ARGS)

lint: volumes ## Run biome
	$(RUN) $(SERVICE) npm run lint

typecheck: volumes ## Run tsc --noEmit
	$(RUN) $(SERVICE) npx tsc --noEmit

test: volumes ## Run vitest
	$(RUN) $(SERVICE) npm test

check: lint typecheck test ## Lint, type-check and test

build: volumes ## Bundle main, preload and renderer into out/
	$(RUN) $(SERVICE) npm run build

# Packages whatever is in out/, so it builds first.
win: build ## Cross-build the Windows installer into dist/ (Wine)
	$(RUN) win npx electron-builder --win --publish never

linux: build ## Build the Linux AppImage and deb into dist/
	$(RUN) win npx electron-builder --linux --publish never $(LINUX_FLAGS)

# CI only: needs GH_TOKEN in the environment, which is forwarded into the container.
publish-win: build ## Cross-build the installer and publish it to the GitHub release
	$(RUN) -e GH_TOKEN -e GITHUB_TOKEN win npx electron-builder --win --publish always

publish-linux: build ## Build the AppImage and deb and publish them to the GitHub release
	$(RUN) -e GH_TOKEN -e GITHUB_TOKEN win npx electron-builder --linux --publish always

# Always the dev service: the Wine image has no X libraries.
start: volumes ## Run the app (needs an X server on $$DISPLAY)
	$(COMPOSE) run --rm dev npm start

smoke: build ## Start the built app under Xvfb and list its web targets
	$(RUN) dev xvfb-run -a -s '-screen 0 1400x1000x24' sh scripts/smoke.sh

ui: build ## Open Settings in the built app and save a screenshot of each page in PAGES (one word each) to out/ui/
	$(RUN) dev xvfb-run -a -s '-screen 0 1400x1000x24' sh scripts/ui.sh $(PAGES)

storage: build ## Start the built app on unusable libraries (read-only, damaged, missing)
	$(RUN) dev xvfb-run -a -s '-screen 0 1400x1000x24' sh scripts/storage.sh

# Needs a model server on the host's localhost:1234. DUMP_FILE (a host path) adds an import/export round trip.
E2E_COMPOSE := $(COMPOSE) -f docker-compose.yml -f docker-compose.e2e.yml
e2e: build ## Drive the built app against a local model server
	$(E2E_COMPOSE) run --rm $(RUN_FLAGS) $(if $(DUMP_FILE),-v $(abspath $(DUMP_FILE)):/dump-input:ro -e DUMP_FILE=/dump-input) $(if $(E2E_MODEL),-e E2E_MODEL=$(E2E_MODEL)) dev xvfb-run -a -s '-screen 0 1400x1000x24' sh scripts/e2e.sh

# Replays replay/chats/*.json through the app's chat code against models of a server on the host's localhost:1234 and writes out/replay/*.md.
# REPLAY_MODELS=<id,id|all> (default: the first model listed), REPLAY_RUNS=<n>, REPLAY_CHAT=<fixture>, REPLAY_URL=<server>.
replay: volumes ## Replay a chat against local models and write a comparison report
	$(E2E_COMPOSE) run --rm $(RUN_FLAGS) $(foreach var,REPLAY_MODELS REPLAY_RUNS REPLAY_CHAT REPLAY_URL,$(if $($(var)),-e $(var)=$($(var)))) dev npx vitest run --config vitest.replay.config.mts

stop: ## Stop and remove the containers
	$(COMPOSE) down

# Removes containers, locally built images and cache volumes. The state volume stays.
destroy: ## Remove containers, built images and cache volumes
	$(COMPOSE) down -v --rmi local
