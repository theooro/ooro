#!/usr/bin/env bash
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)

usage() {
  cat <<'TEXT'
Usage: restore-verify.sh BACKUP.dump.gpg

Restores a backup.sh dump into the database named by PGDATABASE, then compares
its row counts and ledger sums with the manifest taken with the dump.

The target must already exist, be empty, have "restore", "verify" or "drill" in
its name, and neither its name nor PGHOST may contain "prod" or "live". Create
it first, for example: createdb ooro_restore_check

Environment: as for backup.sh (PG*, BACKUP_PASSPHRASE_FILE, PG_BIN).

This checks a daily dump only, not point-in-time recovery, and not object
storage. Owners and grants are not restored. Drop the database afterwards: it
holds a full copy of the data.
TEXT
}
if [[ ${1:-} == -h || ${1:-} == --help ]]; then usage; exit 0; fi
[[ $# -eq 1 ]] || { usage >&2; exit 2; }

. "$here/common.sh"
check_environment
dump=$1
[[ $dump == *.dump.gpg && -f $dump ]] || die "not a .dump.gpg file: $dump"
manifest="${dump%.dump.gpg}.manifest.gpg"
[[ -f $manifest ]] || die "the manifest is missing: $manifest"

lower=${PGDATABASE,,} host=${PGHOST:-}
[[ $lower =~ (restore|verify|drill) ]] || die "refusing: the target database name must contain restore, verify or drill"
[[ ! $lower =~ (prod|live) && ! ${host,,} =~ (prod|live) ]] || die "refusing: the target looks like production"

query() { pg psql -XqAt -v ON_ERROR_STOP=1 "$@"; }
[[ $(query -c 'SELECT current_database()') == "$PGDATABASE" ]] || die "refusing: connected to a different database than PGDATABASE"
objects=$(query <<'SQL'
WITH user_schemas AS (SELECT oid, nspname FROM pg_namespace WHERE nspname <> 'information_schema' AND nspname !~ '^pg_')
SELECT (SELECT count(*) FROM pg_class WHERE relnamespace IN (SELECT oid FROM user_schemas))
     + (SELECT count(*) FROM pg_type WHERE typnamespace IN (SELECT oid FROM user_schemas))
     + (SELECT count(*) FROM pg_proc WHERE pronamespace IN (SELECT oid FROM user_schemas))
     + (SELECT count(*) FROM user_schemas WHERE nspname <> 'public')
     + (SELECT count(*) FROM pg_extension WHERE extname <> 'plpgsql')
     + (SELECT count(*) FROM pg_largeobject_metadata);
SQL
)
[[ $objects == 0 ]] || die "refusing: the target database is not empty"

# Decrypting checks integrity, so a wrong passphrase or damaged file stops here before anything is written.
crypt --decrypt "$manifest" > "$scratch/expected" || die "cannot decrypt the manifest"
[[ $(head -n 1 "$scratch/expected") == "dump-sha256 = $(sha256sum < "$dump" | cut -d' ' -f1)" ]] || die "the dump does not match its manifest"
crypt --decrypt "$dump" > /dev/null || die "cannot decrypt the dump"

# Newer pg_dump clients emit SET transaction_timeout, which PostgreSQL 16 and
# older do not recognize. Convert the custom archive to SQL and remove only
# that optional session setting when restoring to an older server. The restore
# still runs in one transaction and stops on the first error.
server_version=$(query -c 'SHOW server_version_num')
crypt --decrypt "$dump" | pg pg_restore --exit-on-error --no-owner --no-privileges --file="$scratch/restore.sql" \
  || die "could not read the encrypted dump; target was not changed"
if (( server_version < 170000 )); then
  sed -i '/^SET transaction_timeout = 0;$/d' "$scratch/restore.sql"
fi
pg psql -X --set=ON_ERROR_STOP=1 --single-transaction --dbname="$PGDATABASE" --file="$scratch/restore.sql" \
  || die "restore failed; nothing was committed"

{ head -n 1 "$scratch/expected"; query < "$here/manifest.sql" | sed '/^__END__$/d'; } > "$scratch/actual"
if ! diff "$scratch/expected" "$scratch/actual" > "$scratch/diff"; then
  cat "$scratch/diff" >&2
  die "the restored database does not match the manifest (< backup, > restored)"
fi
echo "Restore verified: $(grep -c '^rows ' "$scratch/actual") table counts and $(grep -c '^sum ' "$scratch/actual") ledger sums match."
echo "Drop $PGDATABASE when finished."
