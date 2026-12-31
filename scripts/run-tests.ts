import { runBattlefieldTests } from '../src/battlefield/tests';
import { runMandatoryEngineTests } from '../src/engine/tests';

const results = [...runMandatoryEngineTests(), ...runBattlefieldTests()];
for (const r of results) {
  console.log(`${r.passed ? '✓' : '✗'} ${r.id} ${r.name}`);
  if (!r.passed) console.log(`    erwartet: ${r.expected}\n    erhalten: ${r.actual}`);
}
const failed = results.filter((r) => !r.passed).length;
console.log(`${results.length - failed}/${results.length} bestanden`);
if (failed > 0) process.exit(1);
