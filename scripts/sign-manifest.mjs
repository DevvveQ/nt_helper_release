#!/usr/bin/env node
/**
 * Sign and verify `manifest.json` using P-256 ECDSA (IEEE-P1363 `r||s`).
 * Output format matches `WeQ/packages/native/src/provenance.ts`:
 *   `nbp-manifest-sig-v1:<compressed_pub_hex_66>:<sig_hex_128>\n`
 * Signed payload:
 *   `Buffer.concat([Buffer.from('NBP-MANIFEST-SIG-V1:', 'utf8'), manifestBytes])`
 *
 * Usage:
 *   NINEBIRD_SIGNING_KEY=<64-hex> node scripts/sign-manifest.mjs <manifest.json> <manifest.json.sig> [--expected-pubkey <66-hex>]
 */
import {
  ECDH,
  createECDH,
  createPrivateKey,
  createPublicKey,
  sign as cryptoSign,
  verify as cryptoVerify,
} from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SIG_PREFIX = 'nbp-manifest-sig-v1:';
const PAYLOAD_PREFIX = Buffer.from('NBP-MANIFEST-SIG-V1:', 'utf8');

function normalizePrivateKeyHex(rawKeyHex) {
  const cleaned = String(rawKeyHex ?? '').trim();
  if (!/^[a-f0-9]{64}$/i.test(cleaned)) {
    throw new Error('NINEBIRD_SIGNING_KEY must be a 64-character hexadecimal P-256 scalar');
  }
  return Buffer.from(cleaned, 'hex');
}

function keyPairFromScalar(rawPriv) {
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(rawPriv);
  const compressed = ecdh.getPublicKey(undefined, 'compressed');
  const uncompressed = ecdh.getPublicKey(undefined, 'uncompressed');
  if (compressed.length !== 33 || uncompressed.length !== 65 || uncompressed[0] !== 0x04) {
    throw new Error('Failed to derive P-256 public key');
  }
  const privKey = createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: rawPriv.toString('base64url'),
      x: uncompressed.subarray(1, 33).toString('base64url'),
      y: uncompressed.subarray(33, 65).toString('base64url'),
    },
    format: 'jwk',
  });
  return { compressedHex: compressed.toString('hex'), privKey };
}

export function deriveP256PublicKeyCompressedHex(privateKeyHex) {
  return keyPairFromScalar(normalizePrivateKeyHex(privateKeyHex)).compressedHex;
}

export function verifyManifestSignatureBuffer(manifestBytes, sigText, expectedPubkeyHex) {
  const trimmed = String(sigText ?? '').trim();
  if (!trimmed.startsWith(SIG_PREFIX)) return false;
  const parts = trimmed.slice(SIG_PREFIX.length).split(':');
  if (parts.length !== 2) return false;
  const [pubHex, sigHex] = parts;
  if (!/^(02|03)[a-f0-9]{64}$/i.test(pubHex ?? '') || !/^[a-f0-9]{128}$/i.test(sigHex ?? '')) {
    return false;
  }
  if (expectedPubkeyHex !== undefined) {
    if (
      !/^(02|03)[a-f0-9]{64}$/i.test(expectedPubkeyHex) ||
      pubHex.toLowerCase() !== expectedPubkeyHex.toLowerCase()
    ) {
      return false;
    }
  }
  try {
    const uncompressed = ECDH.convertKey(
      Buffer.from(pubHex, 'hex'),
      'prime256v1',
      undefined,
      undefined,
      'uncompressed',
    );
    if (uncompressed.length !== 65 || uncompressed[0] !== 0x04) return false;
    const pubKey = createPublicKey({
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: uncompressed.subarray(1, 33).toString('base64url'),
        y: uncompressed.subarray(33, 65).toString('base64url'),
      },
      format: 'jwk',
    });
    const payload = Buffer.concat([PAYLOAD_PREFIX, manifestBytes]);
    return cryptoVerify(
      'sha256',
      payload,
      { key: pubKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(sigHex, 'hex'),
    );
  } catch {
    return false;
  }
}

export function signManifestBuffer(manifestBytes, privateKeyHex, expectedPubkeyHex) {
  const rawPriv = normalizePrivateKeyHex(privateKeyHex);
  const { compressedHex, privKey } = keyPairFromScalar(rawPriv);
  if (expectedPubkeyHex !== undefined) {
    if (
      !/^(02|03)[a-f0-9]{64}$/i.test(expectedPubkeyHex) ||
      compressedHex.toLowerCase() !== expectedPubkeyHex.toLowerCase()
    ) {
      throw new Error('Signing key public key does not match expected root public key');
    }
  }
  const payload = Buffer.concat([PAYLOAD_PREFIX, manifestBytes]);
  const sig = cryptoSign('sha256', payload, { key: privKey, dsaEncoding: 'ieee-p1363' });
  if (sig.length !== 64) {
    throw new Error('Unexpected P-256 IEEE-P1363 signature length');
  }
  const formatted = `${SIG_PREFIX}${compressedHex}:${sig.toString('hex')}\n`;
  if (!verifyManifestSignatureBuffer(manifestBytes, formatted, expectedPubkeyHex ?? compressedHex)) {
    throw new Error('Generated manifest signature failed self-verification');
  }
  return formatted;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const argv = process.argv.slice(2);
    const manifestPath = argv[0];
    const outSigPath = argv[1];
    if (!manifestPath || !outSigPath) {
      throw new Error(
        'Usage: node scripts/sign-manifest.mjs <manifest.json> <manifest.json.sig> [--expected-pubkey <66-hex>]',
      );
    }
    const expIdx = argv.indexOf('--expected-pubkey');
    const expectedPubkey = expIdx >= 0 ? argv[expIdx + 1] : undefined;
    if (expIdx >= 0 && !expectedPubkey) {
      throw new Error('--expected-pubkey requires a 66-hex compressed SEC1 public key');
    }
    const manifestBytes = await readFile(resolve(manifestPath));
    const sigText = signManifestBuffer(
      manifestBytes,
      process.env.NINEBIRD_SIGNING_KEY,
      expectedPubkey,
    );
    await writeFile(resolve(outSigPath), sigText, 'utf8');
    console.log(`manifest signature generated and verified (${sigText.split(':')[1].slice(0, 12)}…)`);
  } catch (err) {
    console.error(`::error::Manifest signing failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    process.exitCode = 1;
  }
}
