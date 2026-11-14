import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const lines = (await readFile(path.join(root, "vendor", "companion-core.sha256"), "utf8"))
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line.length > 0);

let failed = false;
for (const line of lines) {
  const [expected, file] = line.split(/\s+/);
  if (!expected || !file) throw new Error(`vendor 校验清单格式错误: ${line}`);
  const data = await readFile(path.join(root, "vendor", file));
  const actual = createHash("sha256").update(data).digest("hex");
  if (actual !== expected) {
    console.error(`vendor 校验失败: ${file} 期望 ${expected} 实际 ${actual}`);
    failed = true;
  } else {
    console.log(`vendor 校验通过: ${file}`);
  }
}
if (failed) process.exit(1);
