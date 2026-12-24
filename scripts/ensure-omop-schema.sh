#!/bin/sh

set -eu

: "${OMOP_DB_HOST:?OMOP_DB_HOST is required}"
: "${OMOP_DB_NAME:?OMOP_DB_NAME is required}"
: "${OMOP_DB_USER:?OMOP_DB_USER is required}"
: "${PGPASSWORD:?PGPASSWORD is required}"

# The compose service mounts the schema files at /omop; tests and local runs point OMOP_SCHEMA_DIR at ./omop/schema.
schema_dir="${OMOP_SCHEMA_DIR:-/omop}"

schema_exists="$({
  psql \
    --host "$OMOP_DB_HOST" \
    --username "$OMOP_DB_USER" \
    --dbname "$OMOP_DB_NAME" \
    --tuples-only \
    --no-align \
    --command "SELECT to_regclass('soap_ehr_etl.schema_version') IS NOT NULL;"
} | tr -d '[:space:]')"

if [ "$schema_exists" != "t" ]; then
  {
    echo "BEGIN;"
    echo "CREATE SCHEMA IF NOT EXISTS omop;"
    sed 's/@cdmDatabaseSchema/omop/g' "$schema_dir/official/OMOPCDM_postgresql_5.4_ddl.sql"
    sed 's/@cdmDatabaseSchema/omop/g' "$schema_dir/official/OMOPCDM_postgresql_5.4_primary_keys.sql"
    cat "$schema_dir/bootstrap-vocabulary.sql"
    sed 's/@cdmDatabaseSchema/omop/g' "$schema_dir/official/OMOPCDM_postgresql_5.4_constraints.sql"
    sed 's/@cdmDatabaseSchema/omop/g' "$schema_dir/official/OMOPCDM_postgresql_5.4_indices.sql"
    cat "$schema_dir/soap-ehr-etl.sql"
    echo "COMMIT;"
  } | psql \
    --host "$OMOP_DB_HOST" \
    --username "$OMOP_DB_USER" \
    --dbname "$OMOP_DB_NAME" \
    --set ON_ERROR_STOP=1
else
  psql \
    --host "$OMOP_DB_HOST" \
    --username "$OMOP_DB_USER" \
    --dbname "$OMOP_DB_NAME" \
    --set ON_ERROR_STOP=1 \
    --file "$schema_dir/bootstrap-vocabulary.sql"
  psql \
    --host "$OMOP_DB_HOST" \
    --username "$OMOP_DB_USER" \
    --dbname "$OMOP_DB_NAME" \
    --set ON_ERROR_STOP=1 \
    --file "$schema_dir/soap-ehr-etl.sql"
fi

# The views of the MCP read the application tables too, so they wait for the migrations.
app_ready="$({
  psql \
    --host "$OMOP_DB_HOST" \
    --username "$OMOP_DB_USER" \
    --dbname "$OMOP_DB_NAME" \
    --tuples-only \
    --no-align \
    --command "SELECT to_regclass('public.\"AgentReference\"') IS NOT NULL;"
} | tr -d '[:space:]')"

if [ "$app_ready" = "t" ]; then
  psql \
    --host "$OMOP_DB_HOST" \
    --username "$OMOP_DB_USER" \
    --dbname "$OMOP_DB_NAME" \
    --set ON_ERROR_STOP=1 \
    --single-transaction \
    --file "$schema_dir/mcp-read.sql"
else
  echo "MCP views not installed: run the application migrations and this script again."
fi
