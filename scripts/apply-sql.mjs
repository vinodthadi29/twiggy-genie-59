import { readFile } from 'node:fs/promises'
import process from 'node:process'
import { Client } from 'pg'

const file = process.argv[2]
if (!file) {
  console.error('Usage: node scripts/apply-sql.mjs <path-to-sql-file>')
  process.exit(1)
}
const connectionString = process.env.POSTGRES_URL ?? process.env.POSTGRES_URL_NON_POOLING
if (!connectionString) {
  console.error('POSTGRES_URL is not set. Source the development environment first.')
  process.exit(1)
}

const url = new URL(connectionString)
url.searchParams.delete('sslmode')
const sql = await readFile(file, 'utf8')
const client = new Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } })
await client.connect()
try {
  await client.query(sql)
  console.log(`Applied ${file}`)
} finally {
  await client.end()
}
