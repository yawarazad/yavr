#!/bin/sh
# Install or update YAVR on Linux and macOS.
#   curl -fsSL https://yawarazad.github.io/yavr/install.sh | sh
# Remove it again with
#   curl -fsSL https://yawarazad.github.io/yavr/install.sh | sh -s -- --uninstall
# Everything goes into ~/.yavr and needs no administrator. YAVR_HOME chooses
# another folder. --no-path leaves the settings of your shell alone.
set -eu

# The whole script is one function, so a broken download runs nothing.
main() {
  version=0.1.0-alpha.23
  site=${YAVR_SITE:-https://yawarazad.github.io/yavr}
  home=${YAVR_HOME:-$HOME/.yavr}
  change_path=yes remove=no
  for word in "$@"; do
    case $word in
      --no-path) change_path=no ;;
      --uninstall) remove=yes ;;
      *) fail "Unknown option $word. Use --no-path or --uninstall." ;;
    esac
  done
  case $home in
    /*) ;;
    *) fail "YAVR_HOME must be a full path." ;;
  esac
  case $home in
    *[\"\$\`\\:]*) fail "YAVR_HOME holds a character that a shell would misread." ;;
  esac
  # Only a folder that this script made is ever replaced or removed.
  if [ -e "$home" ] && [ ! -e "$home/.installed-by-yavr" ]; then
    [ -d "$home" ] && [ -z "$(ls -A "$home")" ] ||
      fail "$home holds something else. Move it away or set YAVR_HOME."
  fi
  settings
  if [ $remove = yes ]; then uninstall; else install; fi
}

fail() {
  echo "YAVR: $*" >&2
  exit 1
}

# The file that the shell reads when it starts.
settings() {
  line="export PATH=\"$home/bin:\$PATH\" # YAVR"
  case ${SHELL:-} in
    */zsh) file=${ZDOTDIR:-$HOME}/.zshrc ;;
    */fish)
      file=${XDG_CONFIG_HOME:-$HOME/.config}/fish/conf.d/yavr.fish
      line="set -gx PATH \"$home/bin\" \$PATH # YAVR"
      ;;
    */bash)
      file=$HOME/.bashrc
      # Terminals on macOS start bash as a login shell.
      if [ "$(uname -s)" = Darwin ]; then
        file=$HOME/.bash_profile
        [ -e "$file" ] || [ ! -e "$HOME/.profile" ] || file=$HOME/.profile
      fi
      ;;
    *) file=$HOME/.profile ;;
  esac
}

uninstall() {
  [ -d "$home" ] || fail "There is no YAVR in $home."
  rm -rf "$home"
  if [ -f "$file" ] && grep -Fqx "$line" "$file"; then
    # Write into the same file, because it may be a link.
    rest=$(grep -Fvx "$line" "$file" || true; echo .)
    printf %s "${rest%.}" >"$file"
  fi
  echo "Removed YAVR from $home. Your programs and saved data are untouched."
}

install() {
  case $(uname -s) in
    Linux) system=linux ;;
    Darwin) system=macos ;;
    *) fail "Use the Windows command from $site/platforms.html" ;;
  esac
  case $(uname -m) in
    x86_64 | amd64) chip=x86_64 ;;
    arm64 | aarch64) chip=aarch64 ;;
    *) fail "There is no download for $(uname -m) yet. Build it from source: $site/platforms.html#source" ;;
  esac
  # A terminal that emulates Intel on Apple silicon says x86_64.
  if [ $system = macos ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; then
    chip=aarch64
  fi
  name=yavr-$version-$system-$chip
  command -v tar >/dev/null || fail "Install tar first."
  if [ $system = linux ] && ! command -v xz >/dev/null; then
    fail "Install xz first. The package is called xz-utils on Debian and Ubuntu, and xz on most others."
  fi

  mkdir -p "$(dirname "$home")"
  # Beside the final place, so that the last step is only a change of names.
  work=$(mktemp -d "$home-new.XXXXXX")
  trap 'rm -rf "$work"' EXIT
  trap 'exit 1' HUP INT TERM
  echo "Downloading YAVR $version for $system $chip"
  get "$name.tar.xz"
  get "$name.tar.xz.sha256"
  (cd "$work" && if command -v sha256sum >/dev/null; then
    sha256sum -c "$name.tar.xz.sha256"
  else
    shasum -a 256 -c "$name.tar.xz.sha256"
  fi) >/dev/null 2>&1 || fail "The download is damaged. Try again."
  tar -xf "$work/$name.tar.xz" -C "$work"
  mkdir "$work/yavr" "$work/yavr/bin"
  mv "$work/$name/yavr" "$work/yavr/bin/yavr"
  mv "$work/$name" "$work/yavr/examples"
  echo "$version" >"$work/yavr/.installed-by-yavr"
  # Try it before touching what is there.
  found=$("$work/yavr/bin/yavr" --version 2>&1) || found="It says: $found"
  [ "$found" = "$version" ] ||
    fail "This computer cannot run the download. $found
Build it from source instead: $site/platforms.html#source"

  if [ -e "$home" ]; then mv "$home" "$work/old"; fi
  if ! mv "$work/yavr" "$home"; then
    [ ! -e "$work/old" ] || mv "$work/old" "$home"
    fail "Cannot write $home"
  fi

  echo "Installed YAVR in $home"
  first=
  case :$PATH: in
    *":$home/bin:"*) ;;
    *)
      if [ $change_path = yes ]; then
        mkdir -p "$(dirname "$file")"
        if ! grep -Fqx "$line" "$file" 2>/dev/null; then
          # Do not join a last line that has no end.
          if [ -s "$file" ] && [ -n "$(tail -c 1 "$file")" ]; then echo >>"$file"; fi
          echo "$line" >>"$file"
        fi
        echo "New terminals find yavr. For this one, run"
      else
        echo "To find yavr from every folder, run"
      fi
      first="  export PATH=\"$home/bin:\$PATH\""
      case ${SHELL:-} in */fish) first="  set -gx PATH \"$home/bin\" \$PATH" ;; esac
      echo
      echo "$first"
      ;;
  esac
  other=$(command -v yavr 2>/dev/null || true)
  if [ -n "$other" ] && [ "$other" != "$home/bin/yavr" ]; then
    echo
    echo "Another yavr is in $other and may be found first."
  fi
  echo
  echo "Then try"
  echo
  echo "  yavr new hello"
  echo "  yavr hello/main.yavr"
  echo
  echo "Examples are in $home/examples and the guide is at $site/docs.html"
}

get() {
  if command -v curl >/dev/null; then
    curl -fsSL --retry 2 -o "$work/$1" "$site/downloads/$1"
  elif command -v wget >/dev/null; then
    wget -q -O "$work/$1" "$site/downloads/$1"
  else
    fail "Install curl or wget first."
  fi || fail "Cannot download $site/downloads/$1"
}

main "$@"
