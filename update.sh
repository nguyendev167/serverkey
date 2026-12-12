#!/bin/sh
set -eu

update_site() {
  site_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
  cd "$site_dir"

  if [ ! -f .env ]; then
    printf '%s\n' 'Create .env from .env.example and set APP_ORIGIN first.' >&2
    exit 1
  fi

  git rev-parse --show-toplevel >/dev/null
  docker compose version >/dev/null

  git pull --ff-only
  docker compose build --pull web

  if ! docker compose up -d --no-build --wait --wait-timeout 120 web; then
    docker compose ps
    docker compose logs --tail 60 web
    exit 1
  fi

  docker compose ps
  printf '%s\n' 'Key Center updated and healthy.'
}

update_site
