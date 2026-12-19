import { ReconciliationService } from '../modules/reconciliation/reconciliation.service';
import { runCli } from './cli-context';

/**
 * Usage: npm run reconcile [-- --all]
 * Exit code 0 when balances and ledger agree, 2 when a discrepancy is found.
 */
void runCli(async (app) => {
  const includeMatches = process.argv.includes('--all');
  const report = await app.get(ReconciliationService).reconcile({ includeMatches });
  const rows = (report.rows ?? report.mismatches).map((row) => ({
    userId: row.userId,
    asset: row.asset,
    balanceType: row.balanceType,
    recorded: row.recordedBalance.toString(),
    calculated: row.calculatedBalance.toString(),
    difference: row.difference.toString(),
  }));

  if (rows.length > 0) console.table(rows);
  console.log(
    report.mismatches.length === 0
      ? `OK: ${report.checked} balances match the ledger.`
      : `MISMATCH: ${report.mismatches.length} of ${report.checked} balances differ from the ledger.`,
  );
  return report.mismatches.length === 0 ? 0 : 2;
});
