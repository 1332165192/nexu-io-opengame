import type { GameComplianceAuditSummary } from './game-contract.ts';

export function classifyOriginalRemakeReport(report: {
  checks: ReadonlyArray<{ id: string; passed: boolean; findings: ReadonlyArray<{ rule: string }> }>;
}): Pick<GameComplianceAuditSummary, 'status' | 'reasons'> {
  const templateChecks = new Set(['engine-compile-residue', 'sha256-dedup', 'ast-code-similarity', 'image-perceptual-dedup', 'protected-ip-scan', 'fonts-and-externals']);
  const failed = report.checks.filter(check => !check.passed);
  const templateRisk = failed.some(check => templateChecks.has(check.id));
  const storeRisk = failed.some(check => check.id === 'china-store-readiness' || check.id === 'platform-review-readiness');
  return {
    status: templateRisk ? 'template-risk' : storeRisk ? 'needs-compliance' : 'clean',
    reasons: [...new Set(failed.flatMap(check => check.findings.map(finding => finding.rule)))],
  };
}
