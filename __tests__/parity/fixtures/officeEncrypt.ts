// A password-protected workbook made the way Excel makes one, so the reader of lib/dataHub/parse/officeCrypto.ts is tested against an encryptor written separately, from the same specification (MS-OFFCRYPTO), with node's own
// crypto: Agile encryption (Excel 2010 and later: AES in CBC mode, a hash of the chosen kind, the package in segments of 4096 bytes) and Standard encryption (Excel 2007: AES in ECB mode, SHA-1).
import { createCipheriv, createHash } from "node:crypto";
import * as XLSX from "xlsx";

const utf16le = (text: string): Buffer => Buffer.from(text, "utf16le");
const u32 = (n: number): Buffer => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
};
const hash = (algorithm: string, ...parts: Buffer[]): Buffer => createHash(algorithm).update(Buffer.concat(parts)).digest();
const fit = (bytes: Buffer, length: number): Buffer => (bytes.length >= length ? bytes.subarray(0, length) : Buffer.concat([bytes, Buffer.alloc(length - bytes.length, 0x36)]));
const pad16 = (bytes: Buffer): Buffer => (bytes.length % 16 === 0 ? bytes : Buffer.concat([bytes, Buffer.alloc(16 - (bytes.length % 16))]));
const fixed = (seed: number, length: number): Buffer => Buffer.from(Array.from({ length }, (_, i) => (seed * 31 + i * 7) & 0xff));
const cbc = (key: Buffer, iv: Buffer, data: Buffer): Buffer => {
  const cipher = createCipheriv(`aes-${key.length * 8}-cbc`, key, iv);
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(data), cipher.final()]);
};
const ecb = (key: Buffer, data: Buffer): Buffer => {
  const cipher = createCipheriv(`aes-${key.length * 8}-ecb`, key, null);
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(data), cipher.final()]);
};

function compound(info: Buffer, encryptedPackage: Buffer): Uint8Array {
  const cfb = XLSX.CFB.utils.cfb_new();
  XLSX.CFB.utils.cfb_add(cfb, "/EncryptionInfo", info);
  XLSX.CFB.utils.cfb_add(cfb, "/EncryptedPackage", encryptedPackage);
  return new Uint8Array(XLSX.CFB.write(cfb, { type: "buffer" }) as Buffer);
}

const sizePrefix = (n: number): Buffer => {
  const b = Buffer.alloc(8);
  b.writeUInt32LE(n % 2 ** 32);
  b.writeUInt32LE(Math.floor(n / 2 ** 32), 4);
  return b;
};

export interface AgileOptions {
  hash?: "sha1" | "sha256" | "sha384" | "sha512";
  keyBits?: 128 | 256;
  spinCount?: number;
}

