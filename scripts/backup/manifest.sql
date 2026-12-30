-- Row count of every table, then totals of every money and ledger column. Output is compared line by line.
SELECT format('SELECT %L || count(*) FROM %I.%I', 'rows ' || n.nspname || '.' || c.relname || ' = ', n.nspname, c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'p') AND n.nspname NOT IN ('pg_catalog', 'information_schema')
ORDER BY n.nspname COLLATE "C", c.relname COLLATE "C"
\gexec
SELECT format('SELECT %L || coalesce(sum(%I), 0) FROM %I.%I', 'sum ' || n.nspname || '.' || c.relname || '.' || a.attname || ' = ', a.attname, n.nspname, c.relname)
FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'p') AND n.nspname NOT IN ('pg_catalog', 'information_schema')
  AND a.attnum > 0 AND NOT a.attisdropped
  AND a.atttypid IN ('int2'::regtype, 'int4'::regtype, 'int8'::regtype, 'numeric'::regtype)
  AND (c.relname ~* 'ledger' OR a.attname ~* '(amount|minor|paise|balance|total|tax|refund|payout|fee|price|budget|earning|rate)')
ORDER BY n.nspname COLLATE "C", c.relname COLLATE "C", a.attname COLLATE "C"
\gexec
SELECT '__END__';
