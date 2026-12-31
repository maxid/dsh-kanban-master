import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));

test("package metadata declares the DSH bundle and compatible engines", () => {
  assert.equal(pkg.name, "dsh-kanban-master");
  assert.equal(pkg.license, "MIT");
  assert.equal(pkg.main, "./lib/index.js");
  assert.equal(pkg.dsh?.bundle?.patch, "./cordis.patch.yml");
  assert.equal(pkg.exports?.["."], "./lib/index.js");
  assert.equal(pkg.engines?.dsh, "^0.3.0-rc.4 || ^0.4.0-rc.1");
  assert.ok(pkg.engines?.node.includes(">=22.19.0"));
  const lock = JSON.parse(readFileSync(path.join(root, "package-lock.json"), "utf8"));
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages?.[""]?.version, pkg.version);
  assert.equal(lock.packages?.[""]?.engines?.dsh, pkg.engines?.dsh);
  assert.equal(lock.packages?.[""]?.engines?.node, pkg.engines?.node);
  for (const file of ["lib/", "cordis.patch.yml", "LICENSE", "THIRD_PARTY_NOTICES.md", "LICENSES/"]) {
    assert.ok(pkg.files.includes(file), `files must include ${file}`);
  }
});

test("cordis patch inserts the bundle row", () => {
  const patch = readFileSync(path.join(root, "cordis.patch.yml"), "utf8");
  assert.match(patch, /^\s*-\s*insert:\s*$/m);
  assert.match(patch, /id:\s*dsh-kanban-master\s*$/m);
  assert.match(patch, /name:\s*dsh-kanban-master\s*$/m);
});

test("built host entry exposes name and apply and logs on mount", async () => {
  const entry = path.join(root, "lib", "index.js");
  assert.ok(existsSync(entry), "run npm run build before npm test");
  const mod = await import(pathToFileURL(entry).href);
  assert.equal(mod.name, "dsh-kanban-master");
  assert.equal(typeof mod.apply, "function");
  const seen = [];
  mod.apply({ logger: { info: (message) => seen.push(message) } });
  assert.ok(seen.some((line) => line.includes("dsh-kanban-master")));
  assert.doesNotThrow(() => mod.apply({}));
});

test("MIT license and third-party notices are present", () => {
  const license = readFileSync(path.join(root, "LICENSE"), "utf8");
  assert.match(license, /^MIT License/);
  assert.match(license, /Copyright \(c\) 2026 maxid and contributors/);
  assert.match(readFileSync(path.join(root, "NOTICE"), "utf8"), /dsh-taskboard/);
  assert.match(readFileSync(path.join(root, "NOTICE"), "utf8"), /Super Kanban/);
  const thirdParty = readFileSync(path.join(root, "THIRD_PARTY_NOTICES.md"), "utf8");
  assert.match(thirdParty, /dsh-taskboard/);
  assert.match(thirdParty, /Apache License 2\.0|Apache-2\.0/);
  assert.match(thirdParty, /Super Kanban/);
  const apache = readFileSync(path.join(root, "LICENSES", "Apache-2.0.txt"), "utf8");
  assert.match(apache, /Apache License/);
  assert.match(apache, /Version 2\.0/);
});

test("v0.2 design and task specification are committed", () => {
  const design = readFileSync(
    path.join(root, "docs", "design", "2026-12-20-super-kanban-taskboard-integration-design.md"),
    "utf8",
  );
  const specs = readFileSync(
    path.join(root, "docs", "design", "2026-12-20-super-kanban-taskboard-task-specs.md"),
    "utf8",
  );
  assert.match(design, /执行编排与可靠性/);
  assert.match(design, /VitePress \+ GitHub Pages/);
  assert.match(specs, /INT-311/);
  assert.match(specs, /DOC-01/);
});
