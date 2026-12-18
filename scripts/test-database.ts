import 'dotenv/config'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'

export async function testDatabase() {
  const url = new URL(process.env.DATABASE_URL!)
  const schema = 'test_' + randomUUID().replaceAll('-', '')
  const admin = new Client({ connectionString: url.href })
  await admin.connect()
  await admin.query('CREATE SCHEMA ' + schema)
  url.searchParams.set('schema', schema)
  return {
    url: url.href,
    async close() {
      try {
        await admin.query('DROP SCHEMA ' + schema + ' CASCADE')
      } finally {
        await admin.end()
      }
    }
  }
}
