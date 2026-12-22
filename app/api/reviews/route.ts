import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../../../db";
import { personalReviewStatus, personalReviewTags, photos, reviewOpinions, reviews, users, restaurantBranches } from "../../../db/schema";
import { errorResponse, reviewCreateInput, serverError } from "../../../lib/reviews";
import { getCollectionAccess } from "../../../lib/auth";
import { validTagIds } from "../../../lib/collection-api";
import { submissionId } from "../../../lib/submission-id";
import { ensureRestaurantBranch } from "../../../lib/restaurant-api";
import { selectedFoodsForOrder } from "../../../lib/food-items";

export async function GET(request: Request) {
  try {
    const access = await getCollectionAccess(request);
    if (!access) return errorResponse("請登入並選擇群組。", 403);
    const db = getDb();
    const rows = await db.select().from(reviews)
      .where(eq(reviews.collectionId, access.collectionId))
      .orderBy(desc(reviews.diningDate), desc(reviews.createdAt));
    const branches = await db.select().from(restaurantBranches).where(eq(restaurantBranches.collectionId, access.collectionId));
    const branchMap = new Map(branches.map((branch) => [branch.id, branch]));
    const ids = rows.map((row) => row.id);
    const idBatches = Array.from({ length: Math.ceil(ids.length / 300) }, (_, index) => ids.slice(index * 300, (index + 1) * 300));
    const imageRows = (await Promise.all(idBatches.map((batch) => db.select({ id: photos.id, reviewId: photos.reviewId, originalName: photos.originalName }).from(photos).where(and(eq(photos.collectionId, access.collectionId), inArray(photos.reviewId, batch)))))).flat();
    const tagRows = (await Promise.all(idBatches.map((batch) => db.select({ reviewId: personalReviewTags.reviewId, tagId: personalReviewTags.tagId }).from(personalReviewTags)
      .where(and(eq(personalReviewTags.userId, access.user.id), inArray(personalReviewTags.reviewId, batch)))))).flat();
    const opinionRows = (await Promise.all(idBatches.map((batch) => db.select({ id: reviewOpinions.id, reviewId: reviewOpinions.reviewId,
      authorId: reviewOpinions.authorId, comment: reviewOpinions.comment, score: reviewOpinions.score, selectedFoods: reviewOpinions.selectedFoods,
      createdAt: reviewOpinions.createdAt, updatedAt: reviewOpinions.updatedAt,
      authorName: sql<string>`coalesce(nullif(${users.displayName}, ''), ${users.name})`, authorPictureUrl: users.pictureUrl }).from(reviewOpinions)
      .leftJoin(users, eq(reviewOpinions.authorId, users.id))
      .where(inArray(reviewOpinions.reviewId, batch))))).flat();
    return Response.json({ reviews: rows.map((row) => ({
      ...row,
      restaurantProfile: row.restaurantId ? branchMap.get(row.restaurantId) ?? null : null,
      opinions: opinionRows.filter((opinion) => opinion.reviewId === row.id).map((opinion) => ({ ...opinion, selectedFoods: opinion.selectedFoods ? JSON.parse(opinion.selectedFoods) as string[] : null })),
      tagIds: tagRows.filter((tag) => tag.reviewId === row.id).map((tag) => tag.tagId),
      photos: imageRows.filter((photo) => photo.reviewId === row.id).map((photo) => ({
        id: photo.id, url: `/api/photos/${photo.id}`, name: photo.originalName,
      })),
    })) });
  } catch (error) {
    return serverError(error);
  }
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const parsed = reviewCreateInput.safeParse(body);
  if (!parsed.success) return errorResponse("請檢查必填欄位、地區和分數。", 400);
  try {
    const access = await getCollectionAccess(request, true);
    if (!access) return errorResponse("你沒有新增食評的權限。", 403);
    const tagIds = await validTagIds(access.collectionId, access.user.id, (body as { tagIds?: unknown })?.tagIds);
    if (!tagIds) return errorResponse("請選擇自己的有效標籤（最多 10 個）。", 400);
    const db = getDb();
    const now = new Date().toISOString();
    const id = submissionId(request);
    if (!id) return errorResponse("紀錄識別碼無效。", 400);
    if (request.headers.has("X-Submission-Id")) {
      const found = await db.select({ id: reviews.id }).from(reviews).where(and(
        eq(reviews.id, id), eq(reviews.createdBy, access.user.id), eq(reviews.collectionId, access.collectionId)
      )).get();
      if (found) return Response.json({ id, existing: true });
    }
    const { comment, score, status, selectedFoods: requestedFoods, ...visit } = parsed.data;
    const selectedFoods = selectedFoodsForOrder(visit.food, requestedFoods);
    if (selectedFoods === undefined) return errorResponse("請從訂單食物中選擇至少一款。", 400);
    const restaurantId = await ensureRestaurantBranch(access.collectionId, visit.restaurant, visit.district);
    await db.batch([
      db.insert(reviews).values({ id, ownerId: access.user.id, collectionId: access.collectionId, createdBy: access.user.id, ...visit, restaurantId, comment: "", score: null, createdAt: now, updatedAt: now }),
      db.insert(reviewOpinions).values({ id: crypto.randomUUID(), reviewId: id, authorId: access.user.id, comment, score, selectedFoods: selectedFoods ? JSON.stringify(selectedFoods) : null, createdAt: now, updatedAt: now }),
      ...(status === "none" ? [] : [db.insert(personalReviewStatus).values({ reviewId: id, userId: access.user.id, status })]),
      ...(tagIds.length ? [db.insert(personalReviewTags).values(tagIds.map(tagId => ({ reviewId: id, userId: access.user.id, tagId })))] : []),
    ]);
    return Response.json({ id }, { status: 201 });
  } catch (error) {
    return serverError(error);
  }
}
