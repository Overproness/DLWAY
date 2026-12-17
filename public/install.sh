#!/bin/sh
# Installs DLWAY Desktop on macOS or Linux.
#
#   curl -fsSL https://dlway.org/install.sh | sh
#
# It downloads the newest release for this computer from dlway.org (which sends you on to the file on GitHub) and
# installs it the usual way for your system:
#   macOS   the app is copied into /Applications (or ~/Applications), and the quarantine flag is cleared, because the
#           app is not notarised by Apple yet
#   Linux   apt (.deb), dnf, yum or zypper (.rpm), pacman (Arch), or else the AppImage into ~/.local/bin
#
# Options, as environment variables:
#   DLWAY_FORMAT=appimage   on Linux, use the AppImage even when a package manager is found
#   DLWAY_DRY_RUN=1         print what would be done, change nothing
#
# Source: https://github.com/Overproness/DLWAY (public/install.sh). Free for non-commercial use.
set -eu

BASE="${DLWAY_BASE:-https://dlway.org}"
DRY="${DLWAY_DRY_RUN:-}"

say() { printf '%s\n' "$*"; }
fail() { printf 'dlway install: %s\n' "$*" >&2; exit 1; }
run() {
	if [ -n "$DRY" ]; then say "+ $*"; else "$@"; fi
}
need() { command -v "$1" >/dev/null 2>&1 || fail "this needs '$1', which was not found"; }

# sudo only when not already root, and only when there is one.
SUDO=""
if [ "$(id -u)" -ne 0 ]; then
	if command -v sudo >/dev/null 2>&1; then SUDO="sudo"; elif command -v doas >/dev/null 2>&1; then SUDO="doas"; fi
fi
as_root() {
	if [ -z "$SUDO" ] && [ "$(id -u)" -ne 0 ]; then fail "installing a package needs root, and neither sudo nor doas was found"; fi
	run $SUDO "$@"
}

download() { # download <id> <file>
	say "Downloading DLWAY ($1)..."
	if [ -n "$DRY" ]; then say "+ curl -fL $BASE/api/downloads/$1 -o $2"; return; fi
	curl -fL --retry 3 --progress-bar "$BASE/api/downloads/$1" -o "$2" || fail "the download failed. Try again, or download it from $BASE/download"
	[ -s "$2" ] || fail "the downloaded file is empty"
}

install_macos() {
	need hdiutil
	case "$(uname -m)" in
		arm64 | aarch64) id="mac-arm64" ;;
		x86_64) id="mac-x64" ;;
		*) fail "this Mac's processor ($(uname -m)) is not supported" ;;
	esac
	# Rosetta reports x86_64; the kernel knows the real chip.
	if [ "$id" = "mac-x64" ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = "1" ]; then id="mac-arm64"; fi

	dmg="$TMP/DLWAY.dmg"
	download "$id" "$dmg"
	dest="/Applications"
	if [ ! -w "$dest" ] && [ -z "$SUDO" ]; then dest="$HOME/Applications"; run mkdir -p "$dest"; fi

	if [ -n "$DRY" ]; then
		say "+ hdiutil attach -nobrowse -readonly $dmg"
		say "+ copy DLWAY.app to $dest"
		say "+ xattr -dr com.apple.quarantine $dest/DLWAY.app"
		return
	fi
	mount_point="$(hdiutil attach -nobrowse -readonly "$dmg" | awk -F '\t' '/\/Volumes\// { print $NF; exit }')"
	[ -n "$mount_point" ] || fail "the disk image could not be opened"
	app="$mount_point/DLWAY.app"
	[ -d "$app" ] || { hdiutil detach -quiet "$mount_point" || true; fail "DLWAY.app was not found in the disk image"; }
	if [ -w "$dest" ]; then
		rm -rf "$dest/DLWAY.app"
		ditto "$app" "$dest/DLWAY.app"
		xattr -dr com.apple.quarantine "$dest/DLWAY.app" 2>/dev/null || true
	else
		$SUDO rm -rf "$dest/DLWAY.app"
		$SUDO ditto "$app" "$dest/DLWAY.app"
		$SUDO xattr -dr com.apple.quarantine "$dest/DLWAY.app" 2>/dev/null || true
	fi
	hdiutil detach -quiet "$mount_point" || true
	say ""
	say "DLWAY is installed in $dest. Open it from Launchpad or Spotlight."
}

install_appimage() {
	file="$HOME/.local/bin/dlway"
	run mkdir -p "$HOME/.local/bin" "$HOME/.local/share/applications"
	download appimage "$TMP/DLWAY.AppImage"
	run mv -f "$TMP/DLWAY.AppImage" "$file"
	run chmod +x "$file"
	desktop="$HOME/.local/share/applications/dlway.desktop"
	if [ -n "$DRY" ]; then say "+ write $desktop"; else
		printf '[Desktop Entry]\nName=DLWAY\nComment=Machine learning IDE\nExec=%s %%U\nTerminal=false\nType=Application\nCategories=Development;IDE;\n' "$file" > "$desktop"
	fi
	say ""
	say "DLWAY is installed as $file. It updates itself."
	case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) say "Add ~/.local/bin to your PATH to start it with 'dlway'." ;; esac
	if ! ldconfig -p 2>/dev/null | grep -q libfuse.so.2; then
		say "If it does not start, install FUSE 2 (for example 'sudo apt install libfuse2'), or run it with --appimage-extract-and-run."
	fi
}

install_linux() {
	[ "$(uname -m)" = "x86_64" ] || fail "DLWAY for Linux is built for x86_64 only, and this computer is $(uname -m)"
	if [ "${DLWAY_FORMAT:-}" = "appimage" ]; then install_appimage; return; fi
	if command -v apt-get >/dev/null 2>&1 && command -v dpkg >/dev/null 2>&1; then
		download deb "$TMP/dlway.deb"
		as_root apt-get install -y "$TMP/dlway.deb"
	elif command -v dnf >/dev/null 2>&1; then
		download rpm "$TMP/dlway.rpm"
		as_root dnf install -y "$TMP/dlway.rpm"
	elif command -v yum >/dev/null 2>&1; then
		download rpm "$TMP/dlway.rpm"
		as_root yum install -y "$TMP/dlway.rpm"
	elif command -v zypper >/dev/null 2>&1; then
		download rpm "$TMP/dlway.rpm"
		as_root zypper --non-interactive install --allow-unsigned-rpm "$TMP/dlway.rpm"
	elif command -v pacman >/dev/null 2>&1; then
		download arch "$TMP/dlway.pkg.tar.zst"
		as_root pacman -U --noconfirm "$TMP/dlway.pkg.tar.zst"
	else
		install_appimage
		return
	fi
	say ""
	say "DLWAY is installed. Start it from your applications menu, or run 'dlway'."
}

main() {
	need curl
	TMP="$(mktemp -d 2>/dev/null || mktemp -d -t dlway)"
	trap 'rm -rf "$TMP"' EXIT INT TERM
	case "$(uname -s)" in
		Darwin) install_macos ;;
		Linux) install_linux ;;
		MINGW* | MSYS* | CYGWIN*) fail "on Windows, run this in PowerShell instead: irm $BASE/install.ps1 | iex" ;;
		*) fail "$(uname -s) is not supported. See $BASE/download" ;;
	esac
}

# Everything runs from main, so a download cut off halfway through runs nothing.
main "$@"
