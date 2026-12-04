import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

const ALGO = "aes-256-gcm";

function keyFromMaterial(keyMaterial: string): Buffer {
  const hex = keyMaterial.trim();
  if (/^[0-9a-fA-F]{64}$/.test(hex)) {
    return Buffer.from(hex, "hex");
  }
  return scryptSync(keyMaterial, "get-mcp-ads.tokens.v1", 32);
}

export function encryptToken(plaintext: string, keyMaterial: string): string {
  const key = keyFromMaterial(keyMaterial);
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${Buffer.from(iv).toString("base64url")}.${Buffer.from(tag).toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptToken(payload: string, keyMaterial: string): string {
  const [ivB64, tagB64, dataB64] = payload.split(".");
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error("invalid_encrypted_token");
  }
  const key = keyFromMaterial(keyMaterial);
  const decipher = createDecipheriv(ALGO, key, Buffer.from(ivB64, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64url")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}
