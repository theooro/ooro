#!/usr/bin/env bash
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)

usage() {
  cat <<'TEXT'
Usage: backup.sh OUTPUT_DIR

Writes an encrypted pg_dump of one database and an encrypted manifest of its row
counts and ledger sums, both from the same snapshot:
  OUTPUT_DIR/ooro-DB-TIME.dump.gpg and ooro-DB-TIME.manifest.gpg

Environment:
  PGHOST PGPORT PGUSER PGDATABASE, and PGPASSWORD or PGPASSFILE
  BACKUP_PASSPHRASE_FILE  file (mode 600) whose first line is the passphrase
  PG_BIN                  optional directory of client tools matching the server

This is daily-dump level only, not WAL archiving or point-in-time recovery:
everything written after the dump began is lost on restore. It does not copy
files in object storage, database roles, or the application's encryption keys.
Copy both files off this host and keep the passphrase somewhere else.
TEXT
}
if [[ ${1:-} == -h || ${1:-} == --help ]]; then usage; exit 0; fi
[[ $# -eq 1 ]] || { usage >&2; exit 2; }

. "$here/common.sh"
check_environment
mkdir -p -- "$1"
name="$1/ooro-$PGDATABASE-$(date -u +%Y%m%dT%H%M%SZ)"
[[ ! -e $name.dump.gpg && ! -e $name.manifest.gpg ]] || die "a backup with this name already exists"
partial="$name.partial"

# One transaction exports the snapshot that pg_dump and the manifest both read, so live writes cannot make them differ.
coproc SNAPSHOT { pg psql -XqAt -v ON_ERROR_STOP=1; }
to_db=${SNAPSHOT[1]} from_db=${SNAPSHOT[0]}
printf '%s\n' 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;' 'SELECT pg_export_snapshot();' >&"$to_db"
IFS= read -r -t 60 snapshot <&"$from_db" || die "could not connect to the database"

pg pg_dump --format=custom --snapshot="$snapshot" | encrypt "$partial.dump"

cat -- "$here/manifest.sql" >&"$to_db"
{
  echo "dump-sha256 = $(sha256sum < "$partial.dump" | cut -d' ' -f1)"
  while true; do
    IFS= read -r -t 3600 line <&"$from_db" || die "could not read row counts and ledger sums"
    [[ $line == __END__ ]] && break
    printf '%s\n' "$line"
  done
} > "$scratch/manifest"
encrypt "$partial.manifest" < "$scratch/manifest"

mv -- "$partial.manifest" "$name.manifest.gpg"
mv -- "$partial.dump" "$name.dump.gpg"
echo "Backup written: $name.dump.gpg ($(grep -c '^rows ' "$scratch/manifest") tables recorded)"
echo "Not verified until restore-verify.sh succeeds on it."
