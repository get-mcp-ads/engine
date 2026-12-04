function fromBase64url(value: string): Uint8Array {
  const b64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function keyBytes(keyMaterial: string): Uint8Array {
  const hex = keyMaterial.trim();
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error("TOKEN_ENCRYPTION_KEY must be 64 hexadecimal characters.");
  }
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

export async function decryptToken(payload: string, keyMaterial: string): Promise<string> {
  const [ivB64, tagB64, dataB64] = payload.split(".");
  if (!ivB64 || !tagB64 || !dataB64) throw new Error("invalid_encrypted_token");

  const key = await crypto.subtle.importKey("raw", keyBytes(keyMaterial), "AES-GCM", false, [
    "decrypt",
  ]);

  const data = fromBase64url(dataB64);
  const tag = fromBase64url(tagB64);
  const combined = new Uint8Array(data.length + tag.length);
  combined.set(data);
  combined.set(tag, data.length);

  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64url(ivB64) },
    key,
    combined,
  );
  return new TextDecoder().decode(plain);
}

export async function encryptToken(value: string, keyMaterial: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", keyBytes(keyMaterial), "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({name: "AES-GCM", iv}, key, new TextEncoder().encode(value)));
  const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  return [encode(iv), encode(encrypted.slice(-16)), encode(encrypted.slice(0, -16))].join(".");
}
