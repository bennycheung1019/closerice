import { env } from "cloudflare:workers";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../db";
import { restaurantBranches } from "../db/schema";
import { getCollectionAccess, getSessionUser, isSiteAdmin, tokenHash } from "./auth";
import { districtNames } from "./districts";
import type { RestaurantProfile } from "./restaurant-profile";
import { restaurantDetailsInput, restaurantDistrictInput, restaurantIdentityInput } from "./restaurant-profile-input";
import { errorResponse, serverError } from "./reviews";

export async function ensureRestaurantBranch(collectionId: string, name: string, district: string | null): Promise<string> {
  const db = getDb();
  const now = new Date().toISOString();
  await db.insert(restaurantBranches).values({ id: crypto.randomUUID(), collectionId, name: name.trim(), district: district ?? "", createdAt: now, updatedAt: now }).onConflictDoNothing();
  const branch = await db.select({ id: restaurantBranches.id }).from(restaurantBranches).where(and(eq(restaurantBranches.collectionId, collectionId), eq(restaurantBranches.name, name.trim()), eq(restaurantBranches.district, district ?? ""))).get();
  if (!branch) throw new Error("Could not identify restaurant branch");
  return branch.id;
}

const noStore = { "Cache-Control": "private, no-store" };
function json(value: unknown) { return Response.json(value, { headers: noStore }); }
async function readBody(request: Request): Promise<unknown> {
  if (!request.headers.get("content-type")?.includes("application/json")) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  let size = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.length;
    if (size > 16000) { await reader.cancel(); return null; }
    chunks.push(chunk.value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; }
}

type EnrichmentAccess = { actorId: string | null; collections: string[] | null };
async function enrichmentAccess(request: Request): Promise<EnrichmentAccess | null> {
  const bearer = request.headers.get("Authorization");
  if (bearer) {
    // No service credential is created by this release. Fail closed until explicitly configured.
    const expected = env.RESTAURANT_ENRICHMENT_TOKEN_HASH;
    const allowed = (env.RESTAURANT_ENRICHMENT_COLLECTION_IDS ?? "").split(",").map((id) => id.trim()).filter(Boolean);
    if (!expected || !allowed.length || !bearer.startsWith("Bearer ") || bearer.length > 200) return null;
    if (await tokenHash(bearer.slice(7)) !== expected) return null;
    return { actorId: null, collections: allowed };
  }
  const user = await getSessionUser(request);
  if (!user || !await isSiteAdmin(user.id)) return null;
  if (request.method !== "GET" && request.headers.get("Origin") !== "https://bunbun.space") return null;
  return { actorId: user.id, collections: null };
}

