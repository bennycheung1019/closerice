import assert from "node:assert/strict";
import { test } from "node:test";
import { RejectedMeal, saveMeal, uploadRemaining } from "../lib/meal-save";
import { parseReceiptScan } from "../lib/receipt-scan";
import { submissionId } from "../lib/submission-id";

const meal = crypto.randomUUID();
const queue = ["a.jpg", "b.jpg"].map(name => ({ id: crypto.randomUUID(), file: new File(["fake"], name) }));
const compress = async (file: File) => file;
const row = (ids: string[]) => Response.json({ reviews: [{ id: meal, createdBy: "owner", photos: ids.map(id => ({ id })) }] });

test("legacy submissions get unique IDs and malformed retry keys are rejected", () => {
  const request = (value?: string) => new Request("https://example.invalid", { headers: value ? { "X-Submission-Id": value } : {} });
  assert.notEqual(submissionId(request()), submissionId(request()));
  assert.equal(submissionId(request(meal)), meal);
  assert.equal(submissionId(request("abc")), null);
});

test("empty receipt price is unknown, explicit zero is preserved", () => {
  for (const amountHKD of [null, "", " ", "$", "HKD", "free?"]) assert.equal(parseReceiptScan(JSON.stringify({ amountHKD })).amountCents, null);
  assert.equal(parseReceiptScan('{"amountHKD":0}').amountCents, 0);
});

test("failed create is never reported as saved", async t => {
  const send = t.mock.method(globalThis, "fetch", async () => Response.json({ error: "denied" }, { status: 403 }));
  await assert.rejects(saveMeal("home", "owner", meal, false, {}, false), RejectedMeal);
  assert.equal(send.mock.callCount(), 1);
});

test("lost create response is reconciled by owner and ID, offline retry checks before writing", async t => {
  const writes: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    if (init.method === "POST") { writes.push(new Headers(init.headers).get("X-Submission-Id")!); throw Error("lost"); }
    return row([]);
  });
  for (const retry of [false, true]) assert.deepEqual(await saveMeal("home", "owner", meal, false, {}, retry), { id: meal, recovered: true });
  assert.deepEqual(writes, [meal]);
});

test("no photos requires no upload", async t => {
  const send = t.mock.method(globalThis, "fetch", async () => { throw Error("unexpected"); });
  assert.equal(await uploadRemaining("home","owner",{ meal, queue: [] },compress), null);
  assert.equal(send.mock.callCount(), 0);
});

for (const fault of ["HTTP", "offline", "committed"]) test("second photo: " + fault, async t => {
  const writes: string[] = [];
  const photos: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (init.method !== "POST") return row(photos);
    assert.equal(url, "/api/reviews/" + meal + "/photos");
    const id = new Headers(init.headers).get("X-Submission-Id")!;
    writes.push(id);
    if (writes.length === 2) {
      if (fault === "HTTP") return new Response(null, { status: 500 });
      if (fault === "committed") photos.push(id);
      throw Error("lost");
    }
    photos.push(id);
    return Response.json({ id });
  });
  const pending = await uploadRemaining("home","owner",{ meal, queue },compress);
  if (fault === "committed") assert.equal(pending, null);
  else {
    assert.deepEqual(pending?.queue, [queue[1]]);
    assert.equal(await uploadRemaining("home","owner",pending!,compress,true), null);
  }
  assert.deepEqual(photos, queue.map(file => file.id));
  assert.equal(writes.length, fault === "committed" ? 2 : 3);
});
