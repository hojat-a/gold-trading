import { parseGramsToMg } from '../../common/money/money';

export interface SeedUser {
  /** Fixed ids keep the seed idempotent and the README examples copy-pasteable. */
  id: string;
  name: string;
  rial: bigint;
  goldMg: bigint;
}

export const SEED_USERS: readonly SeedUser[] = [
  {
    id: '000000000000000000000001',
    name: 'Ali',
    rial: 5_000_000_000n,
    goldMg: parseGramsToMg('10'),
  },
  {
    id: '000000000000000000000002',
    name: 'Sara',
    rial: 1_000_000_000n,
    goldMg: parseGramsToMg('2.5'),
  },
  {
    id: '000000000000000000000003',
    name: 'Reza',
    rial: 0n,
    goldMg: parseGramsToMg('50'),
  },
];
