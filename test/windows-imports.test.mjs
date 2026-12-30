import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { checkWindowsImports } from '../scripts/check-windows-imports.mjs';

test('addon and helper accept Windows system DLLs without MSVC CRT imports', () => {
  assert.doesNotThrow(() => checkWindowsImports('KERNEL32.dll\nole32.dll\nSHELL32.dll', true));
  assert.doesNotThrow(() =>
    checkWindowsImports('KERNEL32.dll\nADVAPI32.dll\nWS2_32.dll\nwpcap.dll', false),
  );
});

test('both binaries reject dynamic MSVC CRT and enclave synchronization imports', () => {
  for (const helper of [false, true]) {
    for (const name of ['vertdll.dll', 'VERTDLL.DLL'])
      assert.throws(() => checkWindowsImports(`KERNEL32.dll\n${name}`, helper), /vertdll/);
    for (const name of ['VCRUNTIME140.dll', 'VCRUNTIME140_1.dll', 'MSVCP140.dll', 'CONCRT140.dll'])
      assert.throws(() => checkWindowsImports(`KERNEL32.dll\n${name}`, helper), /MSVC CRT/);
  }
  assert.throws(() => checkWindowsImports('KERNEL32.dll\nlibssl-3-x64.dll', true));
  assert.throws(() => checkWindowsImports(''));
});

test('release builds Windows binaries with static CRT and inspects imports before upload', () => {
  const workflow = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  assert.match(
    workflow,
    /- name: Build Release[\s\S]*?RUSTFLAGS: \$\{\{ runner\.os == 'Windows' && '-C target-feature=\+crt-static' \|\| '' \}\}/,
  );
  assert.match(workflow, /nt_helper-win32-x64\.node/);
  assert.match(workflow, /check-windows-imports\.mjs helper/);
  assert.match(workflow, /check-windows-imports\.mjs addon/);
});
