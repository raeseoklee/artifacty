import assert from "node:assert/strict";
import test from "node:test";
import { buildCsvExport, escapeCsvField, serializeCsvRow } from "../src/lib/sarif-csv-export.js";

test("CSV export neutralizes cells that spreadsheets would run as formulas", () => {
  assert.equal(escapeCsvField("=HYPERLINK(\"http://x\")"), "\"'=HYPERLINK(\"\"http://x\"\")\"");
  assert.equal(escapeCsvField("=1+1"), "'=1+1");
  assert.equal(escapeCsvField("+cmd|' /C calc'!A0"), "'+cmd|' /C calc'!A0");
  assert.equal(escapeCsvField("-2+3+cmd|' /C calc'!A0"), "'-2+3+cmd|' /C calc'!A0");
  assert.equal(escapeCsvField("@SUM(A1:A2)"), "'@SUM(A1:A2)");
  assert.equal(escapeCsvField("\t=1"), "'\t=1");
  assert.equal(escapeCsvField("\r=1"), "\"'\r=1\"");
});

test("CSV export keeps plain numbers and ordinary text unchanged", () => {
  for (const value of ["-1", "-1.5", "+3", "-.5", "1e5", "-2E-3", "0", "hello", "a-b", "", "x=1"]) {
    assert.equal(escapeCsvField(value), value);
  }
  assert.equal(escapeCsvField(-42), "-42");
  assert.equal(serializeCsvRow(["-7", "=A1", "a,b"]), "-7,'=A1,\"a,b\"");
});

test("buildCsvExport applies formula neutralization to header and rows", () => {
  const result = buildCsvExport({ content: "name,amount\n=cmd(),-5\nok,@x\n" });
  assert.equal(result.ok, true);
  assert.equal(result.csv, "name,amount\n'=cmd(),-5\nok,'@x\n");
});
