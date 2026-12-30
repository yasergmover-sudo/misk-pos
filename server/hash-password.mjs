// hash-password.mjs

import {
  pbkdf2Sync,
  randomBytes
} from "node:crypto";

const ITERATIONS = 100000;
const KEY_LENGTH = 64;
const DIGEST = "sha256";

const password = process.argv[2];

if (!password) {
  console.error(
    'Usage: node hash-password.mjs "your-password"'
  );
  process.exit(1);
}

if (password.length < 8) {
  console.error("Password must be at least 8 characters.");
  process.exit(1);
}

const salt = randomBytes(16);

const derivedKey = pbkdf2Sync(
  password,
  salt,
  ITERATIONS,
  KEY_LENGTH,
  DIGEST
);

const saltBase64 = salt.toString("base64");
const hashBase64 = derivedKey.toString("base64");

process.stdout.write(
  `pbkdf2$${ITERATIONS}$${saltBase64}$${hashBase64}\n`
);