export async function handleRestaurantApi(request: Request, path: string): Promise<Response> {
  try {
    const enrichment = path.startsWith("/api/enrichment/");
    const access = enrichment ? await enrichmentAccess(request) : await getCollectionAccess(request, request.method !== "GET");
    if (!access) return errorResponse("請先登入並確認餐廳資料權限。", 403);
    const db = getDb();
    const service = enrichment ? access as EnrichmentAccess : null;
    const collectionId = !enrichment ? (access as { collectionId: string }).collectionId : null;
    // Exact profile IDs only: excluding a test branch must not hide similarly named real restaurants.
    const excludedIds = enrichment ? (env.RESTAURANT_ENRICHMENT_EXCLUDED_IDS ?? "").split(",").map((id) => id.trim()).filter(Boolean) : [];
    if (path === "/api/enrichment/restaurants" && request.method === "GET") {
      const params = new URL(request.url).searchParams;
      const cursor = (params.get("cursor") ?? "").slice(0, 80);
      const limit = Math.min(50, Math.max(1, Number.parseInt(params.get("limit") ?? "25", 10) || 25));
      const before = new Date(Date.now() - 7 * 86400000).toISOString();
      const rows = await db.select().from(restaurantBranches).where(and(
        sql`${restaurantBranches.id} > ${cursor}`,
        eq(restaurantBranches.manualLock, false),
        excludedIds.length ? sql`${restaurantBranches.id} NOT IN (${sql.join(excludedIds.map((id) => sql`${id}`), sql`, `)})` : undefined,
        eq(restaurantBranches.openriceUrl, ""),
        eq(restaurantBranches.foodpandaUrl, ""),
        sql`(${restaurantBranches.checkedAt} IS NULL OR ${restaurantBranches.checkedAt} < ${before})`,
        sql`EXISTS (SELECT 1 FROM reviews r WHERE r.restaurant_id = ${restaurantBranches.id} AND r.collection_id = ${restaurantBranches.collectionId})`,
        service?.collections ? sql`${restaurantBranches.collectionId} IN (${sql.join(service.collections.map((id) => sql`${id}`), sql`, `)})` : undefined,
      )).orderBy(restaurantBranches.id).limit(limit + 1);
      return json({ restaurants: rows.slice(0, limit), nextCursor: rows.length > limit ? rows[limit - 1].id : null });
    }
    if (path === "/api/enrichment/restaurants/linked" && request.method === "GET") {
      const params = new URL(request.url).searchParams;
      const cursor = (params.get("cursor") ?? "").slice(0, 80);
      const limit = Math.min(50, Math.max(1, Number.parseInt(params.get("limit") ?? "25", 10) || 25));
      const rows = await db.select({
        id: restaurantBranches.id, collectionId: restaurantBranches.collectionId,
        name: restaurantBranches.name, district: restaurantBranches.district,
        openriceUrl: restaurantBranches.openriceUrl, reviewState: restaurantBranches.reviewState,
        checkedAt: restaurantBranches.checkedAt, manualLock: restaurantBranches.manualLock,
        version: restaurantBranches.version,
      }).from(restaurantBranches).where(and(
        sql`${restaurantBranches.id} > ${cursor}`,
        sql`${restaurantBranches.openriceUrl} <> ''`,
        excludedIds.length ? sql`${restaurantBranches.id} NOT IN (${sql.join(excludedIds.map((id) => sql`${id}`), sql`, `)})` : undefined,
        sql`EXISTS (SELECT 1 FROM reviews r WHERE r.restaurant_id = ${restaurantBranches.id} AND r.collection_id = ${restaurantBranches.collectionId})`,
        service?.collections ? sql`${restaurantBranches.collectionId} IN (${sql.join(service.collections.map((id) => sql`${id}`), sql`, `)})` : undefined,
      )).orderBy(restaurantBranches.id).limit(limit + 1);
      return json({ restaurants: rows.slice(0, limit), nextCursor: rows.length > limit ? rows[limit - 1].id : null });
    }
    const identityMatch = /^\/api\/restaurants\/([^/]+)\/identity$/.exec(path);
    if (identityMatch) {
      if (request.method !== "GET" && request.method !== "PATCH") return errorResponse("不支援此操作。", 405);
      if (enrichment || !collectionId) return errorResponse("找不到餐廳。", 404);
      if (request.method === "PATCH" && request.headers.get("Origin") !== "https://bunbun.space") {
        return errorResponse("請從 Closerice 編輯分店。", 403);
      }
      const row = await env.DB!.prepare(`SELECT id,name,district,version,openrice_url AS openriceUrl,foodpanda_url AS foodpandaUrl,review_state AS reviewState,
        (SELECT count(*) FROM reviews r WHERE r.restaurant_id=b.id AND r.collection_id=b.collection_id) AS reviewCount
        FROM restaurant_branches b WHERE id=? AND collection_id=?`)
        .bind(identityMatch[1], collectionId).first<Pick<RestaurantProfile, "id" | "name" | "district" | "version" | "openriceUrl" | "foodpandaUrl" | "reviewState"> & { reviewCount: number }>();
      if (!row) return errorResponse("找不到餐廳。", 404);
      if (request.method === "GET") return json(row);
      const parsed = restaurantIdentityInput.safeParse(await readBody(request));
      if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? "請檢查分店資料。", 400);
      const { name, district = row.district, expectedVersion, expectedReviewCount, ...links } = parsed.data;
      const conflict = () => errorResponse("分店或用餐紀錄已更新，或同名同區分店已存在。未有改動，請關閉後重新開啟核對。", 409);
      if (row.version !== expectedVersion || row.reviewCount !== expectedReviewCount) return conflict();
      const openriceUrl = links.openriceUrl ?? row.openriceUrl;
      const foodpandaUrl = links.foodpandaUrl ?? row.foodpandaUrl;
      const districtChanged = row.district !== district;
      const identityChanged = row.name !== name || districtChanged;
      const linksChanged = row.openriceUrl !== openriceUrl || row.foodpandaUrl !== foodpandaUrl;
      if (!identityChanged && !linksChanged) return json({ updatedReviews: 0, changed: false });
      const reviewState = linksChanged ? (openriceUrl || foodpandaUrl ? "verified" : "pending") : row.reviewState;
      const auditId = crypto.randomUUID();
      const now = new Date().toISOString();
      const actor = (access as { user: { id: string } }).user.id;
      // A unique audit row is the guard for both writes. D1 commits the batch atomically.
      // Identity and edited links commit together. Update the branch before the meals
      // so the legacy trigger keeps their existing branch ID; link-only edits leave meals untouched.
      const result = await env.DB!.batch([
        env.DB!.prepare(`INSERT INTO admin_audit (id,actor_user_id,action,target_type,target_id,before_json,after_json,created_at)
          SELECT ?,?,?,?,?,?,?,? FROM restaurant_branches b
          WHERE b.id=? AND b.collection_id=? AND b.version=?
            AND (SELECT count(*) FROM reviews r WHERE r.restaurant_id=b.id AND r.collection_id=b.collection_id)=?
            AND NOT EXISTS (SELECT 1 FROM restaurant_branches c WHERE c.collection_id=b.collection_id AND c.name=? AND c.district=? AND c.id<>b.id)`)
          .bind(auditId, actor, identityChanged ? "restaurant.identity.update" : "restaurant.update", "restaurant", row.id,
            JSON.stringify(row), JSON.stringify({ ...row, name, district, openriceUrl, foodpandaUrl, reviewState, version: row.version + 1 }), now,
            row.id, collectionId, expectedVersion, expectedReviewCount, name, district),
        env.DB!.prepare(`UPDATE restaurant_branches SET name=?,district=?,openrice_url=?,foodpanda_url=?,review_state=?,
          checked_at=CASE WHEN ? THEN ? ELSE checked_at END,updated_at=?,manual_lock=1,version=version+1
          WHERE id=? AND collection_id=? AND EXISTS (SELECT 1 FROM admin_audit WHERE id=?)`)
          .bind(name, district, openriceUrl, foodpandaUrl, reviewState, linksChanged ? 1 : 0, now, now, row.id, collectionId, auditId),
        env.DB!.prepare(`UPDATE reviews SET restaurant=?,district=CASE WHEN ? THEN ? ELSE district END,updated_at=?
          WHERE restaurant_id=? AND collection_id=? AND ? AND EXISTS (SELECT 1 FROM admin_audit WHERE id=?)`)
          .bind(name, districtChanged ? 1 : 0, district, now, row.id, collectionId, identityChanged ? 1 : 0, auditId),
      ]);
      if (!result[0].meta.changes) return conflict();
      return json({ changed: true, updatedReviews: result[2].meta.changes });
    }
    const districtMatch = /^\/api\/enrichment\/restaurants\/([^/]+)\/district$/.exec(path);
    if (districtMatch) {
      if (request.method !== "PATCH") return errorResponse("不支援此操作。", 405);
      if (excludedIds.includes(districtMatch[1])) return errorResponse("此餐廳已排除自動資料補充。", 404);
      const current = await db.select().from(restaurantBranches).where(eq(restaurantBranches.id, districtMatch[1])).get() as RestaurantProfile | undefined;
      if (!current || (service?.collections && !service.collections.includes(current.collectionId))) return errorResponse("找不到餐廳。", 404);
      if (current.manualLock) return errorResponse("餐廳資料已由成員確認，不能自動覆寫。", 409);
      const parsed = restaurantDistrictInput.safeParse(await readBody(request));
      if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? "請檢查地區資料。", 400);
      const { expectedVersion, district, openriceUrl, evidenceNote } = parsed.data;
      if (current.version !== expectedVersion) return errorResponse("資料已被其他人更新，請重新讀取後再試。", 409);
      if (!current.openriceUrl || openriceUrl !== current.openriceUrl) return errorResponse("地區核對必須使用此分店已儲存的 OpenRice 網址。", 400);
      if (district === current.district) return json({ restaurant: current, changed: false });
      const collision = await db.select({ id: restaurantBranches.id }).from(restaurantBranches).where(and(
        eq(restaurantBranches.collectionId, current.collectionId),
        eq(restaurantBranches.name, current.name),
        eq(restaurantBranches.district, district),
      )).get();
      if (collision) return errorResponse("此餐廳在目標地區已有另一分店，請先由管理員核對。", 409);
      const now = new Date().toISOString();
      const note = `OpenRice 分店地區核對（${now.slice(0, 10)}）：${districtNames[district]}。${evidenceNote}`;
      const reviewNotes = [current.reviewNotes, note].filter(Boolean).join("\n");
      if (reviewNotes.length > 1000) return errorResponse("核對備註過長，請由管理員整理後再試。", 400);
      const after = { ...current, district, reviewNotes, checkedAt: now, updatedAt: now, version: expectedVersion + 1 };
      const auditId = crypto.randomUUID();
      // Change the branch first: the legacy review trigger otherwise creates a
      // second branch when it sees a review's new district. D1 batch commits
      // these statements together; later statements run only for our update.
      const result = await env.DB!.batch([
        env.DB!.prepare("UPDATE restaurant_branches SET district=?,review_notes=?,checked_at=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND manual_lock=0")
          .bind(district, reviewNotes, now, now, current.id, expectedVersion),
        env.DB!.prepare("INSERT INTO admin_audit (id,actor_user_id,action,target_type,target_id,before_json,after_json,created_at) SELECT ?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM restaurant_branches WHERE id=? AND version=? AND district=? AND updated_at=?)")
          .bind(auditId, service!.actorId, "restaurant.district.correct", "restaurant", current.id, JSON.stringify(current), JSON.stringify({ ...after, districtEvidenceUrl: openriceUrl, districtEvidenceNote: evidenceNote }), now, current.id, expectedVersion + 1, district, now),
        env.DB!.prepare("UPDATE reviews SET district=?,updated_at=? WHERE restaurant_id=? AND collection_id=? AND EXISTS (SELECT 1 FROM admin_audit WHERE id=?)")
          .bind(district, now, current.id, current.collectionId, auditId),
      ]);
      if (!result[0].meta.changes) return errorResponse("資料已被其他人更新，請重新讀取後再試。", 409);
      return json({ restaurant: after, changed: true, updatedReviews: result[2].meta.changes });
    }
    const match = /^\/api\/(?:enrichment\/)?restaurants\/([^/]+)$/.exec(path);
    if (!match) return errorResponse("找不到頁面。", 404);
    if (enrichment && excludedIds.includes(match[1])) return errorResponse("此餐廳已排除自動資料補充。", 404);
    const current = await db.select().from(restaurantBranches).where(eq(restaurantBranches.id, match[1])).get() as RestaurantProfile | undefined;
    if (!current || (collectionId && current.collectionId !== collectionId) || (service?.collections && !service.collections.includes(current.collectionId))) return errorResponse("找不到餐廳。", 404);
    if (request.method === "GET") return json({ restaurant: current });
    if (request.method !== "PATCH") return errorResponse("不支援此操作。", 405);
    const parsed = restaurantDetailsInput.safeParse(await readBody(request));
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? "請檢查餐廳資料。", 400);
    if (enrichment && current.manualLock) return errorResponse("餐廳資料已由成員確認，不能自動覆寫。", 409);
    const { expectedVersion, ...inputDetails } = parsed.data;
    const details = { openriceUrl: inputDetails.openriceUrl ?? current.openriceUrl, foodpandaUrl: inputDetails.foodpandaUrl ?? current.foodpandaUrl, reviewState: inputDetails.reviewState ?? current.reviewState, reviewNotes: inputDetails.reviewNotes ?? current.reviewNotes };
    if (inputDetails.reviewState === "verified" && !details.openriceUrl && !details.foodpandaUrl) return errorResponse("確認分店前請提供已核對的餐廳連結。", 400);
    if (enrichment && current.openriceUrl && details.openriceUrl !== current.openriceUrl) return errorResponse("已有 OpenRice 連結不能自動覆寫；請由成員確認。", 409);
    if (enrichment && current.foodpandaUrl && details.foodpandaUrl !== current.foodpandaUrl) return errorResponse("已有 Foodpanda 連結不能自動覆寫；請由成員確認。", 409);
    const now = new Date().toISOString();
    const actor = enrichment ? service!.actorId : (access as { user: { id: string } }).user.id;
    const after = { ...current, ...details, checkedAt: now, updatedAt: now, manualLock: !enrichment, version: expectedVersion + 1 };
    // The guarded audit and update commit together; stale writers create neither.
    const result = await env.DB!.batch([
      env.DB!.prepare("INSERT INTO admin_audit (id,actor_user_id,action,target_type,target_id,before_json,after_json,created_at) SELECT ?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM restaurant_branches WHERE id=? AND version=?)")
        .bind(crypto.randomUUID(), actor, enrichment ? "restaurant.enrich" : "restaurant.update", "restaurant", current.id, JSON.stringify(current), JSON.stringify(after), now, current.id, expectedVersion),
      env.DB!.prepare("UPDATE restaurant_branches SET openrice_url=?,foodpanda_url=?,review_state=?,review_notes=?,checked_at=?,updated_at=?,manual_lock=?,version=version+1 WHERE id=? AND version=?")
        .bind(details.openriceUrl, details.foodpandaUrl, details.reviewState, details.reviewNotes, now, now, enrichment ? 0 : 1, current.id, expectedVersion),
    ]);
    if (!result[1].meta.changes) return errorResponse("資料已被其他人更新，請重新讀取後再試。", 409);
    return json({ restaurant: after });
  } catch (error) { return serverError(error); }
}
