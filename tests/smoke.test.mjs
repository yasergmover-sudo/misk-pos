// اختبارات أساسية: بتتأكد إن الريبو متماسك قبل أي نشر.
// الاختبارات الحقيقية للمنطق بتتضاف هنا وهي اللي الـCI بيشغّلها.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, p), "utf8");

test("الواجهة بتشاور على ملفات موجودة فعلاً", () => {
  const html = read("public/index.html");
  const refs = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]);
  const missing = refs
    .map((r) => r.split("?")[0])
    .filter((r) => !r.startsWith("/api/") && !r.startsWith("/img/"))
    .filter((r) => !existsSync(join(root, "public", r)));
  assert.deepEqual(missing, [], `ملفات ناقصة: ${missing.join(", ")}`);
});

test("مفيش أسرار في الشجرة", () => {
  const patterns = [
    /pbkdf2\$\d+\$[A-Za-z0-9+/=]{10,}/,
    /ghp_[A-Za-z0-9]{20,}/,
    /github_pat_[A-Za-z0-9_]{20,}/,
    /BEGIN [A-Z ]*PRIVATE KEY/
  ];
  const skip = new Set([".git", "node_modules", "docs"]);
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (skip.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|mjs|json|toml|sql|html|css|md)$/.test(entry.name)) {
        const text = readFileSync(full, "utf8");
        for (const re of patterns) {
          assert.ok(!re.test(text), `سر محتمل في ${full}`);
        }
      }
    }
  };
  walk(root);
});

test("الترحيلات مرقّمة بالترتيب", () => {
  const files = readdirSync(join(root, "server/migrations"))
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const numbers = files.map((f) => Number(f.slice(0, 3)));
  assert.deepEqual(numbers, numbers.map((_, i) => i + 1), `ترقيم مش متسلسل: ${files}`);
});
