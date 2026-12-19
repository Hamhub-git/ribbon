#!/usr/bin/env node
/**
 * Generates the SHA-256 hex digest for `RIBBON_CREATOR_KEY_HASH`.
 * Never commits or writes your passphrase to disk.
 *
 * Usage:
 *   node web/gen-creator-hash.mjs "your-strong-passphrase"
 */
import crypto from 'node:crypto';
import readline from 'node:readline';

function printHash(passphrase) {
  if (!passphrase || passphrase.length < 8) {
    console.error('Error: passphrase must be at least 8 characters long.');
    process.exit(1);
  }
  const digest = crypto
    .createHash('sha256')
    .update(`ribbon-creator-v1:${passphrase}`, 'utf8')
    .digest('hex');
  console.log('\nRIBBON_CREATOR_KEY_HASH (safe to store in GitHub Actions Secrets or server env):\n');
  console.log(digest);
  console.log('\nUsage:');
  console.log('  - GitHub Pages: Settings -> Secrets and variables -> Actions -> New repository secret');
  console.log('    Name: RIBBON_CREATOR_KEY_HASH');
  console.log(`  - Local build (PowerShell): $env:RIBBON_CREATOR_KEY_HASH="${digest}"; npm run build:web`);
  console.log('  - Unlock in app: Ctrl+Shift+Alt+M, or click the version footer 7 times in Settings.\n');
}

const arg = process.argv[2];
if (arg) {
  printHash(arg);
} else {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question('Enter creator passphrase (min 8 chars): ', (ans) => {
    rl.close();
    printHash(ans.trim());
  });
}
