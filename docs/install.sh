#!/bin/sh
# Install or update YAVR on Linux and macOS.
#   curl -fsSL https://yavr.in/install.sh | sh
# Later, yavr update gets the newest version and yavr uninstall removes it.
# Everything goes into ~/.yavr and needs no administrator. YAVR_HOME chooses
# another folder. --no-path leaves the settings of your shell alone.
# A script cannot change the terminal that starts it. So yavr is also linked
# from a folder that this terminal already searches, if you may write there.
set -eu

# The whole script is one function, so a broken download runs nothing.
main() {
  version=0.1.0-alpha.24
  site=${YAVR_SITE:-https://yawarazad.github.io/yavr}
  home=${YAVR_HOME:-$HOME/.yavr}
  change_path=yes remove=no update=no
  for word in "$@"; do
    case $word in
      --no-path) change_path=no ;;
      --uninstall) remove=yes ;;
      --update) update=yes change_path=no ;;
      *) fail "Unknown option $word. Use --no-path, --update or --uninstall." ;;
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
  looks
  if [ $remove = yes ]; then uninstall; else install; fi
}

fail() {
  echo "${red:-}error:${off:-} $*" >&2
  exit 1
}

# Colors and a progress bar are for people, not for files and logs.
looks() {
  bold='' dim='' green='' red='' off='' mark=ok
  if [ -t 1 ] && [ -z "${NO_COLOR:-}" ] && [ "${TERM:-dumb}" != dumb ]; then
    esc=$(printf '\033')
    bold="$esc[1m" dim="$esc[2m" green="$esc[32m" red="$esc[1;31m" off="$esc[0m"
  fi
  case ${LC_ALL:-${LC_CTYPE:-${LANG:-}}} in *UTF-8* | *utf8* | *utf-8*) mark=✓ ;; esac
}

step() {
  printf '  %s%s%s %-11s %s\n' "$green" "$mark" "$off" "$1" "$2"
}

# 1234567 becomes 1.2 MB.
size() {
  awk -v n="$1" 'BEGIN { if (n < 1e6) printf "%.0f KB", n / 1e3; else printf "%.1f MB", n / 1e6 }'
}

