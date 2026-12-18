import { PrismaClient } from '@prisma/client'
import 'dotenv/config'
import { PrismaPg } from '@prisma/adapter-pg'
export function database() {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) throw Error('Set DATABASE_URL for PostgreSQL')
  const schema = new URL(connectionString).searchParams.get('schema') ?? 'public'
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }, { schema }) })
}
