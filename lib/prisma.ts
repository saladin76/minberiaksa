// lib/prisma.ts

import { PrismaClient, type Prisma } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  prismaBankLedgerPrivate: PrismaClient | undefined;
};

// Financial reasons, staff identities and unresolved-bank evidence are admin-only.
// Explicit selects in the authorized bank-operation service opt back into these fields.
const options: Prisma.PrismaClientOptions = {
  log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
  omit: { donation: { bankOperations: true, bankOperationLock: true, bankLastInquiry: true, bankOperationsRevision: true } },
  // Prisma's own default is 5 s. On 2026-11-30 donation paths without explicit
  // options died at 5.1 s while incrementing campaign totals; settlement already
  // used 30 s. Calls that pass their own options keep them.
  transactionOptions: { maxWait: 10_000, timeout: 30_000 },
};

export const prisma =
  globalForPrisma.prismaBankLedgerPrivate ??
  new PrismaClient(options);

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prismaBankLedgerPrivate = prisma;
}
