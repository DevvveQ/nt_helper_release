import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PLATFORMS, helperAsset, validateBuildInfo } from './release-contract.mjs';

const [directory, platform, rawTimestamp] = process.argv.slice(2);
let stage = 'init';
const mark = (s) => {
  stage = s;
  if (process.env.NBP_TRACE_STAGE === '1') {
    process.stderr.write(`[verify-stage] ${s}\n`);
  }
};
try {
  const target = PLATFORMS[platform];
  if (!target || `${process.platform}-${process.arch}` !== platform)
    throw new Error('发布验证必须在匹配目标的原生 runner 上运行');
  const timestamp = Number(rawTimestamp);
  const helper = resolve(directory, helperAsset(platform));
  mark('helper-exec');
  const info = JSON.parse(
    execFileSync(helper, ['build-info'], { encoding: 'utf8', timeout: 5000, maxBuffer: 16384 }),
  );
  mark('helper-validate');
  validateBuildInfo(info, timestamp, target);
  mark('fragment-read');
  const fragment = JSON.parse(
    await readFile(resolve(directory, `authorization-${platform}.json`), 'utf8'),
  );
  const metadata = fragment.authorization?.[platform];
  mark('fragment-mismatch');
  for (const key of ['protocol', 'target', 'buildTime', 'expireTime', 'validitySecs', 'isDev'])
    if (metadata?.[key] !== info[key]) throw new Error('助手清单与真实产物不一致');
  mark('addon-load');
  const addon = createRequire(import.meta.url)(resolve(directory, `nt_helper-${platform}.node`));
  mark('addon-info');
  const addonInfo = addon.getBuildInfo();
  validateBuildInfo(addonInfo, timestamp);
  if (addonInfo.expireTime !== info.expireTime) {
    mark('expire-mismatch');
    throw new Error('有效期不一致');
  }
  mark('init-status-call');
  const initStatus = addon.getInitStatus();
  if (initStatus !== 0) {
    mark(`init-status:${initStatus}`);
    throw new Error('普通原生模块不可用');
  }
  mark('signing-smoke');
  if (typeof addon.signRedBagRequest === 'function') {
    const sig = addon.signRedBagRequest(Buffer.from('weq-release-smoke'));
    if (!Buffer.isBuffer(sig) || sig.length !== 16) {
      mark(`signing-smoke-len:${Buffer.isBuffer(sig) ? sig.length : 'invalid'}`);
      throw new Error('签名接口冒烟异常');
    }
  }
  if (typeof addon.signTuring === 'function') {
    const out = addon.signTuring(
      '{"smoke":1}',
      'smoke-token',
      '00112233445566778899aabbccddeeff',
      '0123456789abcdef0123456789abcdef',
      timestamp * 1000,
    );
    if (!out || typeof out.header !== 'string' || out.header.length < 20) {
      mark('turing-smoke-invalid');
      throw new Error('签名接口冒烟异常');
    }
  }
  console.log(`已验证 ${platform} 的两个原生产物，仅查询构建信息与离线签名冒烟，未安装服务或访问 QQ`);
} catch {
  // 公开 runner 不输出原生异常栈、私有源码片段或诊断日志，仅输出静态阶段码。
  console.error(`::error::原生产物冒烟失败（${stage}）；检查目标、同源时间戳与运行依赖，不发布本次构建。`);
  process.exitCode = 1;
}
