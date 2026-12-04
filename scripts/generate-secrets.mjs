import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...privateKey.export({ format: "jwk" }), kid: randomUUID(), alg: "RS256", use: "sig" };

const secrets = {
  TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  AUTH_SECRET: randomBytes(32).toString("base64url"),
  DATA_INTERNAL_SECRET: randomBytes(32).toString("base64url"),
  OIDC_SIGNING_JWK: JSON.stringify(jwk),
};

for (const [name, value] of Object.entries(secrets)) console.log(`${name}='${value}'`);
