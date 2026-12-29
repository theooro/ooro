# Shared by backup.sh and restore-verify.sh. Sourced, not run.
set -euo pipefail
umask 077

die() { echo "error: $*" >&2; exit 1; }

# PG_BIN picks matching client tools: pg_dump cannot dump a server newer than itself.
pg() { local tool=$1; shift; "${PG_BIN:+$PG_BIN/}$tool" "$@"; }

check_environment() {
  [[ -n ${PGDATABASE:-} ]] || die "set PGDATABASE (and PGHOST, PGPORT, PGUSER, PGPASSWORD or PGPASSFILE)"
  # A connection string here would let libpq connect somewhere the checks did not look.
  [[ $PGDATABASE =~ ^[A-Za-z0-9_-]+$ ]] || die "refusing: PGDATABASE must be a plain database name"
  local file=${BACKUP_PASSPHRASE_FILE:-}
  [[ -n $file && -f $file && -r $file ]] || die "BACKUP_PASSPHRASE_FILE must name a readable file"
  (( (8#$(stat -c %a -- "$file") & 8#077) == 0 )) || die "the passphrase file must not be readable by group or others (chmod 600)"
  (( $(head -n 1 -- "$file" | tr -d '\r\n' | wc -c) >= 16 )) || die "the passphrase (first line of the file) needs at least 16 characters"
}

# A private GnuPG home keeps the operator's keyring and agent out of it.
scratch=$(mktemp -d)
cleanup() {
  gpgconf --homedir "$scratch" --kill all >/dev/null 2>&1 || true
  rm -rf -- "$scratch"
  if [[ -n ${partial:-} ]]; then rm -f -- "$partial".*; fi
}
trap cleanup EXIT

crypt() {
  gpg --homedir "$scratch" --batch --quiet --no-tty --no-symkey-cache --pinentry-mode loopback \
    --passphrase-file "$BACKUP_PASSPHRASE_FILE" "$@"
}
encrypt() { crypt --symmetric --cipher-algo AES256 --compress-algo none --output "$1"; }
