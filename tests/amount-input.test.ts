import assert from "node:assert/strict";
import { test } from "node:test";
import { parseAmountInput } from "../lib/amount-input";

test("manual deleting and retyping preserves blank, decimal and zero values", () => {
  assert.deepEqual(["120.50", "120.5", "120.", "120", "12", "1", ""].map(parseAmountInput), [12050, 12050, 12000, 12000, 1200, 100, null]);
  assert.deepEqual(["0", ".5", "12,34", "100000.00"].map(parseAmountInput), [0, 50, 1234, 10000000]);
});
test("invalid pasted amounts do not collapse to zero or previous amount", () => {
  for (const value of ["-1", "1e3", "1.234", "1,000.00", "100000.01", "."]) assert.equal(parseAmountInput(value), undefined);
});
