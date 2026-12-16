import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { it } from 'vitest';
it('package metadata and LICENSE use MIT', () => {
  const packageJson = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
  const licenseText = fs.readFileSync(path.resolve('LICENSE'), 'utf8');

  assert.equal(packageJson.license, 'MIT');
  assert.match(licenseText, /^MIT License\b/);
});
