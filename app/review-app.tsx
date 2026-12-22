"use client";

import { dialogFocus } from "./dialog-focus";
import { BranchDishes, BranchPhotos } from "./branch-memory";
import { averageScore, recentFeedback, shared } from "../lib/meal-summary";
import { LoadingAnimation } from "./loading-state";
import { MemoryHeader } from "./memory-header";
import { restaurantLinks } from "../lib/restaurant-profile";
import { RejectedMeal, saveMeal, uploadRemaining, type PendingPhotos } from "../lib/meal-save";
import ReceiptEntry, { type ScanResult } from "./receipt-entry";
import AmountInput from "./amount-input";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownWideNarrow, X, ArrowLeft, ChevronLeft, ChevronRight, Search, Star, History, MapPin, Utensils, ShoppingBag, Heart, ImagePlus, List, MoreHorizontal, Pencil, Plus, Settings, SlidersHorizontal } from "lucide-react";
import { apiUrl, pageAsset } from "../lib/client-urls";
import { collectionFetch } from "../lib/client-api";
import { districtNames, districtValues, isDistrict, type District } from "../lib/districts";
import { normalizedRestaurantName, restaurantNameSimilarity } from "../lib/restaurant-match";
import { splitFoodItems } from "../lib/food-items";
import { defaultTagColor, tagColors, tagStyle } from "../lib/tag-colors";
import LocationPicker from "./location-picker";
import { ReviewCardsSkeleton } from "./loading-state";
import RestaurantProfilePanel from "./restaurant-profile-panel";
import type { RestaurantProfile } from "../lib/restaurant-profile";
import type { CollectionSummary, CollectionTag } from "./collection-app";

type Channel = "keeta" | "foodpanda" | "takeaway" | "dine_in";
type Status = "none" | "favorite" | "blacklist";
type Photo = { id: string; url: string; name: string };
type Opinion = { id: string; reviewId: string; authorId: string | null; authorName: string | null; authorPictureUrl: string | null; comment: string; score: number | null; selectedFoods: string[] | null; createdAt: string; updatedAt: string };
export type Review = {
  restaurantId?: string | null; restaurantProfile?: RestaurantProfile | null;
  id: string; diningDate: string; restaurant: string; food: string; comment: string;
  score: number | null; channel: Channel; status: Status; orderNumber: string;
  amountCents: number | null; district: District | null; photos: Photo[]; tagIds: string[]; opinions: Opinion[]; createdBy: string | null;
};
type Draft = Omit<Review, "id" | "photos" | "district" | "opinions" | "createdBy" | "restaurantId" | "restaurantProfile"> & { district: District | ""; selectedFoods: string[] };
type ToolInput = Pick<Draft, "diningDate" | "restaurant" | "food" | "comment" | "channel"> & {
  score: number; district: District; orderNumber?: string; amountHKD?: number; selectedFoods?: string[];
};
type ModelContext = { registerTool: (tool: { name: string; description: string; inputSchema: object; annotations?: object; execute: (input: ToolInput) => Promise<object> }) => Promise<unknown> };

const channelNames: Record<Channel, string> = { keeta: "Keeta", foodpanda: "foodpanda", takeaway: "外賣自取", dine_in: "堂食" };
const recentDistrictsKey = "closerice_recent_districts";
function readRecentDistricts(): District[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(recentDistrictsKey) ?? "[]");
    return Array.isArray(stored) ? [...new Set(stored.filter(isDistrict))].slice(0, 3) : [];
  } catch { return []; }
}
const todayHK = () => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Hong_Kong", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
};
const blankDraft = (): Draft => ({ diningDate: todayHK(), restaurant: "", food: "", comment: "", score: null, channel: "dine_in", status: "none", orderNumber: "", amountCents: null, district: "", tagIds: [], selectedFoods: [] });
const money = (cents: number | null) => cents === null ? "" : `HK$${(cents / 100).toFixed(2)}`;
function matches(visit: Review, query: string) {
  return [visit.restaurant, visit.district && districtNames[visit.district], visit.food,
    ...visit.opinions.filter(shared).flatMap(o => [o.authorName, o.comment, ...(o.selectedFoods ?? [])])]
    .some(value => value?.toLocaleLowerCase().includes(query));
}
const ratingSummary = (visits: Review[]) => {
  const ratings = visits.flatMap((visit) => visit.opinions.map((opinion) => opinion.score)).filter((score): score is number => score !== null);
  return ratings.length ? `${(ratings.reduce((sum, score) => sum + score, 0) / ratings.length).toFixed(1)} ★ · ${ratings.length} 個評分` : "未評分";
};
function RatingStars({ score }: { score: number | null }) {
  if (score === null) return <span className="rating-unrated">未評分</span>;
  return <span className="rating-stars" key={score} aria-hidden="true">{[1, 2, 3, 4, 5].map((star) => <span className="rating-star" key={star}><span className="rating-star-empty">★</span><span className="rating-star-fill" style={{ width: `${Math.max(0, Math.min(1, score - star + 1)) * 100}%` }}>★</span></span>)}</span>;
}

function RatingInput({ value, onChange }: { value: number | null; onChange: (score: number | null) => void }) {
  return <div className="rating-input" role="group" aria-label="你的評分">
    <div className="rating-input-preview">{value === null ? <span className="rating-stars rating-stars-empty" aria-hidden="true">★★★★★</span> : <RatingStars score={value} />}<strong aria-live="polite">{value === null ? "未評分" : `${value.toFixed(1)} / 5`}</strong></div>
    <div className="rating-input-controls">
      <button type="button" className="rating-step" aria-label="減少半星" disabled={value === null || value <= 0.5} onClick={() => onChange(Math.max(0.5, (value ?? 0.5) - 0.5))}>−</button>
      <input type="range" min="0.5" max="5" step="0.5" value={value ?? 0.5} onChange={(event) => onChange(Number(event.target.value))} aria-label="滑動選擇評分，半星為單位" aria-valuetext={value === null ? "未評分" : `${value} 星`} />
      <button type="button" className="rating-step" aria-label="增加半星" disabled={value === 5} onClick={() => onChange(Math.min(5, (value ?? 0) + 0.5))}>＋</button>
    </div>
    {value !== null && <button type="button" className="rating-clear" onClick={() => onChange(null)}>清除評分</button>}
  </div>;
}
function AuthorAvatar({ name, pictureUrl }: { name: string; pictureUrl: string | null }) {
  const [imageFailed, setImageFailed] = useState(false);
  return pictureUrl && !imageFailed ? <img className="author-avatar" src={pictureUrl} alt="" referrerPolicy="no-referrer" onError={() => setImageFailed(true)} /> : <span className="author-avatar author-avatar-fallback" aria-hidden="true">{name.trim().slice(0, 1) || "?"}</span>;
}
const restaurantKey = (review: Pick<Review, "restaurant" | "district" | "restaurantId">) => review.restaurantId ?? `${normalizedRestaurantName(review.restaurant)}::${review.district ?? ""}`;
type RestaurantGroup = { key: string; visits: Review[] };
function groupByRestaurant(visits: Review[]): RestaurantGroup[] {
  const groups = new Map<string, RestaurantGroup>();
  for (const visit of visits) {
    const key = restaurantKey(visit);
    const group = groups.get(key);
    if (group) group.visits.push(visit);
    else groups.set(key, { key, visits: [visit] });
  }
  return [...groups.values()];
}

function FoodPicker({ food, selected, onChange }: { food: string; selected: string[]; onChange: (value: string[]) => void }) {
  const items = splitFoodItems(food);
  if (!items.length) return null;
  return <fieldset className="food-picker"><legend>今次評價的食物</legend><p>勾選你想評價的食物。</p><div className="food-picker-options">{items.map((item) => <label key={item}><input type="checkbox" checked={selected.includes(item)} onChange={() => onChange(selected.includes(item) ? selected.filter((value) => value !== item) : [...selected, item])} /><span>{item}</span></label>)}</div></fieldset>;
}

