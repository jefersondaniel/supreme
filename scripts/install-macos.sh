#!/usr/bin/env bash
# Builds Supreme.app, installs it to ~/Applications and links the `sup`
# launcher into ~/.local/bin. Re-run to update; quit Supreme first.
set -euo pipefail

cd "$(dirname "$0")/.."
repo=$PWD

# Builds straight into ~/Applications. bundle-macos.sh replaces a previous
# install only if it is a Supreme.app bundle.
scripts/bundle-macos.sh "$HOME/Applications"
app="$HOME/Applications/Supreme.app"

config="${XDG_CONFIG_HOME:-$HOME/.config}/supreme"
mkdir -p "$config"
echo "$app/Contents/MacOS/supreme" > "$config/exe-path"

mkdir -p "$HOME/.local/bin"
ln -sf "$repo/scripts/sup" "$HOME/.local/bin/sup"

echo "installed $app"
echo "launcher  ~/.local/bin/sup -> $repo/scripts/sup"
case ":$PATH:" in
    *":$HOME/.local/bin:"*) ;;
    *) echo "note: add ~/.local/bin to your PATH" ;;
esac