# A path as people write it.
short() {
  case $1 in "$HOME"/*) printf '~%s' "${1#"$HOME"}" ;; *) printf %s "$1" ;; esac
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

# Folders for programs that a terminal may already search.
places() {
  printf '%s\n' "$HOME/.local/bin" "$HOME/bin" /usr/local/bin /opt/homebrew/bin
}

# Only a link to this YAVR is ever replaced or removed.
ours() {
  [ -L "$1" ] && [ "$(readlink "$1")" = "$home/bin/yavr" ]
}

link() {
  places | while IFS= read -r folder; do
    case :$PATH: in *":$folder:"*) ;; *) continue ;; esac
    if ours "$folder/yavr"; then break; fi
    if [ -e "$folder/yavr" ] || [ -L "$folder/yavr" ]; then continue; fi
    if [ -d "$folder" ] && [ -w "$folder" ] && ln -s "$home/bin/yavr" "$folder/yavr" 2>/dev/null; then break; fi
  done
}

uninstall() {
  [ -d "$home" ] || fail "There is no YAVR in $home."
  echo "${bold}Removing YAVR$off"
  echo
  places | while IFS= read -r folder; do
    if ours "$folder/yavr"; then
      rm -f "$folder/yavr"
      step Link "$(short "$folder/yavr")"
    fi
  done
  rm -rf "$home"
  step Files "$(short "$home")"
  # Any shell may have been the usual one when YAVR was installed.
  fish=${XDG_CONFIG_HOME:-$HOME/.config}/fish/conf.d/yavr.fish
  for file in "$HOME/.bashrc" "$HOME/.bash_profile" "$HOME/.profile" "${ZDOTDIR:-$HOME}/.zshrc" "$fish"; do
    line="export PATH=\"$home/bin:\$PATH\" # YAVR"
    [ "$file" != "$fish" ] || line="set -gx PATH \"$home/bin\" \$PATH # YAVR"
    [ -f "$file" ] && grep -Fqx "$line" "$file" || continue
    # Write into the same file, because it may be a link.
    rest=$(grep -Fvx "$line" "$file" || true; echo .)
    printf %s "${rest%.}" >"$file"
    if [ "$file" = "$fish" ] && [ ! -s "$file" ]; then rm -f "$file"; fi
    step PATH "$(short "$file")"
  done
  # Programs that yavr --native kept. Their names are 32 digits.
  cache=${XDG_CACHE_HOME:-$HOME/.cache}/yavr
  if [ -d "$cache" ]; then
    find "$cache" -maxdepth 1 -type f | while IFS= read -r kept; do
      printf '%s\n' "${kept##*/}" | grep -Eq '^[0-9a-f]{32}(\.new-[0-9]+)?(\.c)?$' || continue
      rm -f "$kept"
    done
    rmdir "$cache" 2>/dev/null || true
    [ -d "$cache" ] || step Cache "$(short "$cache")"
  fi
  key=${XDG_CONFIG_HOME:-$HOME/.config}/yavr/android-key.txt
  if [ -e "$key" ]; then
    echo
    echo "Kept $(short "$key"), the signing key of your apps."
    echo "Phones need it for updates. Delete it only if you share no apps."
  fi
  echo
  echo "YAVR is gone. Your programs and saved data are untouched."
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
  before=
  [ ! -e "$home" ] || before=$(cat "$home/.installed-by-yavr")
  if [ $update = yes ] && [ "$before" = "$version" ]; then
    echo "YAVR $version is the newest version."
    return
  fi
  case $before in
    '') echo "${bold}Installing YAVR $version$off" ;;
    "$version") echo "${bold}Installing YAVR $version again$off" ;;
    *) echo "${bold}Updating YAVR $before to $version$off" ;;
  esac
  echo
  step System "$system $chip"
  get "$name.tar.xz" show
  get "$name.tar.xz.sha256"
  packed=$(wc -c <"$work/$name.tar.xz")
  step Download "$name.tar.xz ($(size "$packed"))"
  (cd "$work" && if command -v sha256sum >/dev/null; then
    sha256sum -c "$name.tar.xz.sha256"
  else
    shasum -a 256 -c "$name.tar.xz.sha256"
  fi) >/dev/null 2>&1 || fail "The download is damaged. Try again."
  sum=$(cut -c 1-64 "$work/$name.tar.xz.sha256")
  step Checksum "SHA-256 $(printf %s "$sum" | cut -c 1-12)...$(printf %s "$sum" | cut -c 57-64) matches"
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
  step Test "yavr --version prints $found"

  if [ -e "$home" ]; then mv "$home" "$work/old"; fi
  if ! mv "$work/yavr" "$home"; then
    [ ! -e "$work/old" ] || mv "$work/old" "$home"
    fail "Cannot write $home"
  fi

  if [ -f "$home/examples/install.sh" ]; then mv "$home/examples/install.sh" "$home/install.sh"; fi
  step Program "$(short "$home/bin/yavr") ($(size "$(wc -c <"$home/bin/yavr")"))"
  count=$(find "$home/examples" -name '*.yavr' | wc -l | tr -d ' ')
  step Examples "$(short "$home/examples") ($count programs)"

  if [ $change_path = yes ]; then
    case :$PATH: in *":$home/bin:"*) ;; *) link ;; esac
    places | while IFS= read -r folder; do
      if ours "$folder/yavr"; then step Link "$(short "$folder/yavr")"; fi
    done
    mkdir -p "$(dirname "$file")"
    if ! grep -Fqx "$line" "$file" 2>/dev/null; then
      # Do not join a last line that has no end.
      if [ -s "$file" ] && [ -n "$(tail -c 1 "$file")" ]; then echo >>"$file"; fi
      echo "$line" >>"$file"
    fi
    step PATH "$(short "$file")"
  fi

  echo
  if [ $update = yes ]; then
    echo "${bold}YAVR is up to date.$off"
    echo
    echo "${dim}What is new  https://yavr.in/releases.html$off"
    return
  fi
  other=$(command -v yavr 2>/dev/null || true)
  if [ "$other" = "$home/bin/yavr" ] || ours "$other"; then
    echo "${bold}YAVR is ready.$off"
  else
    if [ -n "$other" ]; then
      echo "Another yavr is in $other and may be found first."
    fi
    if [ $change_path = no ]; then
      echo "To find yavr from every folder, add $home/bin to PATH."
    elif (: </dev/tty >/dev/tty) 2>/dev/null && [ -t 1 ] && [ -x "${SHELL:-}" ]; then
      fresh=yes
      echo "${bold}YAVR is ready.$off"
    else
      echo "${bold}YAVR is ready in every new terminal.$off"
    fi
  fi
  echo
  hint "yavr new hello" "Create a project"
  hint "yavr hello/main.yavr" "Run it"
  hint "yavr help" "See every command"
  echo
  echo "${dim}Guide   https://yavr.in/docs.html"
  echo "Update  yavr update"
  echo "Remove  yavr uninstall$off"
  # With no folder to link from, carry on in a new shell that finds yavr.
  if [ "${fresh:-no}" = yes ]; then
    rm -rf "$work"
    trap - EXIT HUP INT TERM
    PATH=$home/bin:$PATH
    export PATH
    exec "$SHELL" </dev/tty
  fi
}

hint() {
  printf '  %-22s %s%s%s\n' "$1" "$dim" "$2" "$off"
}

get() {
  if command -v curl >/dev/null; then
    if [ "${2:-}" = show ] && [ -t 2 ]; then
      curl -fL --progress-bar --retry 2 -o "$work/$1" "$site/downloads/$1" && printf '\033[1A\033[2K' >&2
    else
      curl -fsSL --retry 2 -o "$work/$1" "$site/downloads/$1"
    fi
  elif command -v wget >/dev/null; then
    wget -q -O "$work/$1" "$site/downloads/$1"
  else
    fail "Install curl or wget first."
  fi || fail "Cannot download $site/downloads/$1"
}

main "$@"
