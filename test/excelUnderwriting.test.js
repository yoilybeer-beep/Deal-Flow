import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isMasterDescriptor,
  isSiteRecord,
  isSitePayload,
  normalizeSiteName,
  siteExportFilename,
  workbookBytes,
  bytesToWorkbookBase64,
  MAX_BYTES,
  MAX_DEAL_BYTES,
  WORKBOOK_FILENAME,
} from "../src/excelUnderwriting.js";

const synthetic = Buffer.from([0x50, 0x4b, 3, 4, 10, 20, 30, 40, 50]);

test("owner and valid bytes are required for master descriptor", () => {
  assert.equal(isMasterDescriptor({ owner_id: "a", byte_count: 32 }, "a"), true);
  for (const row of [null, { owner_id: "b", byte_count: 32 }, { owner_id: "a", byte_count: "32" }, { owner_id: "a", byte_count: MAX_BYTES + 1 }]) {
    assert.equal(isMasterDescriptor(row, "a"), false);
  }
  assert.equal(isMasterDescriptor({ owner_id: "a", byte_count: 10 }, null), false);
});

test("download exposes exact original bytes in a generic editable .xlsx", () => {
  assert.equal(WORKBOOK_FILENAME, "Development-Pro-Forma.xlsx");
  assert.deepEqual(Buffer.from(workbookBytes(synthetic.toString("base64"), synthetic.length)), synthetic);
  assert.throws(() => workbookBytes("YWFhYQ==", 4));
  assert.throws(() => workbookBytes(synthetic.toString("base64"), synthetic.length + 1));
  assert.throws(() => workbookBytes(synthetic.toString("base64").replace("A", "?"), synthetic.length));
});

test("per-site workbook base64 round-trips cleanly and rejects non-zip or oversized payloads", () => {
  const b64 = bytesToWorkbookBase64(new Uint8Array(synthetic));
  assert.equal(b64, synthetic.toString("base64"));
  assert.deepEqual(Buffer.from(workbookBytes(b64, synthetic.length, MAX_DEAL_BYTES)), synthetic);
  assert.throws(() => bytesToWorkbookBase64(new Uint8Array([1, 2, 3, 4])));
  assert.throws(() => bytesToWorkbookBase64(new Uint8Array([0x50, 0x4b, 3])));
  // Larger chunked buffer > 32KB round-trips cleanly
  const big = new Uint8Array(70_000);
  big.set([0x50, 0x4b, 3, 4], 0);
  for (let i = 4; i < big.length; i++) big[i] = i % 251;
  const bigB64 = bytesToWorkbookBase64(big);
  const decoded = workbookBytes(bigB64, big.length, MAX_DEAL_BYTES);
  assert.equal(decoded.length, big.length);
  assert.equal(decoded[69_999], big[69_999]);
});

test("saved site records enforce owner match, non-empty name, and byte bounds", () => {
  const good = { id: "s1", owner_id: "u1", site_name: "100 Main St", byte_count: 1024 };
  assert.equal(isSiteRecord(good, "u1"), true);
  assert.equal(isSiteRecord(good, "u2"), false);
  assert.equal(isSiteRecord({ ...good, site_name: "   " }, "u1"), false);
  assert.equal(isSiteRecord({ ...good, byte_count: 3 }, "u1"), false);
  assert.equal(isSiteRecord({ ...good, byte_count: MAX_DEAL_BYTES + 1 }, "u1"), false);
  assert.equal(isSitePayload(good, "u1"), false);
  assert.equal(isSitePayload({ ...good, xlsx_base64: synthetic.toString("base64") }, "u1"), true);
});

test("site name normalization and export filenames are clean and deterministic", () => {
  assert.equal(normalizeSiteName("  100   Main   St  "), "100 Main St");
  assert.equal(normalizeSiteName("   "), "");
  assert.equal(siteExportFilename(""), WORKBOOK_FILENAME);
  assert.equal(siteExportFilename("2017 Walton Ave"), "2017-Walton-Ave-Pro-Forma.xlsx");
  assert.equal(siteExportFilename("2017 Walton Ave Pro Forma"), "2017-Walton-Ave-Pro-Forma.xlsx");
  assert.equal(siteExportFilename("Site #4 / West"), "Site-4-West-Pro-Forma.xlsx");
});
