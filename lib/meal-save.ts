import { collectionFetch } from "./client-api";

export class RejectedMeal extends Error {}

type Receipt = { id: string; createdBy: string | null; photos: { id: string }[] };
export type Upload = { id: string; file: File };
export type PendingPhotos = { meal: string; queue: Upload[] };

// Only reconcile by ID, never by restaurant, date or similar-looking orders.
async function lookup(group: string, id: string, user: string) {
  const response = await collectionFetch("/api/reviews", group);
  if (!response.ok) throw new Error("暫時無法核對紀錄，連線後請重試。");
  const data = await response.json() as { reviews: Receipt[] };
  return data.reviews.find(row => row.id === id && row.createdBy === user);
}

export async function saveMeal(group: string, user: string, id: string, editing: boolean, draft: object, uncertain: boolean) {
  if (uncertain && !editing && await lookup(group, id, user)) return { id, recovered: true };
  let response: Response | undefined;
  try {
    response = await collectionFetch(editing ? `/api/reviews/${id}` : "/api/reviews", group, {
      method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json", "X-Submission-Id": id },
      body: JSON.stringify(draft),
    });
    const data = await response.json() as { id?: string; error?: string; existing?: boolean };
    if (!response.ok) throw new Error(data.error ?? "儲存失敗。");
    if (data.id !== id) throw new Error("未能核對紀錄。");
    return { id, recovered: Boolean(data.existing) };
  } catch (cause) {
    if (response && response.status >= 400 && response.status < 500) throw new RejectedMeal(cause instanceof Error ? cause.message : "儲存失敗。");
    if (!editing && await lookup(group, id, user)) return { id, recovered: true };
    throw new Error("未能確認儲存結果，請檢查連線後重試。");
  }
}

export async function uploadRemaining(group: string, user: string, { meal, queue }: PendingPhotos,
  compress: (file: File) => Promise<Blob>, retry = false) {
  let pending = [...queue];
  async function reconcile() {
    const row = await lookup(group, meal, user);
    if (!row) throw new Error("找不到這次用餐。");
    pending = pending.filter(item => !row.photos.some(photo => photo.id === item.id));
  }
  try {
    if (retry) await reconcile();
    while (pending.length) {
      const { file, id } = pending[0];
      const photo = await compress(file);
      const form = new FormData();
      form.append("photo", photo, photo === file ? file.name : file.name.replace(/\.[^.]+$/, "") + ".jpg");
      const response = await collectionFetch(`/api/reviews/${meal}/photos`, group, {
        method: "POST", headers: { "X-Submission-Id": id }, body: form,
      });
      if (!response.ok || (await response.json() as { id?: string }).id !== id) throw new Error("相片上載未確認。");
      pending.shift();
    }
  } catch {
    // The response may have been lost after the upload committed. Keep only unconfirmed items.
    try { await reconcile(); } catch { /* Offline. Recheck before retrying. */ }
  }
  return pending.length ? { meal, queue: pending } : null;
}