/** Agile encryption, as Excel 2010 and later write it. */
export function encryptAgile(pkg: Uint8Array, password: string, options: AgileOptions = {}): Uint8Array {
  const algorithm = options.hash ?? "sha512";
  const keyBits = options.keyBits ?? 256;
  const spin = options.spinCount ?? 100000;
  const keyLength = keyBits / 8;
  const hashSize = hash(algorithm, Buffer.alloc(1)).length;
  const keySalt = fixed(3, 16);
  const dataSalt = fixed(9, 16);
  const intermediate = fixed(21, keyLength);
  const bk = { input: Buffer.from("fea7d2763b4b9e79", "hex"), value: Buffer.from("d7aa0f6d3061344e", "hex"), key: Buffer.from("146e0be7abacd0d6", "hex") };

  let h = hash(algorithm, keySalt, utf16le(password));
  for (let i = 0; i < spin; i++) h = hash(algorithm, u32(i), h);
  const derive = (blockKey: Buffer): Buffer => fit(hash(algorithm, h, blockKey), keyLength);
  const verifierInput = fixed(40, 16);
  const encryptedVerifierInput = cbc(derive(bk.input), keySalt, verifierInput);
  const encryptedVerifierValue = cbc(derive(bk.value), keySalt, pad16(hash(algorithm, verifierInput)));
  const encryptedKeyValue = cbc(derive(bk.key), keySalt, intermediate);

  const body = Buffer.from(pkg);
  const segments: Buffer[] = [];
  for (let offset = 0, i = 0; offset < body.length; offset += 4096, i++) {
    const iv = fit(hash(algorithm, dataSalt, u32(i)), 16);
    segments.push(cbc(intermediate, iv, pad16(body.subarray(offset, offset + 4096))));
  }
  const encryptedPackage = Buffer.concat([sizePrefix(body.length), ...segments]);

  const name = { sha1: "SHA1", sha256: "SHA256", sha384: "SHA384", sha512: "SHA512" }[algorithm];
  const xml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<encryption xmlns="http://schemas.microsoft.com/office/2006/encryption" xmlns:p="http://schemas.microsoft.com/office/2006/keyEncryptor/password" xmlns:c="http://schemas.microsoft.com/office/2006/keyEncryptor/certificate">` +
    `<keyData saltSize="16" blockSize="16" keyBits="${keyBits}" hashSize="${hashSize}" cipherAlgorithm="AES" cipherChaining="ChainingModeCBC" hashAlgorithm="${name}" saltValue="${dataSalt.toString("base64")}"/>` +
    `<dataIntegrity encryptedHmacKey="AAAA" encryptedHmacValue="AAAA"/>` +
    `<keyEncryptors><keyEncryptor uri="http://schemas.microsoft.com/office/2006/keyEncryptor/password"><p:encryptedKey spinCount="${spin}" saltSize="16" blockSize="16" keyBits="${keyBits}" hashSize="${hashSize}" cipherAlgorithm="AES" cipherChaining="ChainingModeCBC" hashAlgorithm="${name}" ` +
    `saltValue="${keySalt.toString("base64")}" encryptedVerifierHashInput="${encryptedVerifierInput.toString("base64")}" encryptedVerifierHashValue="${encryptedVerifierValue.toString("base64")}" encryptedKeyValue="${encryptedKeyValue.toString("base64")}"/></keyEncryptor></keyEncryptors></encryption>`;
  const info = Buffer.concat([Buffer.from([4, 0, 4, 0, 0x40, 0, 0, 0]), Buffer.from(xml, "utf8")]);
  return compound(info, encryptedPackage);
}

/** Standard encryption, as Excel 2007 writes it (AES in ECB mode, SHA-1, 50,000 rounds). */
export function encryptStandard(pkg: Uint8Array, password: string, keyBits: 128 | 192 | 256 = 128): Uint8Array {
  const salt = fixed(5, 16);
  let h = hash("sha1", salt, utf16le(password));
  for (let i = 0; i < 50000; i++) h = hash("sha1", u32(i), h);
  const final = hash("sha1", h, u32(0));
  const xor = (pad: number): Buffer => {
    const buf = Buffer.alloc(64, pad);
    for (let i = 0; i < final.length; i++) buf[i] ^= final[i];
    return buf;
  };
  const key = Buffer.concat([hash("sha1", xor(0x36)), hash("sha1", xor(0x5c))]).subarray(0, keyBits / 8);
  const verifier = fixed(60, 16);
  const encryptedVerifier = ecb(key, verifier);
  const encryptedVerifierHash = ecb(key, pad16(Buffer.concat([hash("sha1", verifier), Buffer.alloc(12)])).subarray(0, 32));

  const csp = Buffer.from("Microsoft Enhanced RSA and AES Cryptographic Provider\0", "utf16le");
  const header = Buffer.concat([u32(0x24), u32(0), u32({ 128: 0x660e, 192: 0x660f, 256: 0x6610 }[keyBits]), u32(0x8004), u32(keyBits), u32(0x18), u32(0), u32(0), csp]);
  const verifierBlock = Buffer.concat([u32(16), salt, encryptedVerifier, u32(20), encryptedVerifierHash]);
  const info = Buffer.concat([Buffer.from([4, 0, 2, 0]), u32(0x24), u32(header.length), header, verifierBlock]);
  const body = pad16(Buffer.from(pkg));
  return compound(info, Buffer.concat([sizePrefix(pkg.length), ecb(key, body)]));
}
