import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { PLATFORMS, helperAsset } from './release-contract.mjs';

// 每次重试先读取本次草稿。只输出固定架构与编译目标，不把资产名称拼入工作流命令。
export function retryMatrix(release) {
  if (release.isDraft !== true) throw new Error('只能重试未发布的草稿');
  const assets = new Set(release.assets.map(({ name }) => name));
  const include = [];
  for (const [platform, target] of Object.entries(PLATFORMS)) {
    const files = [`nt_helper-${platform}.node`, helperAsset(platform), `authorization-${platform}.json`];
    if (files.every(name => assets.has(name))) continue;
    if (!platform.startsWith('darwin-')) throw new Error('其他平台未完成，不能仅重试 macOS');
    include.push({ arch: platform.slice('darwin-'.length), target });
  }
  if (!include.length) throw new Error('草稿已包含两种 macOS 资产，不重复构建');
  return { include };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const matrix = retryMatrix(JSON.parse(readFileSync(0, 'utf8')));
  console.log(`matrix=${JSON.stringify(matrix)}`);
}