function TagPicker({ tags, selected, onChange, onManage }: { tags: CollectionTag[]; selected: string[]; onChange: (value: string[]) => void; onManage: () => void }) {
  return <div className="field"><div className="tag-picker-title"><span>我的標記</span><button type="button" className="button secondary tag-manage-trigger" onClick={onManage}>＋ 自訂標籤</button></div><div className="tag-options">{tags.map((tag) => <button type="button" key={tag.id} className={`tag-choice ${selected.includes(tag.id) ? "selected" : ""}`} style={selected.includes(tag.id) ? tagStyle(tag.color) : undefined} aria-pressed={selected.includes(tag.id)} onClick={() => onChange(selected.includes(tag.id) ? selected.filter((id) => id !== tag.id) : [...selected, tag.id])}>{tag.name}</button>)}</div></div>;
}

async function compressFoodPhoto(file: File): Promise<Blob> {
  if (file.size <= 850 * 1024) return file;
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const ratio = Math.min(1, 1400 / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * ratio));
    canvas.height = Math.max(1, Math.round(image.height * ratio));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("無法處理相片，請換一張再試。");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.82, 0.7, 0.55, 0.4]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
      if (blob && blob.size <= 850 * 1024) return blob;
    }
    throw new Error("相片仍然太大，請換一張再試。");
  } finally {
    image.close();
  }
}

function MobileIntro({ viewer }: { viewer: boolean }) {
  const [closed, setClosed] = useState(() => {
    try { return localStorage.getItem("closerice-intro-closed") === "1"; }
    catch { return false; }
  });
  if (closed) return null;
  return <aside className="mobile-intro">
    <img src={pageAsset("shared-table.webp")} alt="" />
    <div><strong>我哋嘅食評簿</strong>
      <p>{viewer ? "撳餐廳睇大家嘅食評。" : <>撳餐廳睇大家嘅食評<br/>撳「新增」記低一餐</>}</p>
    </div>
    <button type="button" aria-label="關閉使用提示" onClick={() => {
      setClosed(true);
      try { localStorage.setItem("closerice-intro-closed", "1"); } catch { /* Private storage may be unavailable. */ }
    }}><X size={17}/></button>
  </aside>;
}

