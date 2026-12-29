import assert from 'node:assert/strict'
import test from 'node:test'
import { utcDatabaseUrl } from './database-url.js'

test('a database session is pinned to UTC, whatever the server default is', () => {
  assert.equal(utcDatabaseUrl('postgresql://u:p%40ss@db:5432/ooro?schema=public'), 'postgresql://u:p%40ss@db:5432/ooro?schema=public&options=-c%20TimeZone%3DUTC')
})

test('other startup options are kept and a configured time zone is overridden', () => {
  const options = new URL(utcDatabaseUrl('postgresql://u@db/ooro?options=-c%20statement_timeout%3D5s%20-c%20TimeZone%3DAsia%2FKolkata')!).searchParams.get('options')
  assert.equal(options, '-c statement_timeout=5s -c TimeZone=UTC')
})

test('a missing or unreadable URL is left for Prisma to report', () => {
  assert.equal(utcDatabaseUrl(undefined), undefined)
  assert.equal(utcDatabaseUrl('not a url'), 'not a url')
})
