import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { PLATFORMS, helperAsset } from '../scripts/release-contract.mjs';
import { retryMatrix } from '../scripts/retry-darwin.mjs';

const draft = (...missing) => ({
  isDraft: true,
  assets: Object.keys(PLATFORMS)
    .flatMap(p => [`nt_helper-${p}.node`, helperAsset(p), `authorization-${p}.json`])
    .filter(name => !missing.includes(name)).map(name => ({ name })),
});
const intel = { arch: 'x64', target: 'x86_64-apple-darwin' };
const silicon = { arch: 'arm64', target: 'aarch64-apple-darwin' };

test('Mac 排队超时或仅上传部分文件时，只重建未齐备的目标', () => {
  assert.deepEqual(retryMatrix(draft('nt_helper-darwin-x64.node')).include, [intel]);
  assert.deepEqual(retryMatrix(draft('authorization-darwin-arm64.json')).include, [silicon]);
  assert.deepEqual(retryMatrix(draft(helperAsset('darwin-x64'), helperAsset('darwin-arm64'))).include, [intel, silicon]);
});

test('拒绝重写已发布版本、完整资产或掩盖其他平台失败', () => {
  assert.throws(() => retryMatrix({ ...draft(helperAsset('darwin-x64')), isDraft: false }));
  assert.throws(() => retryMatrix(draft()));
  assert.throws(() => retryMatrix(draft(helperAsset('darwin-x64'), helperAsset('win32-x64'))));
});

test('重试在相同架构上完成编译、密封和验收', () => {
  const flow = readFileSync(new URL('../.github/workflows/retry-darwin.yml', import.meta.url), 'utf8');
  assert.ok(flow.includes("matrix.arch == 'x64' && 'macos-15-intel' || inputs.os"));
  assert.ok(flow.includes('CARGO_BUILD_TARGET: ${{ matrix.target }}'));
  assert.ok(flow.includes('verify-platform.mjs out darwin-${{ matrix.arch }}'));
  assert.doesNotMatch(flow, /darwin-arm64|aarch64-apple-darwin/);
});

test('未分配构建机时允许检查缺失资产，准备失败或预检模式不允许发布重试', () => {
  const workflow = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  const retry = readFileSync(new URL('../.github/workflows/retry-darwin.yml', import.meta.url), 'utf8');
  for (const n of [1, 2, 3]) {
    const condition = workflow.split('  retry-darwin-' + n + ':')[1].split('    uses:')[0];
    assert.ok(condition.includes('always() && !inputs.preflight_only'));
    for (const job of ['prepare', 'dress']) assert.ok(condition.includes(`needs.${job}.result == 'success'`));
    assert.ok(condition.includes("needs.build.result != 'success'"));
    for (let i = 1; i < n; i++) assert.ok(condition.includes(`needs.retry-darwin-${i}.result != 'success'`));
  }
  assert.match(retry, /plan:\n[^\n]*\n    if: always\(\)/);
  assert.ok(retry.includes("always() && needs.plan.result == 'success'"));
});
