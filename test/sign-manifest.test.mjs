import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  deriveP256PublicKeyCompressedHex,
  signManifestBuffer,
  verifyManifestSignatureBuffer,
} from '../scripts/sign-manifest.mjs';

function syntheticPrivateScalarHex() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = privateKey.export({ format: 'jwk' });
  const raw = Buffer.from(jwk.d, 'base64url');
  return raw.toString('hex').padStart(64, '0');
}

test('P-256 清单签名可往返验签，篡改或换公钥均被拒绝', () => {
  const privA = syntheticPrivateScalarHex();
  const privB = syntheticPrivateScalarHex();
  const pubA = deriveP256PublicKeyCompressedHex(privA);
  const pubB = deriveP256PublicKeyCompressedHex(privB);
  const manifest = Buffer.from('{"tag":"nt-helper-test","platforms":{}}\n', 'utf8');

  const sig = signManifestBuffer(manifest, privA, pubA);
  assert.match(sig, /^nbp-manifest-sig-v1:(02|03)[a-f0-9]{64}:[a-f0-9]{128}\n$/);
  assert.equal(verifyManifestSignatureBuffer(manifest, sig, pubA), true);
  assert.equal(verifyManifestSignatureBuffer(manifest, sig, pubB), false);
  assert.equal(
    verifyManifestSignatureBuffer(Buffer.from('{"tag":"tampered"}\n', 'utf8'), sig, pubA),
    false,
  );
  assert.throws(() => signManifestBuffer(manifest, privA, pubB));
  assert.throws(() => signManifestBuffer(manifest, 'not-a-hex-key'));
});

test('sign-manifest CLI 在不打印私钥的情况下生成 .sig 且校对 expected-pubkey', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'nbp-sign-cli-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const priv = syntheticPrivateScalarHex();
  const pub = deriveP256PublicKeyCompressedHex(priv);
  const manifestPath = join(dir, 'manifest.json');
  const sigPath = join(dir, 'manifest.json.sig');
  const bytes = Buffer.from('{"tag":"nt-helper-cli-test"}\n', 'utf8');
  await writeFile(manifestPath, bytes);

  const script = fileURLToPath(new URL('../scripts/sign-manifest.mjs', import.meta.url));
  const stdout = execFileSync(
    process.execPath,
    [script, manifestPath, sigPath, '--expected-pubkey', pub],
    {
      env: { ...process.env, NINEBIRD_SIGNING_KEY: priv },
      encoding: 'utf8',
    },
  );
  assert.equal(stdout.includes(priv), false);
  const sig = await readFile(sigPath, 'utf8');
  assert.equal(verifyManifestSignatureBuffer(bytes, sig, pub), true);
});
