SHELL := /bin/bash
.DEFAULT_GOAL := help

ROOT := $(abspath $(dir $(lastword $(MAKEFILE_LIST))))
RELEASES := $(ROOT)/releases
ISO := $(RELEASES)/SafeguardOS-0.1.iso

.PHONY: help test check apps daemons stage iso vm verify clean

help:
	@echo "SafeguardOS 0.1 build targets"
	@echo ""
	@echo "  make test      Rust tests, web type checks, Vitest suites and shell syntax"
	@echo "  make apps      Install npm dependencies and build every Electron app"
	@echo "  make daemons   Build and stage the Rust policy services"
	@echo "  make stage     Assemble the image root filesystem in build/work/stage"
	@echo "  make iso       Stage artefacts and build releases/SafeguardOS-0.1.iso (root)"
	@echo "  make vm        Boot the built ISO in QEMU (UEFI by default)"
	@echo "  make verify    Verify the staged tree and, if present, the ISO"
	@echo "  make clean     Remove build/work (keeps node_modules and Cargo caches)"
	@echo ""
	@echo "Host requirements and troubleshooting: docs/BUILDING.md"

test:
	@export PATH="$$HOME/.cargo/bin:$$PATH"; cd "$(ROOT)" && cargo test --workspace --locked
	@cd "$(ROOT)" && npm run typecheck:web
	@cd "$(ROOT)" && npm run test:web
	@cd "$(ROOT)" && set -e; find build tests -type f -name '*.sh' -print0 | xargs -0 -n1 bash -n

check: test

stage:
	@cd "$(ROOT)" && bash build/scripts/stage.sh

daemons: stage
	@cd "$(ROOT)" && bash build/scripts/build-rust.sh

apps: stage
	@cd "$(ROOT)" && bash build/scripts/build-apps.sh

iso:
	@cd "$(ROOT)" && bash build/scripts/build-iso.sh

vm:
	@test -f "$(ISO)" || { echo "ISO missing: $(ISO). Run 'sudo make iso' first." >&2; exit 1; }
	@cd "$(ROOT)" && bash build/scripts/run-vm.sh

verify:
	@cd "$(ROOT)" && bash build/scripts/verify-stage.sh
	@if [ -f "$(ISO)" ]; then cd "$(ROOT)" && bash build/scripts/verify-iso.sh; else echo "No ISO present; staged tree verified only."; fi

clean:
	rm -rf "$(ROOT)/build/work"
