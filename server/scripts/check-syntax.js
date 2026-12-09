// Syntax-checks every server file without starting anything (used by CI):
//   node scripts/check-syntax.js
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const files = [];
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith('.js')) files.push(full);
  }
};
walk(root);

let failed = 0;
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    failed++;
    console.log(`FAIL ${path.relative(root, file)}\n${result.stderr}`);
  }
}
console.log(failed ? `${failed} file(s) with errors` : `OK - ${files.length} files checked`);
process.exit(failed ? 1 : 0);