export default function ReviewApp({ mobile, collection, collections, onSelectCollection, user, tags, labelsLoading, onCreateTag, onUpdateTag, onDeleteTag }: {
  mobile: boolean;
  collection: CollectionSummary;
  collections: CollectionSummary[];
  onSelectCollection: (id: string) => void;
  user: { id: string; email: string; name: string; pictureUrl: string | null };
  tags: CollectionTag[];
  labelsLoading: boolean;
  onCreateTag: (name: string, color: string) => Promise<string>;
  onUpdateTag: (id: string, name: string, color: string) => Promise<void>;
  onDeleteTag: (id: string) => Promise<void>;
}) {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [mealKind, setMealKind] = useState<"all" | "in" | "out">("all");
  const [highest, setHighest] = useState(false);
  const [choosing, setChoosing] = useState(true);
  const [channelFilter, setChannelFilter] = useState("all");
  const [districtFilter, setDistrictFilter] = useState("all");
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selectedRestaurant, setSelectedRestaurant] = useState<string | null>(null);
  const [openReviewMenuId, setOpenReviewMenuId] = useState<string | null>(null);
  const [recentDistricts, setRecentDistricts] = useState<District[]>(readRecentDistricts);
  const [newTagName, setNewTagName] = useState("");
  const [newTagColor, setNewTagColor] = useState<string>(defaultTagColor);
  const [tagManagerOpen, setTagManagerOpen] = useState(false);
  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const [tagBusy, setTagBusy] = useState(false);
  const [tagError, setTagError] = useState("");
  const [open, setOpen] = useState(() => typeof window !== "undefined" && collection.role !== "viewer" && new URLSearchParams(window.location.search).get("view") === "new");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [opinionVisitId, setOpinionVisitId] = useState<string | null>(null);
  const [editingOpinionId, setEditingOpinionId] = useState<string | null>(null);
  const [opinionDraft, setOpinionDraft] = useState<{ comment: string; score: number | null; tagIds: string[]; selectedFoods: string[] }>({ comment: "", score: null, tagIds: [], selectedFoods: [] });
  const [opinionSaving, setOpinionSaving] = useState(false);
  const [suggestionsDismissed, setSuggestionsDismissed] = useState(false);
  const [draft, setDraft] = useState<Draft>(blankDraft);
  const [files, setFiles] = useState<File[]>([]);
  const [existingPhotos, setExistingPhotos] = useState<Photo[]>([]);
  const [saving, setSaving] = useState(false);
  const [viewingPhotos, setViewingPhotos] = useState<{ review: Review; index: number } | null>(null);
  // Keep the form actions in the visible phone viewport when the keyboard covers the layout viewport.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!open || !viewport) return;
    const overlay = document.querySelector<HTMLElement>(".entry-overlay");
    if (!overlay) return;
    function sizeEntry() {
      const keyboard = viewport!.scale === 1 && window.innerHeight - viewport!.height > 110;
      overlay!.style.setProperty("--keyboard-height", keyboard ? viewport!.height + "px" : "");
      overlay!.style.setProperty("--keyboard-offset", keyboard ? viewport!.offsetTop + "px" : "");
    }
    sizeEntry();
    viewport.addEventListener("resize", sizeEntry);
    viewport.addEventListener("scroll", sizeEntry);
    return () => {
      viewport.removeEventListener("resize", sizeEntry);
      viewport.removeEventListener("scroll", sizeEntry);
    };
  }, [open]);
  const [scanning, setScanning] = useState(false);
  const [extras, setExtras] = useState(false);
  const [pending, setPending] = useState<PendingPhotos[]>([]);
  const [retrying, setRetrying] = useState(false);
  const submission = useRef<string | null>(null);
  const locked = useRef(false);
  const manual = useRef(new Set<keyof Draft>());
  const [didScan, setDidScan] = useState(false);
  const [checkDate, setCheckDate] = useState(false);
  const [scanned, setScanned] = useState<(keyof Draft)[]>([]);
  const [uncertain, setUncertain] = useState(false);
  function resetEntry(fields: (keyof Draft)[] = []) {
    setChoosing(!fields.length);
    manual.current = new Set(fields);
    submission.current = null;
    setScanning(false); setDidScan(false); setCheckDate(false); setScanned([]); setExtras(false); setUncertain(false); setMessage("");
  }
  function source(field: keyof Draft) {
    if (didScan && (field === "restaurant" || field === "food" || field === "district" || field === "diningDate") && !draft[field]) {
      return <small className="missing-source">請補上</small>;
    }
    if (field === "diningDate" && checkDate) return <small className="check-date">請核對</small>;
    return scanned.includes(field) ? <small className="scan-source">掃描</small> : null;
  }
  function closeEntry() {
    if (locked.current) return;
    setOpen(false); setFiles([]); setError(""); resetEntry();
  }

  useEffect(() => {
    if (!message) return;
    const timeout = window.setTimeout(() => setMessage(""), 5000);
    return () => window.clearTimeout(timeout);
  }, [message]);

  useEffect(() => {
    if (!viewingPhotos) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setViewingPhotos(null);
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        setViewingPhotos((current) => current ? {
          ...current,
          index: (current.index + (event.key === "ArrowRight" ? 1 : -1) + current.review.photos.length) % current.review.photos.length,
        } : null);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [viewingPhotos]);

  useEffect(() => {
    if (!openReviewMenuId) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest(".review-menu")) setOpenReviewMenuId(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpenReviewMenuId(null); };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [openReviewMenuId]);

  const loadReviews = useCallback(async () => {
    try {
      const response = await collectionFetch("/api/reviews", collection.id);
      const data = await response.json() as { reviews: Review[]; error?: string };
      if (!response.ok) throw new Error(data.error ?? "讀取失敗");
      setReviews(data.reviews.map((review) => ({ ...review, photos: review.photos.map((photo) => ({ ...photo, url: apiUrl(photo.url) })) })));
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "暫時無法讀取紀錄。");
    } finally {
      setLoading(false);
    }
  }, [collection.id]);

  useEffect(() => { void Promise.resolve().then(() => loadReviews()); }, [loadReviews]);
  useEffect(() => { void Promise.resolve().then(() => setSelectedRestaurant(null)); }, [collection.id]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has("view")) { url.searchParams.delete("view"); window.history.replaceState(null, "", url); }
  }, []);

  useEffect(() => {
    const onSaved = (event: Event) => {
      if ((event as CustomEvent<{ collectionId: string }>).detail.collectionId !== collection.id) return;
      void loadReviews();
      setMessage("AI 食評已儲存。訂單截圖沒有上載。");
    };
    window.addEventListener("closerice-review-saved", onSaved);
    return () => window.removeEventListener("closerice-review-saved", onSaved);
  }, [collection.id, loadReviews]);

  useEffect(() => {
    const context = (document as Document & { modelContext?: ModelContext }).modelContext;
    if (!context?.registerTool || collection.role === "viewer") return;
    void context.registerTool({
      name: "save_closerice_review",
      description: `把用戶在聊天中提供的食評直接儲存到 Closerice「${collection.name}」群組。先與用戶確認群組。可從訂單截圖讀取可見的餐廳、食物、日期、平台、訂單號、金額及分店地區；截圖只作讀取，不會上載或儲存。完整日期或地區缺失時先問用戶；評語和評分只用用戶親自提供的內容，不要猜測。資料齊全後一次儲存。`,
      inputSchema: {
        type: "object",
        properties: {
          diningDate: { type: "string", description: "完整且確定的用餐日期，YYYY-MM-DD；日期不完整時先問用戶" },
          restaurant: { type: "string", description: "截圖上可見的餐廳名稱" },
          food: { type: "string", description: "截圖上可見的食物或餐點，保留原文" },
          comment: { type: "string", description: "只填使用者親自描述的感想，不要從收據推測" },
          score: { type: "number", minimum: 0.5, maximum: 5, multipleOf: 0.5, description: "使用者親自提供的 0.5 至 5 分評分，半星為單位" },
          channel: { type: "string", enum: ["keeta", "foodpanda", "takeaway", "dine_in"] },
          district: { type: "string", enum: [...districtValues], description: "用餐地點：可選香港各區內的具體地點，例如旺角、油麻地、佐敦和尖沙咀；舊紀錄亦可沿用18區。圖片沒有明確分店或地址時，先問用戶。" },
          orderNumber: { type: "string", description: "截圖上可見的訂單編號" },
          amountHKD: { type: "number", description: "實付總額（港幣），只在清楚顯示時填寫" },
          selectedFoods: { type: "array", items: { type: "string" }, description: "使用者明確評價的食物；未指定時代表整份訂單" },
        }, required: ["diningDate", "restaurant", "food", "comment", "score", "channel", "district"], additionalProperties: false,
      },
      annotations: { readOnlyHint: false },
      execute: async (input) => {
        if (localStorage.getItem("closerice_collection_id") !== collection.id) {
          return { saved: false, error: "所選食評群組已改變，請重新選擇群組並重試。" };
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(input.diningDate) || !input.restaurant?.trim() || !input.food?.trim() || !Number.isInteger(input.score * 2) || input.score < 0.5 || input.score > 5 || !(input.channel in channelNames) || !isDistrict(input.district)) {
          return { saved: false, error: "資料未齊全，請先向用戶確認日期、餐廳、食物、地區、用餐方式和評分。" };
        }
        const amountCents = typeof input.amountHKD === "number" && Number.isFinite(input.amountHKD) && input.amountHKD >= 0 ? Math.round(input.amountHKD * 100) : null;
        const response = await collectionFetch("/api/agent/reviews", collection.id, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            diningDate: input.diningDate,
            restaurant: input.restaurant,
            food: input.food,
            comment: input.comment,
            score: input.score,
            channel: input.channel,
            district: input.district,
            selectedFoods: input.selectedFoods,
            orderNumber: input.orderNumber ?? "",
            amountCents,
          }),
        });
        const result = await response.json() as { id?: string; error?: string };
        if (!response.ok || !result.id) return { saved: false, error: result.error ?? "儲存失敗，請稍後再試。" };
        window.dispatchEvent(new CustomEvent("closerice-review-saved", { detail: { collectionId: collection.id } }));
        return { saved: true, id: result.id, result: "食評已儲存到 Closerice，共享紀錄已更新；訂單截圖沒有上載。" };
      },
    }).catch((cause) => console.warn("Site tool unavailable", cause));
  }, [collection.id, collection.name, collection.role]);

  const activeTagIds = useMemo(() => selectedTagIds.filter((id) => tags.some((tag) => tag.id === id)), [selectedTagIds, tags]);
  function toggleTagFilter(id: string) {
    setSelectedTagIds((old) => old.includes(id) ? old.filter((value) => value !== id) : [...old, id]);
  }
  function rememberDistrict(value: District) {
    setRecentDistricts((old) => {
      const next = [value, ...old.filter((item) => item !== value)].slice(0, 3);
      try { localStorage.setItem(recentDistrictsKey, JSON.stringify(next)); } catch { /* Storage may be disabled. */ }
      return next;
    });
  }
  const allRestaurantGroups = useMemo(() => groupByRestaurant(reviews), [reviews]);
  const restaurantGroups = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return allRestaurantGroups.flatMap(group => {
      const visits = group.visits.filter(visit =>
        (!query || matches(visit, query))
        && (mealKind === "all" || (visit.channel === "dine_in") === (mealKind === "in"))
        && (channelFilter === "all" || visit.channel === channelFilter)
        && (districtFilter === "all" || (districtFilter === "unclassified" ? !visit.district : visit.district === districtFilter))
        && (!activeTagIds.length || activeTagIds.some(id => visit.tagIds.includes(id))));
      return visits.length ? [{ ...group, matching: visits, average: averageScore(group.visits) }] : [];
    }).sort((a,b) => (highest && (b.average ?? 0) - (a.average ?? 0)) ||
      b.matching[0].diningDate.localeCompare(a.matching[0].diningDate));
  }, [allRestaurantGroups, search, channelFilter, districtFilter, activeTagIds, mealKind, highest]);
  const selectedGroup = allRestaurantGroups.find((group) => group.key === selectedRestaurant);
  const suggestedGroups = useMemo(() => {
    return allRestaurantGroups.map((group) => ({
      group,
      score: restaurantNameSimilarity(draft.restaurant, group.visits[0].restaurant),
    })).filter(({ score }) => score > 0)
      .sort((first, second) => {
        const firstSameDistrict = Number(Boolean(draft.district) && first.group.visits[0].district === draft.district);
        const secondSameDistrict = Number(Boolean(draft.district) && second.group.visits[0].district === draft.district);
        return secondSameDistrict - firstSameDistrict || second.score - first.score;
      })
      .slice(0, 4)
      .map(({ group }) => group);
  }, [allRestaurantGroups, draft.restaurant, draft.district]);

  function startNew() { if (collection.role === "viewer" || open || locked.current) return; resetEntry(); setDraft(blankDraft()); setFiles([]); setEditingId(null); setSuggestionsDismissed(false); setExistingPhotos([]); setViewingPhotos(null); setOpen(true); setError(""); }
  function showReviews() { if (locked.current) return; closeEntry(); setOpinionVisitId(null); setTagManagerOpen(false); setFiltersOpen(false); setViewingPhotos(null); setSelectedRestaurant(null); setHighest(false); setMealKind("all"); setChannelFilter("all"); setDistrictFilter("all"); setSelectedTagIds([]); setSearch(""); setError(""); window.scrollTo({ top: 0, behavior: "auto" }); }
  function startRepeat(review: Review) {
    if (collection.role === "viewer") return;
    resetEntry(["restaurant", "district", "channel", "food"]);
    setDraft({ ...blankDraft(), restaurant: review.restaurant, district: review.district ?? "", food: review.food, selectedFoods: splitFoodItems(review.food), channel: review.channel });
    setEditingId(null); setSuggestionsDismissed(true); setExistingPhotos([]); setFiles([]); setViewingPhotos(null); setError(""); setOpen(true);
  }
  function chooseRestaurant(review: Review) {
    change("restaurant", review.restaurant); change("district", review.district ?? "");
    setSuggestionsDismissed(true);
  }
  function startEdit(review: Review) { resetEntry(); setChoosing(false); setExtras(true); const ownOpinion = review.opinions.find((opinion) => opinion.authorId === user.id); setDraft({ diningDate: review.diningDate, restaurant: review.restaurant, food: review.food, comment: ownOpinion?.comment ?? "", score: ownOpinion?.score ?? null, channel: review.channel, status: "none", orderNumber: review.orderNumber, amountCents: review.amountCents, district: review.district ?? "", tagIds: review.tagIds, selectedFoods: ownOpinion?.selectedFoods ?? splitFoodItems(review.food) }); setEditingId(review.id); setExistingPhotos(review.photos); setFiles([]); setOpen(true); setError(""); }
  function startOpinion(review: Review, opinion?: Opinion) {
    setOpinionVisitId(review.id);
    setEditingOpinionId(opinion?.id ?? null);
    setOpinionDraft({ comment: opinion?.comment ?? "", score: opinion?.score ?? null, tagIds: review.tagIds, selectedFoods: opinion?.selectedFoods ?? splitFoodItems(review.food) });
    setNewTagName("");
    setError("");
  }
  function change<K extends keyof Draft>(key: K, value: Draft[K]) {
    if (key === "diningDate") setCheckDate(false);
    manual.current.add(key);
    setScanned(keys => keys.filter(k => k !== key));
    setDraft(old => key === "food" ? { ...old, food: value as string, selectedFoods: splitFoodItems(value as string) } : { ...old, [key]: value });
  }
  function applyScan(scan: ScanResult) {
    setChoosing(false);
    setDidScan(true);
    setCheckDate(!scan.diningDate && !manual.current.has("diningDate"));
    const values: Partial<Draft> = {};
    const keys: (keyof Draft)[] = [];
    function fill<K extends keyof ScanResult>(key: K, value: Draft[K] | null) {
      if (value == null || value === "" || manual.current.has(key)) return;
      values[key] = value;
      keys.push(key);
    }
    fill("restaurant", scan.restaurant); fill("district", scan.district); fill("food", scan.food);
    fill("diningDate", scan.diningDate); fill("channel", scan.channel);
    fill("amountCents", scan.amountCents); fill("orderNumber", scan.orderNumber);
    if (values.food) values.selectedFoods = splitFoodItems(values.food);
    if (values.amountCents != null || values.orderNumber) setExtras(true);
    setScanned(previous => [...new Set([...previous, ...keys])]);
    setDraft(old => ({ ...old, ...values }));
    setSuggestionsDismissed(false);
    const missing = [!scan.restaurant && "餐廳名稱", !scan.district && "地區", !scan.food && "食物", !scan.diningDate && "用餐日期"].filter(Boolean);
    return (missing.length ? "未能辨認" + missing.join("、") + "。" : "") +
      (keys.length ? "已標示掃描資料，請核對後儲存。" : "保留原有資料，請手動核對。");
  }

  async function retryPhotos(batch: PendingPhotos) {
    if (locked.current) return;
    locked.current = true; setRetrying(true);
    try {
      const remaining = await uploadRemaining(collection.id, user.id, batch, compressFoodPhoto, true);
      setPending(old => old.flatMap(item => item === batch ? remaining ? [remaining] : [] : [item]));
      if (!remaining) setMessage("相片已上載。");
      await loadReviews();
    } finally { locked.current = false; setRetrying(false); }
  }

  async function saveReview(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (choosing || locked.current || scanning || collection.role === "viewer") return;
    setError("");
    if (!draft.restaurant.trim() || !draft.food.trim()) { setError("請填寫餐廳名稱和食物。"); return; }
    if (!draft.district) { setError("請選擇地區。"); return; }
    if (!editingId && !draft.selectedFoods.length) { setError("請選擇至少一款你評價的食物。"); return; }
    locked.current = true; setSaving(true);
    try {
      const id = submission.current ??= editingId ?? crypto.randomUUID();
      const queue = files.map(file => ({ id: crypto.randomUUID(), file }));
      const { id: meal, recovered } = await saveMeal(collection.id, user.id, id, Boolean(editingId), draft, uncertain);
      rememberDistrict(draft.district);
      const remaining = await uploadRemaining(collection.id, user.id, { meal, queue }, compressFoodPhoto);
      setOpen(false); setFiles([]); setDraft(blankDraft()); setEditingId(null); setScanning(false);
      if (remaining) {
        setPending(old => [...old, remaining]);
        window.scrollTo({ top: 0 });
      }
      else setMessage(recovered ? "已找到先前儲存的紀錄，請核對內容。" : editingId ? "紀錄已更新。" : "已記低呢餐！");
      await loadReviews();
    } catch (cause) {
      setUncertain(!editingId && !(cause instanceof RejectedMeal));
      setError(cause instanceof Error ? cause.message : "儲存失敗，請檢查連線。");
    } finally { locked.current = false; setSaving(false); }
  }

  async function deleteReview(review: Review) {
    if (review.opinions.some((opinion) => opinion.authorId !== user.id)) { setError("已有其他成員的食評，不能刪除整次用餐。"); return; }
    if (!window.confirm(`確定刪除「${review.restaurant}」的紀錄和相片？`)) return;
    try {
      const response = await collectionFetch(`/api/reviews/${review.id}`, collection.id, { method: "DELETE" });
      if (!response.ok) throw new Error("刪除失敗。");
      setReviews((old) => old.filter((item) => item.id !== review.id)); setMessage("紀錄已刪除。");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "刪除失敗。"); }
  }

  async function saveOpinion(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!opinionVisitId) return;
    if (collection.role !== "viewer" && !editingOpinionId && !opinionDraft.comment.trim() && opinionDraft.score === null) { setError("請填寫評語或選擇評分。"); return; }
    if (collection.role !== "viewer" && !opinionDraft.selectedFoods.length) { setError("請選擇至少一款你評價的食物。"); return; }
    setOpinionSaving(true); setError("");
    try {
      const labelsOnly = collection.role === "viewer";
      const endpoint = labelsOnly ? `/api/reviews/${opinionVisitId}/labels` : editingOpinionId ? `/api/opinions/${editingOpinionId}` : `/api/reviews/${opinionVisitId}/opinions`;
      const response = await collectionFetch(endpoint, collection.id, { method: labelsOnly || editingOpinionId ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(opinionDraft) });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "儲存食評及標記失敗。");
      setOpinionVisitId(null); setEditingOpinionId(null); setMessage(labelsOnly ? "你的個人標記已儲存。" : "你的食評及個人標記已儲存。");
      await loadReviews();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "儲存食評失敗。"); }
    finally { setOpinionSaving(false); }
  }

  async function deleteOpinion(opinion: Opinion) {
    if (!window.confirm("確定刪除你寫的食評和評分？")) return;
    try {
      const response = await collectionFetch(`/api/opinions/${opinion.id}`, collection.id, { method: "DELETE" });
      if (!response.ok) { const data = await response.json() as { error?: string }; throw new Error(data.error ?? "刪除食評失敗。"); }
      setOpinionVisitId(null); setEditingOpinionId(null); setMessage("你的食評已刪除。"); await loadReviews();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "刪除食評失敗。"); }
  }

  async function deletePhoto(photo: Photo) {
    if (!window.confirm("確定移除此相片？")) return;
    try {
      const response = await collectionFetch(`/api/photos/${photo.id}`, collection.id, { method: "DELETE" });
      if (!response.ok) throw new Error("移除相片失敗。");
      setExistingPhotos((old) => old.filter((item) => item.id !== photo.id));
      await loadReviews();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "移除相片失敗。"); }
  }

  function openTagManager(tag?: CollectionTag) {
    setEditingTagId(tag?.id ?? null);
    setNewTagName(tag?.name ?? "");
    setNewTagColor(tag?.color ?? defaultTagColor);
    setTagError("");
    setTagManagerOpen(true);
  }

  async function saveTag(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newTagName.trim()) return;
    setTagBusy(true); setTagError("");
    try {
      if (editingTagId) await onUpdateTag(editingTagId, newTagName.trim(), newTagColor);
      else {
        const id = await onCreateTag(newTagName.trim(), newTagColor);
        if (opinionVisitId) setOpinionDraft((old) => ({ ...old, tagIds: [...old.tagIds, id] }));
        else if (open) setDraft((old) => ({ ...old, tagIds: [...old.tagIds, id] }));
      }
      setEditingTagId(null); setNewTagName(""); setNewTagColor(defaultTagColor); setTagManagerOpen(false);
      await loadReviews();
    } catch (cause) { setTagError(cause instanceof Error ? cause.message : "儲存標籤失敗。"); }
    finally { setTagBusy(false); }
  }

  async function removeTag(tag: CollectionTag) {
    if (!window.confirm(`刪除「${tag.name}」？這個標籤會從你已標記的食評移除。`)) return;
    setTagBusy(true); setTagError("");
    try {
      await onDeleteTag(tag.id);
      setOpinionDraft((old) => ({ ...old, tagIds: old.tagIds.filter((id) => id !== tag.id) }));
      setDraft((old) => ({ ...old, tagIds: old.tagIds.filter((id) => id !== tag.id) }));
      if (editingTagId === tag.id) { setEditingTagId(null); setNewTagName(""); setNewTagColor(defaultTagColor); }
      await loadReviews();
    } catch (cause) { setTagError(cause instanceof Error ? cause.message : "刪除標籤失敗。"); }
    finally { setTagBusy(false); }
  }

  const contentLoading = loading || labelsLoading;
  const activeFilterCount = Number(districtFilter !== "all") + Number(channelFilter !== "all") + activeTagIds.length;
  const editingOpinion = reviews.find((review) => review.id === opinionVisitId)?.opinions.find((opinion) => opinion.id === editingOpinionId);
  function clearFilters() { setDistrictFilter("all"); setMealKind("all"); setChannelFilter("all"); setSelectedTagIds([]); }

  return <main className={`shell review-app${selectedGroup ? " restaurant-detail-view" : ""}`}>
    <MemoryHeader detail={!!selectedGroup} user={user} current={collection} groups={collections} select={onSelectCollection} add={startNew} />
    {pending.map(batch => <div key={batch.queue[0].id} className="upload-warning" role="alert">
      <span>已記低呢餐；有相片未上載（{batch.queue.length}）<small>{reviews.find(v => v.id === batch.meal)?.restaurant} · {batch.queue[0].file.name}</small><small>請在離開本頁前重試。</small></span>
      <button className="button secondary" disabled={retrying} onClick={() => void retryPhotos(batch)}>重試上載</button>
      <button className="icon-button" disabled={retrying} aria-label="略過未上載的相片" onClick={() => setPending(old => old.filter(item => item !== batch))}>×</button>
    </div>)}
    {message && <div className="toast" role="status"><LoadingAnimation />{message}</div>}
    {error && !open && <div className="notice error" role="alert">{error}</div>}
    {selectedGroup ? <section className="restaurant-detail" aria-label={`${selectedGroup.visits[0].restaurant}的食評`}>
      <button type="button" className="restaurant-back" onClick={() => { setSelectedRestaurant(null); window.scrollTo({ top: 0, behavior: "auto" }); }}><ArrowLeft size={20} aria-hidden="true" /> 返回餐廳列表</button>
      <div className="branch-stack" key={selectedGroup.key}>
      <BranchPhotos visits={selectedGroup.visits} view={(review,index) => setViewingPhotos({review,index})}/>
      <div className="restaurant-detail-head">
        <p className="restaurant-detail-context">{collection.name} · {selectedGroup.visits[0].district ? districtNames[selectedGroup.visits[0].district] : "未分類"}</p>
        <h1>{selectedGroup.visits[0].restaurant}</h1>
        <div className="restaurant-summary-row"><p className="restaurant-average">{ratingSummary(selectedGroup.visits)}</p><p className="restaurant-visit-meta">{selectedGroup.visits.length} 次用餐 · 最近 {selectedGroup.visits[0].diningDate}</p></div>
        <div className="restaurant-detail-actions">
        <RestaurantProfilePanel key={selectedGroup.key} profile={selectedGroup.visits[0].restaurantProfile ?? null} name={selectedGroup.visits[0].restaurant} district={selectedGroup.visits[0].district ? districtNames[selectedGroup.visits[0].district] : ""} collectionId={collection.id} canEdit={collection.role !== "viewer"} onSaved={async () => { await loadReviews(); setMessage("餐廳資料已更新。"); }} />
        {collection.role !== "viewer" && <button type="button" className="button primary restaurant-detail-repeat" onClick={() => startRepeat(selectedGroup.visits[0])}><Plus size={16} aria-hidden="true" />再記一餐</button>}
        </div>
      </div>
      <BranchDishes visits={selectedGroup.visits} compact={mobile} />
      </div>
      <h3 className="visit-heading">每次用餐</h3>
      <div className="list visit-list">{selectedGroup.visits.map((review) => {
        const ownOpinion = review.opinions.find((opinion) => opinion.authorId === user.id);
        const canEditVisit = collection.role !== "viewer" && review.createdBy === user.id;
        const visitMenu = canEditVisit && <div className="review-menu"><button type="button" className="review-menu-trigger" aria-label={`${review.diningDate} 用餐紀錄選項`} aria-haspopup="menu" aria-expanded={openReviewMenuId === review.id} onClick={() => setOpenReviewMenuId(openReviewMenuId === review.id ? null : review.id)}><MoreHorizontal size={21} aria-hidden="true" /></button>{openReviewMenuId === review.id && <div className="review-menu-panel" role="menu"><button type="button" role="menuitem" onClick={() => { setOpenReviewMenuId(null); startEdit(review); }}>編輯用餐資料</button><button type="button" role="menuitem" className="review-menu-danger" onClick={() => { setOpenReviewMenuId(null); void deleteReview(review); }}>刪除用餐紀錄</button></div>}</div>;
        return <article className="card" id={"visit-" + review.id} tabIndex={-1} key={review.id}><div className="card-body">
          <div className="card-top"><div><h2>{review.diningDate}</h2><p className="meta">{review.district ? districtNames[review.district] : "未分類"} · {channelNames[review.channel]} {review.amountCents !== null && `· ${money(review.amountCents)}`}</p></div><div className="visit-top-actions">{!review.orderNumber && visitMenu}</div></div>
          <p className="food">{review.food}</p>
          {review.tagIds.length > 0 && <div className="tag-chips">{tags.filter((tag) => review.tagIds.includes(tag.id)).map((tag) => <button className="tag-chip" style={tagStyle(tag.color)} key={tag.id} onClick={() => { setSelectedTagIds([tag.id]); setSelectedRestaurant(null); }}>{tag.name}</button>)}</div>}
          {review.orderNumber && <div className="visit-order-row"><p className="meta">訂單：{review.orderNumber}</p>{visitMenu}</div>}
          {review.photos.length > 0 && <div className="visit-photo-thumbnails" aria-label={`${review.restaurant}的食物相片`}>
            {review.photos.slice(0, 5).map((photo, index) => <button type="button" className="visit-photo-thumbnail" key={photo.id} onClick={() => setViewingPhotos({ review, index })} aria-label={`放大第 ${index + 1} 張食物相片，共 ${review.photos.length} 張`}><img src={photo.url} alt="" loading="lazy" decoding="async" /></button>)}
          </div>}
          <div className="opinion-list" aria-label="這次用餐的食評">{review.opinions.some(shared) ? review.opinions.filter(shared).map((opinion) => {
            const authorName = opinion.authorName?.trim() || (opinion.authorId ? "成員" : "舊紀錄");
            return <div className="opinion-item" key={opinion.id}>
              <AuthorAvatar name={authorName} pictureUrl={opinion.authorPictureUrl} />
              <div className="opinion-content">
                <div className="opinion-head"><strong>{authorName}</strong><span className="score" aria-label={opinion.score === null ? "未評分" : `${opinion.score} 分（滿分 5 分）`}><RatingStars score={opinion.score} />{opinion.score !== null && <span className="rating-score-number">{opinion.score.toFixed(1)}</span>}</span></div>
                <div className="opinion-body">
                  <div className="opinion-copy">{opinion.selectedFoods && <p className="opinion-foods">食物：{opinion.selectedFoods.join("、")}</p>}{opinion.comment && <p className="comment">{opinion.comment}</p>}</div>
                  {collection.role !== "viewer" && opinion.authorId === user.id && <button type="button" className="opinion-edit-button" aria-label={`編輯 ${authorName} 的食評`} onClick={() => startOpinion(review, opinion)}><Pencil size={17} aria-hidden="true" /></button>}
                </div>
              </div>
            </div>;
          }) : <p className="opinion-empty">暫時未有評語。</p>}</div>
          {((collection.role !== "viewer" && (!ownOpinion || !shared(ownOpinion))) || collection.role === "viewer") && <div className="card-bottom"><button type="button" className="button secondary add-opinion" onClick={() => startOpinion(review, ownOpinion)}>{collection.role === "viewer" ? "編輯我的標記" : "＋ 加入我的食評"}</button></div>}
        </div></article>;
      })}</div>
    </section> : <>
      {(!mobile || contentLoading || reviews.length > 0) && <>
      <section className="meal-search">
        <h1>食評簿</h1>
        <div className="toolbar compact-toolbar">
          <label className="memory-search">
            <Search size={20} aria-hidden="true" />
            <input type="search" className="search" aria-label="搜尋餐廳、地區、食物、成員或評語" placeholder="搵餐廳、地區、菜式…" value={search} onChange={event => setSearch(event.target.value)} />
            {!search && <LoadingAnimation />}
          </label>
          <button className="filter-trigger" type="button" onClick={() => setFiltersOpen(true)}><SlidersHorizontal size={18} aria-hidden="true" />篩選{activeFilterCount > 0 && <span className="filter-count">{activeFilterCount}</span>}</button>
        </div>
      </section>
      <div className="meal-controls">
        <div role="group" aria-label="用餐類別">
          {(["all","in","out"] as const).map((kind,i) => <button type="button" key={kind} aria-pressed={mealKind === kind && channelFilter === "all"} onClick={() => { setMealKind(kind); setChannelFilter("all"); }}>{["全部","堂食","外賣"][i]}</button>)}
        </div>
        {mobile ? <label className="mobile-sort">
          <ArrowDownWideNarrow size={17} aria-hidden/>
          <select aria-label="排序" value={highest ? "score" : "recent"} onChange={event => setHighest(event.target.value === "score")}>
            <option value="recent">最近食過</option>
            <option value="score">高分優先</option>
          </select>
        </label> : <div role="group" aria-label="排序">
          <button type="button" aria-pressed={!highest} onClick={() => setHighest(false)}><History size={16}/>最近食過</button>
          <button type="button" aria-pressed={highest} onClick={() => setHighest(true)}><Star size={16}/>高分</button>
        </div>}
        <span role="status">{!contentLoading && `${restaurantGroups.length} 間餐廳`}</span>
      </div>
      </>}
      {mobile && reviews.length > 0 && !search && mealKind === "all" && !activeFilterCount && <MobileIntro viewer={collection.role === "viewer"} />}
      {contentLoading ? <ReviewCardsSkeleton /> : error && reviews.length === 0 ? <section className="no-results"><h2>暫時無法載入食評</h2><button type="button" className="button secondary" onClick={() => { setLoading(true); void loadReviews(); }}>重新載入</button></section> : reviews.length === 0 ? <section className="empty"><div className="empty-copy"><h2>第一餐，從這裏開始。</h2><p>{collection.role === "viewer" ? "群組有新紀錄時，就會在這裏顯示。" : "記低分店和菜式，等大家下次有得參考。"}</p>{collection.role !== "viewer" && <button className="button primary" onClick={startNew}>新增第一筆紀錄</button>}</div><img src={pageAsset(mobile ? "shared-table.webp" : "rice-friends.svg")} alt="" /></section> : restaurantGroups.length === 0 ? <section className="no-results"><Heart size={26} aria-hidden="true" /><h2>找不到餐廳</h2><p>試試其他搜尋字眼或篩選條件。</p><button className="button secondary" onClick={showReviews}>顯示全部</button></section>  : <section className="list restaurant-list" aria-label="餐廳列表">{restaurantGroups.map((group) => {
        const latest = group.matching[0];
        const visits = group.visits;
        const tagIds = new Set(visits.flatMap(visit => visit.tagIds));
        const query = search.trim().toLowerCase();
        const verdicts = recentFeedback(group.matching, query);
        const links = restaurantLinks(latest.restaurantProfile);
        const Mode = latest.channel === "dine_in" ? Utensils : ShoppingBag;
        const area = latest.district ? districtNames[latest.district] : "未分類";
        const cover = latest.photos[0];
        const groupTags = tags.filter(tag => tagIds.has(tag.id));
        const badges = groupTags.length > 0 && <span className="restaurant-badges" aria-label="我的餐廳標籤">
          {groupTags.map(t => <span className="restaurant-tag" style={tagStyle(t.color)} key={t.id}>{t.name}</span>)}
        </span>;
        return <article className="card restaurant-card" key={group.key}>
          <button type="button" className="restaurant-card-button" onClick={() => {
            setSelectedRestaurant(group.key); window.scrollTo({ top: 0 });
          }} aria-label={`查看 ${latest.restaurant} ${area} 的 ${visits.length} 次用餐`}>
            <span className="card-lead">
              {cover && <img className="meal-cover" loading="lazy" src={cover.url} alt="" />}
              <span className="card-facts">
                <span className="meal-top"><strong>{latest.restaurant}</strong>
                  {group.average !== null && <span className="branch-score" aria-label={`平均 ${group.average.toFixed(1)} 分`}><Star size={15} fill="currentColor"/>{group.average.toFixed(1)}</span>}
                </span>
                <span className="meal-where"><MapPin size={14}/>{area}<i/><Mode size={14}/>{channelNames[latest.channel]}</span>
                <span className="meal-dish">{latest.food}</span>
                {mobile && (verdicts.length > 0 || badges) && <span className="card-people">
                  {badges}
                  {verdicts.length > 0 && <span className="restaurant-contributor-avatars">
                    {verdicts.map(({ opinion }) => <AuthorAvatar key={opinion.id} name={opinion.authorName || "成員"} pictureUrl={opinion.authorPictureUrl}/>)}
                  </span>}
                </span>}
              </span>
            </span>
            {!mobile && verdicts.map(({ opinion, visit }) => {
              const name = opinion.authorName?.trim() || (opinion.authorId ? "成員" : "舊紀錄");
              const selected = opinion.selectedFoods?.join("、");
              return <span key={opinion.id} className="meal-verdict">
                <AuthorAvatar name={name} pictureUrl={opinion.authorPictureUrl}/>
                <span><b>{name}</b>{opinion.score !== null && <em>★ {opinion.score.toFixed(1)}</em>}
                  {selected && selected !== latest.food ? <small> · {selected}</small> : visit.id !== latest.id ? <small> · {visit.diningDate}</small> : null}
                  {opinion.comment.trim() && <span>{opinion.comment}</span>}
                </span>
              </span>;
            })}
            {!mobile && badges}
          </button>
          {!mobile && <div className="meal-foot">
            <time>{latest.diningDate}</time><span>·　{visits.length} 次用餐</span>
            {links.map(link => <a key={link.provider} href={link.url} target="_blank" rel="noopener noreferrer" aria-label={latest.restaurant + " " + link.label}><img src={pageAsset(link.icon)} alt="" /></a>)}
            <ChevronRight size={17} aria-hidden />
          </div>}
        </article>;
      })}</section>}
    </>}
    {filtersOpen && <div className="overlay filter-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setFiltersOpen(false); }}><section className="filter-dialog" onKeyDown={event => { if (event.key === "Escape" && event.currentTarget.contains(event.target as Node)) setFiltersOpen(false); }} ref={dialogFocus} role="dialog" aria-modal="true" aria-labelledby="filter-title"><div className="dialog-head"><div><h2 id="filter-title">篩選餐廳</h2><p className="hint">按地點、用餐方式或個人標籤尋找餐廳。</p></div><button className="icon-button" onClick={() => setFiltersOpen(false)} aria-label="關閉篩選">×</button></div><div className="filter-fields"><div className="field"><span>地點</span><LocationPicker value={districtFilter} recent={recentDistricts} allowAll allowUnclassified onChange={(value) => { setDistrictFilter(value); if (isDistrict(value)) rememberDistrict(value); }} /></div><div className="field filter-field-group"><span>用餐方式</span><div className="filter-toggle-row" role="group" aria-label="按用餐方式篩選">{Object.entries(channelNames).map(([key, name]) => <button type="button" className="filter-toggle" key={key} aria-pressed={channelFilter === key || (mealKind === "in" && key === "dine_in") || (mealKind === "out" && key !== "dine_in")} onClick={() => { setMealKind("all"); setChannelFilter(channelFilter === key || (mealKind === "in" && key === "dine_in") ? "all" : key); }}>{name}</button>)}</div></div><fieldset className="filter-tags"><legend>我的標籤</legend><p>可選多個；顯示符合任一標籤的餐廳。</p>{tags.length === 0 ? <p>你在這個群組尚未有個人標籤。</p> : <div className="filter-tag-options">{tags.map((tag) => <label key={tag.id}><input type="checkbox" checked={activeTagIds.includes(tag.id)} onChange={() => toggleTagFilter(tag.id)} />{tag.name}</label>)}</div>}</fieldset></div><div className="filter-actions"><button type="button" className="button secondary" onClick={clearFilters} disabled={activeFilterCount === 0 && mealKind === "all"}>清除篩選</button><button type="button" className="button primary" onClick={() => setFiltersOpen(false)}>顯示 {restaurantGroups.length} 間餐廳</button></div></section></div>}
    <nav className={`mobile-tabs ${collection.role === "viewer" ? "viewer-tabs" : ""}`} aria-label="底部分頁"><button type="button" className={`mobile-tab ${!open ? "active" : ""}`} aria-current={!open ? "page" : undefined} onClick={showReviews}><span className="mobile-tab-icon"><List size={22} strokeWidth={2.2} aria-hidden="true" /></span><span>食評</span></button>{collection.role !== "viewer" && <button type="button" className={`mobile-tab ${open ? "active" : ""}`} aria-current={open ? "page" : undefined} onClick={() => { setFiltersOpen(false); setOpinionVisitId(null); setTagManagerOpen(false); setViewingPhotos(null); startNew(); }}><span className="mobile-tab-icon"><Plus size={23} strokeWidth={2.4} aria-hidden="true" /></span><span>新增</span></button>}<a className="mobile-tab" href="/closerice/settings/"><span className="mobile-tab-icon"><Settings size={22} strokeWidth={2.2} aria-hidden="true" /></span><span>設定</span></a></nav>
    {viewingPhotos && <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setViewingPhotos(null); }}><section className="photo-dialog" ref={dialogFocus} role="dialog" aria-modal="true" aria-label={`${viewingPhotos.review.restaurant}的食物相片`}>
      <div className="dialog-head"><div><h2>{viewingPhotos.review.restaurant}的食物相片</h2><p className="hint">{viewingPhotos.index + 1} / {viewingPhotos.review.photos.length}</p></div><button type="button" className="icon-button" onClick={() => setViewingPhotos(null)} aria-label="關閉相片">×</button></div>
      <div className="photo-viewer-stage"><img src={viewingPhotos.review.photos[viewingPhotos.index].url} alt={`${viewingPhotos.review.restaurant}的食物相片，第 ${viewingPhotos.index + 1} 張`} />{viewingPhotos.review.photos.length > 1 && <><button type="button" className="photo-viewer-arrow previous" aria-label="上一張相片" onClick={() => setViewingPhotos((current) => current ? { ...current, index: (current.index - 1 + current.review.photos.length) % current.review.photos.length } : null)}><ChevronLeft size={26} aria-hidden="true" /></button><button type="button" className="photo-viewer-arrow next" aria-label="下一張相片" onClick={() => setViewingPhotos((current) => current ? { ...current, index: (current.index + 1) % current.review.photos.length } : null)}><ChevronRight size={26} aria-hidden="true" /></button></>}</div>
      {viewingPhotos.review.photos.length > 1 && <div className="photo-viewer-thumbnails" aria-label="選擇相片">{viewingPhotos.review.photos.map((photo, index) => <button type="button" className={`photo-viewer-thumbnail ${index === viewingPhotos.index ? "active" : ""}`} key={photo.id} onClick={() => setViewingPhotos((current) => current ? { ...current, index } : null)} aria-label={`查看第 ${index + 1} 張相片`} aria-current={index === viewingPhotos.index ? "true" : undefined}><img src={photo.url} alt="" loading="lazy" decoding="async" /></button>)}</div>}
    </section></div>}
    {opinionVisitId && <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpinionVisitId(null); }}><section className="dialog opinion-dialog" onKeyDown={event => { if (event.key === "Escape" && !opinionSaving) setOpinionVisitId(null); }} ref={dialogFocus} role="dialog" aria-modal="true" aria-labelledby="opinion-dialog-title">
      <div className="dialog-head"><div><h2 id="opinion-dialog-title">{collection.role === "viewer" ? "我的個人標記" : editingOpinionId ? "編輯我的食評" : "加入我的食評"}</h2><p className="hint">{collection.role === "viewer" ? "你的標記只會顯示給你。" : "評語和星級會顯示給群組成員；個人標記和標籤只會顯示給你。"}</p></div><button type="button" className="icon-button" onClick={() => setOpinionVisitId(null)} aria-label="關閉">×</button></div>
      {error && <div className="notice error" role="alert">{error}</div>}
      <form onSubmit={saveOpinion}>
        {collection.role !== "viewer" && <FoodPicker food={reviews.find((review) => review.id === opinionVisitId)?.food ?? ""} selected={opinionDraft.selectedFoods} onChange={(selectedFoods) => setOpinionDraft((old) => ({ ...old, selectedFoods }))} />}
        {collection.role !== "viewer" && <><div className="field"><span>你的評分</span><RatingInput value={opinionDraft.score} onChange={(score) => setOpinionDraft((old) => ({ ...old, score }))} /></div><label className="field">你的評語<textarea maxLength={3000} placeholder="這次吃得怎樣？" value={opinionDraft.comment} onChange={(event) => setOpinionDraft((old) => ({ ...old, comment: event.target.value }))} /></label></>}
        <TagPicker tags={tags} selected={opinionDraft.tagIds} onChange={(tagIds) => setOpinionDraft((old) => ({ ...old, tagIds }))} onManage={() => openTagManager()} />
        {editingOpinion && <button type="button" className="opinion-delete-button" disabled={opinionSaving} onClick={() => void deleteOpinion(editingOpinion)}>刪除我的食評</button>}
        <div className="dialog-actions"><button type="button" className="button secondary" onClick={() => setOpinionVisitId(null)}>取消</button><button type="submit" className="button primary" disabled={opinionSaving}>{opinionSaving ? "儲存中…" : collection.role === "viewer" ? "儲存我的標記" : "儲存我的食評"}</button></div>
      </form>
    </section></div>}
    {open && <div className="overlay entry-overlay" onMouseDown={event => { if (event.target === event.currentTarget) closeEntry(); }}>
      <section className={`dialog meal-dialog${choosing ? " is-choosing" : ""}`} ref={dialogFocus} role="dialog" aria-modal="true" aria-labelledby="dialog-title" onKeyDown={event => {
        if (event.key === "Escape" && !document.querySelector(".location-overlay")) closeEntry();
      }}>
        <div className="dialog-head"><div><p className="eyebrow">{collection.name}</p><h2 id="dialog-title">{editingId ? "編輯用餐紀錄" : "新增食評"}</h2></div>
          <button className="icon-button" disabled={saving} onClick={closeEntry} aria-label="關閉">×</button>
        </div>
        <form onSubmit={saveReview}>
          <fieldset disabled={saving} className="meal-fields">
            {!editingId && <ReceiptEntry mobile={mobile} group={collection.id} apply={applyScan} busy={setScanning} choosing={choosing} manual={() => {
              setChoosing(false);
              requestAnimationFrame(() => document.getElementById("meal-name")?.focus());
            }} />}
            {!choosing && <div className="meal-columns">
              <div className="meal-core">
                <label className="field"><span>餐廳名稱（包括分店） * {source("restaurant")}</span>
                  <input id="meal-name" required maxLength={120} placeholder="輸入餐廳或分店名稱" value={draft.restaurant} onChange={event => { change("restaurant", event.target.value); setSuggestionsDismissed(false); }} />
                </label>
                {!editingId && !draft.restaurant && allRestaurantGroups.length > 0 && <div className="recents" aria-label="最近食過的分店">
                  {allRestaurantGroups.slice(0,3).map(group => {
                    const visit = group.visits[0];
                    return <button type="button" key={group.key} onClick={() => chooseRestaurant(visit)}>{visit.restaurant} · {visit.district ? districtNames[visit.district] : "未分類"}</button>;
                  })}
                </div>}
                {!editingId && !suggestionsDismissed && suggestedGroups.length > 0 && <div className="restaurant-suggestions field full" role="group" aria-label="可能相同的餐廳"><strong>可能是你去過的餐廳</strong><p>選擇後沿用餐廳名稱和地點，這次用餐仍會新增為另一筆食評。</p>{suggestedGroups.map((group) => { const latest = group.visits[0]; return <button type="button" key={group.key} onClick={() => chooseRestaurant(latest)}><span><b>{latest.restaurant}</b><small>{latest.district ? districtNames[latest.district] : "未分類"} · {group.visits.length} 次 · 最近 {latest.diningDate}</small></span><ChevronRight size={17} aria-hidden="true" /></button>; })}<button type="button" className="restaurant-new-choice" onClick={() => setSuggestionsDismissed(true)}>這是新餐廳，繼續填寫</button></div>}
                <div className="meal-pair">
                  <div className="field"><span>地區 * {source("district")}</span><LocationPicker value={draft.district} recent={recentDistricts} onChange={(value) => { change("district", value as District); setSuggestionsDismissed(false); if (isDistrict(value)) rememberDistrict(value); }} /></div>
                  <label className="field"><span>用餐日期 {source("diningDate")}</span><input type="date" required value={draft.diningDate} onChange={event => change("diningDate", event.target.value)} /></label>
                </div>
                <div className="field"><span>用餐方式 {source("channel")}</span>
                  <div className="meal-mode" role="group" aria-label="用餐方式">
                    <button type="button" aria-pressed={draft.channel === "dine_in"} onClick={() => change("channel","dine_in")}><Utensils size={17}/>堂食</button>
                    <button type="button" aria-pressed={draft.channel !== "dine_in"} onClick={() => change("channel", draft.channel === "dine_in" ? "takeaway" : draft.channel)}><ShoppingBag size={17}/>外賣</button>
                  </div>
                  {draft.channel !== "dine_in" && <select aria-label="外賣方式" value={draft.channel} onChange={event => change("channel",event.target.value as Channel)}>{Object.entries(channelNames).filter(([key]) => key !== "dine_in").map(([key,name]) => <option key={key} value={key}>{name}</option>)}</select>}
                </div>
                <label className="field"><span>食物 * {source("food")}</span><textarea required maxLength={1000} placeholder="例如：叉燒飯、凍檸茶" value={draft.food} onChange={event => change("food",event.target.value)} /></label>
                {!editingId && <FoodPicker food={draft.food} selected={draft.selectedFoods} onChange={items => { manual.current.add("food"); change("selectedFoods",items); }} />}
              </div>
              <div className="meal-options" onInvalidCapture={() => setExtras(true)}>
                {!editingId && <div className="field"><span>你的評分</span><RatingInput value={draft.score} onChange={score => change("score",score)} /></div>}
                {!editingId && <details><summary>評語及我的標記</summary>
                  <label className="field">你的評語<textarea maxLength={3000} placeholder="有咩值得再食？" value={draft.comment} onChange={event => change("comment",event.target.value)} /></label>
                  <TagPicker tags={tags} selected={draft.tagIds} onChange={(tagIds) => change("tagIds", tagIds)} onManage={() => openTagManager()} />
                </details>}
                <details open={extras} onToggle={event => setExtras(event.currentTarget.open)}><summary>金額、訂單及相片 {files.length > 0 && `（${files.length}）`}</summary>
                  <label className="field"><span>實付金額（港幣） {source("amountCents")}</span><AmountInput onType={() => { manual.current.add("amountCents"); setScanned(keys => keys.filter(key => key !== "amountCents")); }} value={draft.amountCents} onChange={value => change("amountCents",value)} /></label>
                  <label className="field"><span>訂單編號 {source("orderNumber")}</span><input maxLength={80} value={draft.orderNumber} onChange={event => change("orderNumber",event.target.value)} /></label>
                  <div className="field full photo-upload-field"><span>食物相片（每筆最多 5 張）</span><input id="food-photo-upload" className="photo-upload-input" type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={existingPhotos.length >= 5} onChange={(event) => { setFiles(Array.from(event.target.files ?? []).slice(0, Math.max(0, 5 - existingPhotos.length))); event.target.value = ""; }} /><label className={`photo-upload-tile ${existingPhotos.length >= 5 ? "is-full" : ""}`} htmlFor="food-photo-upload"><ImagePlus size={25} aria-hidden="true" /><span>上載相片</span><small>{existingPhotos.length + files.length}/5 張</small></label>{files.length > 0 && <span className="hint">待上載：{files.map((file) => file.name).join("、")}</span>}</div>{existingPhotos.length > 0 && <div className="field full"><span>已儲存相片</span><div className="photo-grid">{existingPhotos.map((photo) => <div className="photo-tile" key={photo.id}><img src={photo.url} alt={photo.name} /><button type="button" onClick={() => deletePhoto(photo)} aria-label={`移除${photo.name}`}>×</button></div>)}</div></div>}
                </details>
              </div>
            </div>}
          </fieldset>
          {!choosing && <div className="save-bar">
            {error && <div className="notice error" role="alert">{error}</div>}
            <div className="dialog-actions">
              <button type="button" className="button secondary" disabled={saving} onClick={closeEntry}>取消</button>
              <button type="submit" className="button primary" disabled={saving || scanning}>{saving ? "儲存中…" : scanning ? "辨認中…" : "儲存紀錄"}</button>
            </div>
          </div>}
        </form>
      </section>
    </div>}
    {tagManagerOpen && <div className="overlay tag-manager-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setTagManagerOpen(false); }}><section className="dialog tag-manager-dialog" onKeyDown={event => { if (event.key === "Escape" && !tagBusy) setTagManagerOpen(false); }} ref={dialogFocus} role="dialog" aria-modal="true" aria-labelledby="tag-manager-title"><div className="dialog-head"><div><h2 id="tag-manager-title">管理我的標籤</h2><p className="hint">每個群組最多 10 個；只有你自己會看到這些標籤。</p></div><button type="button" className="icon-button" onClick={() => setTagManagerOpen(false)} aria-label="關閉標籤管理">×</button></div>{tagError && <div className="notice error" role="alert">{tagError}</div>}<div className="tag-manager-list">{tags.map((tag) => {
      const isPreview = editingTagId === tag.id;
      return <div className="tag-manager-row" key={tag.id}><span className="tag-chip" style={tagStyle(isPreview ? newTagColor : tag.color)}>{isPreview ? (newTagName.trim() || tag.name) : tag.name}</span><div><button type="button" className="button secondary" onClick={() => openTagManager(tag)}>更改</button><button type="button" className="button secondary danger" disabled={tagBusy} onClick={() => void removeTag(tag)}>刪除</button></div></div>;
    })}</div><form onSubmit={saveTag}><label className="field">{editingTagId ? "更改標籤名稱" : "新增標籤名稱"}<input maxLength={24} value={newTagName} onChange={(event) => setNewTagName(event.target.value)} placeholder="例如：檸茶正" /></label><fieldset className="tag-color-picker"><legend>標籤顏色</legend><div>{tagColors.map((color) => <button type="button" key={color} className={newTagColor === color ? "active" : ""} style={{ backgroundColor: color }} aria-label={`選擇顏色 ${color}`} aria-pressed={newTagColor === color} onClick={() => setNewTagColor(color)} />)}</div></fieldset><div className="dialog-actions"><button type="button" className="button secondary" onClick={() => { setEditingTagId(null); setNewTagName(""); setNewTagColor(defaultTagColor); }}>清除</button><button type="submit" className="button primary" disabled={tagBusy || !newTagName.trim() || (!editingTagId && tags.length >= 10)}>{editingTagId ? "儲存更改" : "新增標籤"}</button></div>{tags.length >= 10 && !editingTagId && <p className="tag-limit-note">已達 10 個標籤上限。請先刪除不再使用的標籤。</p>}</form></section></div>}
  </main>;
}
