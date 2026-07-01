#!/bin/sh
set -e

# Run pending migrations against the compiled data-source before starting.
# Idempotent: TypeORM skips migrations already recorded in typeorm_migrations.
echo "[entrypoint] running database migrations..."
node ./node_modules/typeorm/cli.js migration:run -d dist/database/data-source.js

echo "[entrypoint] starting: $*"
exec "$@"
