#!/usr/bin/env bash
# Records the README demos (see README.md), installing an Almond kernel in a temporary directory
# and recording each demo in the JupyterLab themes of THEMES (light and dark by default).
# Extra arguments are passed to record.mjs.
#
# Environment variables:
#   ALMOND_VERSION   Almond version to install (default: 0.16.0)
#   SCALA_VERSION    Scala version of the kernel (default: 2.13.18)
#   THEMES           Space-separated JupyterLab themes to record (default: "light dark")
#   LOCAL_WIDGETS    Set to 1 to publish the local checkout into a temporary Maven repository
#                    as WIDGETS_VERSION (default: 0.1.0) instead of fetching from Maven Central
#   WIDGETS_VERSION  Version to alias LOCAL_WIDGETS under (default: 0.1.0)
#   CS               Coursier CLI binary (default: cs)
#
# Requires cs (coursier), uv, Node.js, ffmpeg, and Chrome or Chromium.
set -euo pipefail

demos_dir="$(cd "$(dirname "$0")" && pwd)"
repo_root="$(cd "$demos_dir/../.." && pwd)"

almond_version="${ALMOND_VERSION:-0.16.0}"
scala_version="${SCALA_VERSION:-2.13.18}"
widgets_version="${WIDGETS_VERSION:-0.1.0}"
local_widgets="${LOCAL_WIDGETS:-}"
cs="${CS:-cs}"
themes="${THEMES:-light dark}"

tmp_dir="$(mktemp -d)"
trap 'rm -rf "$tmp_dir"' EXIT
jupyter_dir="$tmp_dir/jupyter"
mkdir -p "$jupyter_dir"

cs_extra_args=()
kernel_extra_args=()

# Snapshot versions of Almond (either *-SNAPSHOT or timestamped snapshots like 0.15.1-20261209.*)
if [[ "$almond_version" == *-SNAPSHOT || "$almond_version" =~ -[0-9]{8}\.[0-9]{6}-[0-9]+$ ]]; then
  snapshot_repo="https://central.sonatype.com/repository/maven-snapshots/"
  cs_extra_args+=(-r "$snapshot_repo")
  kernel_extra_args+=(--extra-repository "$snapshot_repo")
fi

# Optionally publish the local checkout to a temporary Maven repository so demos referencing
# sh.almond::widgets:<widgets_version> can be recorded against unreleased local changes.
if [[ "$local_widgets" == "1" || "$local_widgets" == "true" ]]; then
  local_m2="$tmp_dir/m2"
  mkdir -p "$local_m2"

  if [[ "$scala_version" == 2.12.* ]]; then
    mill_cross="2.12.8"
    scala_bin="2.12"
  elif [[ "$scala_version" == 2.13.* ]]; then
    mill_cross="2.13.3"
    scala_bin="2.13"
  else
    mill_cross="3.3.8"
    scala_bin="3"
  fi

  mill_env=()
  if ! command -v java >/dev/null 2>&1; then
    java_home="$("$cs" java-home --jvm temurin:21)"
    mill_env=(env "JAVA_HOME=$java_home" "PATH=$java_home/bin:$PATH")
  fi

  echo "Publishing local widgets[$mill_cross] to $local_m2" >&2
  (cd "$repo_root" && "${mill_env[@]}" ./mill -i "widgets[$mill_cross].publishM2Local" --m2RepoPath "$local_m2")

  artifact_dir="$local_m2/sh/almond/widgets_${scala_bin}"
  published_dir="$(find "$artifact_dir" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  published_ver="$(basename "$published_dir")"
  if [[ "$published_ver" != "$widgets_version" ]]; then
    target_dir="$artifact_dir/$widgets_version"
    mkdir -p "$target_dir"
    for f in "$published_dir"/*; do
      base="$(basename "$f")"
      new_base="${base//$published_ver/$widgets_version}"
      if [[ "$f" == *.pom ]]; then
        sed "s|<version>$published_ver</version>|<version>$widgets_version</version>|g" "$f" > "$target_dir/$new_base"
      else
        cp "$f" "$target_dir/$new_base"
      fi
    done
  fi
  kernel_extra_args+=(--extra-repository "file://$local_m2")
fi

"$cs" launch --use-bootstrap "${cs_extra_args[@]}" "almond:$almond_version" --scala "$scala_version" -- \
  --install --force --id scala213 --display-name "Scala" \
  --output-style python \
  --use-notebook-coursier-logger \
  --jupyter-path "$jupyter_dir/kernels" \
  "${kernel_extra_args[@]}"

[ -d "$demos_dir/node_modules" ] || (cd "$demos_dir" && npm ci --no-audit --no-fund)

for theme in $themes; do
  JUPYTER_PATH="$jupyter_dir" node "$demos_dir/record.mjs" \
    --jupyter-cmd "uv run --project $demos_dir --frozen jupyter lab" \
    --kernel scala213 \
    --theme "$theme" \
    "$@"
done
