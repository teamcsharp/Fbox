#!/usr/bin/env sh
# FM1box launcher for Linux (x64 / ARM64, e.g. DGX Spark) and macOS.
#
#   ./fbox.sh            launch FM1box (uses a packaged build if present, otherwise builds from source)
#   ./fbox.sh --build    force a rebuild from source, then launch
#   ./fbox.sh --package  build distributable packages for this machine into system/distribution/artifacts
#   ./fbox.sh --doctor   print what the launcher found and exit
#
# Everything else lives in system/ (source, builds) and docs/.
set -eu

ROOT="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
SYSTEM="$ROOT/system"
DESKTOP="$SYSTEM/apps/desktop"
ARTIFACTS="$SYSTEM/distribution/artifacts"

OS="$(uname -s)"
case "$(uname -m)" in
  x86_64|amd64) ARCH="x64" ;;
  aarch64|arm64) ARCH="arm64" ;;
  *) ARCH="$(uname -m)" ;;
esac

say() { printf '%s\n' "fbox: $*"; }
die() { printf '%s\n' "fbox: error: $*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

linux_sandbox_check() {
  # Chromium's sandbox needs either unprivileged user namespaces or a root-owned SUID chrome-sandbox.
  # Ubuntu 24.04+ restricts user namespaces through AppArmor; FM1box never silently runs unsandboxed.
  APPDIR="$(dirname "$1")"; SB="$APPDIR/chrome-sandbox"
  restricted="$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || echo 0)"
  if [ "$restricted" = "1" ] && [ -f "$SB" ] && ! { [ "$(stat -c %u "$SB" 2>/dev/null)" = "0" ] && [ -u "$SB" ]; }; then
    printf '%s\n' "fbox: this system restricts the sandbox FM1box uses (Ubuntu 24.04 or later)." \
      "fbox: run this once, then start FM1box again:" \
      "  sudo chown root:root '$SB' && sudo chmod 4755 '$SB'" >&2
    exit 3
  fi
}

find_packaged() {
  # Prints the path of a runnable packaged build for this OS/arch, if any.
  case "$OS" in
    Linux)
      if [ "$ARCH" = "x64" ]; then UNPACKED="$ARTIFACTS/linux-unpacked/fbox"; else UNPACKED="$ARTIFACTS/linux-$ARCH-unpacked/fbox"; fi
      if [ -x "$UNPACKED" ]; then printf '%s\n' "$UNPACKED"; return 0; fi
      for f in "$ARTIFACTS"/FM1box-*-linux-"$ARCH".AppImage "$ARTIFACTS"/FM1box-*-linux-"$(uname -m)".AppImage; do
        if [ -f "$f" ]; then chmod +x "$f" 2>/dev/null || true; printf '%s\n' "$f"; return 0; fi
      done
      ;;
    Darwin)
      for d in "$ARTIFACTS/mac-$ARCH/FM1box.app" "$ARTIFACTS/mac/FM1box.app" "$ARTIFACTS/mac-universal/FM1box.app"; do
        if [ -x "$d/Contents/MacOS/FM1box" ]; then printf '%s\n' "$d/Contents/MacOS/FM1box"; return 0; fi
      done
      ;;
  esac
  return 1
}

need_toolchain() {
  have node || die "Node.js 22.12+ is required to build from source (https://nodejs.org). No packaged build was found in $ARTIFACTS."
  NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
  [ "$NODE_MAJOR" -ge 22 ] || die "Node.js 22.12+ is required (found $(node -v))."
  if ! have pnpm; then
    if have corepack; then say "enabling pnpm through corepack"; corepack enable pnpm >/dev/null 2>&1 || true; fi
  fi
  have pnpm || die "pnpm is required to build from source: run 'corepack enable pnpm' or 'npm install -g pnpm'."
}

build_from_source() {
  need_toolchain
  say "installing dependencies (first run downloads Electron)"
  (cd "$SYSTEM" && pnpm install --frozen-lockfile 2>/dev/null || (cd "$SYSTEM" && pnpm install))
  say "building"
  (cd "$SYSTEM" && pnpm build)
}

run_from_source() {
  [ -f "$DESKTOP/out/main/index.js" ] || build_from_source
  need_toolchain
  # Chromium's SUID sandbox helper is not set up in a source checkout on some distros; fall back to the
  # user-namespace sandbox automatically handled by Electron. The renderer sandbox itself stays enabled.
  cd "$DESKTOP"
  exec pnpm exec electron . "$@"
}

MODE="run"
case "${1:-}" in
  --build) MODE="build"; shift ;;
  --package) MODE="package"; shift ;;
  --doctor) MODE="doctor"; shift ;;
  -h|--help) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
esac

case "$OS" in
  Linux|Darwin) ;;
  *) die "this launcher supports Linux and macOS. On Windows run fbox.exe." ;;
esac

case "$MODE" in
  doctor)
    say "os=$OS arch=$ARCH root=$ROOT"
    if P="$(find_packaged)"; then say "packaged build: $P"; else say "packaged build: none"; fi
    if [ -f "$DESKTOP/out/main/index.js" ]; then say "source build: present"; else say "source build: not built"; fi
    if have node; then say "node: $(node -v)"; else say "node: missing"; fi
    if have pnpm; then say "pnpm: $(pnpm -v)"; else say "pnpm: missing"; fi
    exit 0
    ;;
  package)
    build_from_source
    cd "$DESKTOP"
    if [ "$OS" = "Darwin" ]; then exec pnpm exec electron-builder --mac --"$ARCH" --config electron-builder.yml
    else exec pnpm exec electron-builder --linux --"$ARCH" --config electron-builder.yml; fi
    ;;
  build)
    build_from_source
    run_from_source "$@"
    ;;
  run)
    if P="$(find_packaged)"; then [ "$OS" = "Linux" ] && linux_sandbox_check "$P"; exec "$P" "$@"; fi
    say "no packaged build for $OS/$ARCH found; running from source"
    run_from_source "$@"
    ;;
esac
