# copy-ui-path-lite — build helpers
#
# Layout:
#   firefox/   Manifest V2 extension  (Firefox / AMO)
#   chromium/  Manifest V3 extension  (Chrome / Edge / Chromium)
#   store/     store listing assets
#   dist/      build output (gitignored)
#
# Run `make` (or `make build`) to produce both packages in dist/.

DIST          := dist
FIREFOX_DIR   := firefox
CHROMIUM_DIR  := chromium

FIREFOX_NAME  := copy-ui-path-lite-firefox
CHROMIUM_NAME := copy-ui-path-lite-chromium

FIREFOX_VERSION  := $(shell python3 -c "import json;print(json.load(open('$(FIREFOX_DIR)/manifest.json'))['version'])" 2>/dev/null)
CHROMIUM_VERSION := $(shell python3 -c "import json;print(json.load(open('$(CHROMIUM_DIR)/manifest.json'))['version'])" 2>/dev/null)

ZIP_EXCLUDES := -x "*.git*" -x "*.DS_Store" -x "*.md"

.PHONY: all build check-versions check-devtools-sync ui ui-check themes sync firefox chromium chrome clean lint run-firefox test test-unit test-firefox test-deps version help

all: build

## build both packages (renders the UI template first)
build: check-versions check-devtools-sync ui firefox chromium

THEME ?= $(shell cat themes/default.txt 2>/dev/null || echo carbon)

## ui — render templates/picker_ui.j2 + themes/$(THEME).json into firefox/picker.js
ui:
	@python3 tools/build_ui.py --theme $(THEME)

## ui-check — fail if firefox/picker.js is not the current render of the template
ui-check:
	@python3 tools/build_ui.py --theme $(THEME) --check

## themes — list available UI themes
themes:
	@echo "available themes (use: make ui THEME=<name>):"
	@for f in themes/*.json; do printf "  %-10s %s\n" "$$(basename $$f .json)" "$$(python3 -c "import json,sys;print(json.load(open('$$f'))['label'])" 2>/dev/null)"; done
	@echo "current default: $(THEME)"

## check-versions — both manifests must carry the same version (firefox/ is the source of truth)
check-versions:
	@python3 -c "import json,sys; \
	f=json.load(open('$(FIREFOX_DIR)/manifest.json'))['version']; \
	c=json.load(open('$(CHROMIUM_DIR)/manifest.json'))['version']; \
	sys.exit('VERSION MISMATCH: firefox %s != chromium %s (run: make sync)' % (f,c)) if f!=c else print('version %s (firefox == chromium)' % f)"

## check-devtools-sync — fail if the Chromium panel copies drift from firefox/
check-devtools-sync:
	@for f in devtools.html devtools.js panel.html panel.css panel.js; do \
		cmp -s $(FIREFOX_DIR)/$$f $(CHROMIUM_DIR)/$$f || { echo "OUT OF SYNC: $$f (run: make sync)"; exit 1; }; \
	done
	@echo "DevTools panel files in sync"

## sync — shared source: pull picker.js, icons and version from firefox/ into chromium/
sync:
	cp $(FIREFOX_DIR)/picker.js $(CHROMIUM_DIR)/picker.js
	@for f in devtools.html devtools.js panel.html panel.css panel.js; do cp $(FIREFOX_DIR)/$$f $(CHROMIUM_DIR)/$$f; done
	rm -rf $(CHROMIUM_DIR)/icons && cp -r $(FIREFOX_DIR)/icons $(CHROMIUM_DIR)/icons
	@python3 -c "import json; \
	p='$(CHROMIUM_DIR)/manifest.json'; m=json.load(open(p)); \
	m['version']=json.load(open('$(FIREFOX_DIR)/manifest.json'))['version']; \
	f=open(p,'w'); f.write(json.dumps(m,indent=2)+chr(10)); f.close()"
	@echo "synced picker.js + DevTools panel + icons + version: firefox/ -> chromium/"

## firefox  — build dist/copy-ui-path-lite-firefox-<version>.xpi (a zip; install via about:addons)
firefox:
	@mkdir -p $(DIST)
	@echo "Building Firefox extension v$(FIREFOX_VERSION)..."
	@cd $(FIREFOX_DIR) && zip -rq ../$(DIST)/$(FIREFOX_NAME)-$(FIREFOX_VERSION).xpi . $(ZIP_EXCLUDES)
	@echo "-> $(DIST)/$(FIREFOX_NAME)-$(FIREFOX_VERSION).xpi"

## chromium — build dist/copy-ui-path-lite-chromium-<version>.zip (unzip + Load unpacked, or upload to the store)
chromium:
	@mkdir -p $(DIST)
	@echo "Building Chromium extension v$(CHROMIUM_VERSION)..."
	@cd $(CHROMIUM_DIR) && zip -rq ../$(DIST)/$(CHROMIUM_NAME)-$(CHROMIUM_VERSION).zip . $(ZIP_EXCLUDES)
	@echo "-> $(DIST)/$(CHROMIUM_NAME)-$(CHROMIUM_VERSION).zip"

## chrome — alias for chromium
chrome: chromium

## lint — validate the Firefox build with web-ext (needs Node; runs via npx)
lint:
	npx --yes web-ext lint --source-dir $(FIREFOX_DIR)

## run-firefox — open the Firefox extension in a temporary profile (needs Node; runs via npx)
run-firefox:
	npx --yes web-ext run --source-dir $(FIREFOX_DIR)

## clean — remove build output
clean:
	rm -rf $(DIST) $(FIREFOX_DIR)/web-ext-artifacts $(CHROMIUM_DIR)/web-ext-artifacts

## version — print manifest versions
version:
	@echo "firefox  $(FIREFOX_VERSION)"
	@echo "chromium $(CHROMIUM_VERSION)"

TEST_PY := $(shell test -x .venv/bin/python && echo .venv/bin/python || echo python3)

## test-deps — install browser-test deps (selenium) into the venv
test-deps:
	@uv pip install --python $(TEST_PY) selenium

## test-unit — fast Node checks of the nav + bridge logic
test-unit:
	@node tools/test_unit.cjs

## test-firefox — real headless-Firefox checks, one test per behavior
test-firefox:
	@$(TEST_PY) tools/build_ui.py --theme $(THEME) --check
	@$(TEST_PY) tools/test_browser.py

## test — full suite: unit + real browser (also try: make test firefox)
test: test-unit test-firefox

help:
	@grep -E '^## ' $(MAKEFILE_LIST) | sed 's/## /  /'
