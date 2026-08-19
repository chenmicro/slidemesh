import { readFileSync } from 'node:fs';
import { globSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('core isolation', () => {
  it('does not import UI, shell, or protocol-specific modules', () => {
    const files = globSync('src/core/**/*.ts');
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      expect(source).not.toMatch(/from\s+['"](?:react|electron|@modelcontextprotocol)/);
      expect(source).not.toMatch(/require\(['"](?:react|electron|@modelcontextprotocol)/);
    }
  });
});
