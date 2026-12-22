"use client";

import { dialogFocus } from "./dialog-focus";
import { useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { collectionFetch } from "../lib/client-api";
import { restaurantLinks, openRiceRestaurantUrl, foodpandaRestaurantUrl, type RestaurantProfile } from "../lib/restaurant-profile";
import { districtGroups } from "../lib/districts";
import { pageAsset } from "../lib/client-urls";

type Props = { profile: RestaurantProfile | null; name: string; district: string; collectionId: string; canEdit: boolean; onSaved: () => Promise<void> };
type ProfileDraft = Pick<RestaurantProfile, "id" | "name" | "district" | "version" | "openriceUrl" | "foodpandaUrl"> & { reviewCount: number };
export default function RestaurantProfilePanel({ profile, collectionId, canEdit, onSaved }: Props) {
  const [editing, setEditing] = useState(false);
  const [original, setOriginal] = useState<ProfileDraft | null>(null);
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const loadSequence = useRef(0);
  function close() {
    if (saving) return;
    loadSequence.current++;
    setEditing(false); setDraft(null); setOriginal(null);
  }
  async function edit() {
    if (!profile) return;
    const sequence = ++loadSequence.current;
    setEditing(true); setLoading(true); setDraft(null); setOriginal(null); setError("");
    try {
      // Load identity, links and affected meal count from the same saved version.
      const response = await collectionFetch(`/api/restaurants/${profile.id}/identity`, collectionId);
      const result = await response.json() as ProfileDraft & { error?: string };
      if (!response.ok || result.id !== profile.id || !Number.isInteger(result.reviewCount) || typeof result.openriceUrl !== "string" || typeof result.foodpandaUrl !== "string") {
        throw new Error(result.error ?? "暫時無法讀取餐廳資料，請關閉後再試。");
      }
      if (sequence === loadSequence.current) { setOriginal(result); setDraft(result); }
    } catch (cause) {
      if (sequence === loadSequence.current) setError(cause instanceof Error ? cause.message : "請稍後再試。");
    } finally { if (sequence === loadSequence.current) setLoading(false); }
  }
  const links = restaurantLinks(profile);
  const nameChanged = Boolean(draft && original && draft.name.trim() !== original.name);
  const districtChanged = Boolean(draft && original && draft.district !== original.district);
  const identityChanged = nameChanged || districtChanged;
  const affectedFields = nameChanged && districtChanged ? "餐廳名稱及地區" : nameChanged ? "餐廳名稱" : "地區";
  const linksChanged = Boolean(draft && original && (draft.openriceUrl.trim() !== original.openriceUrl || draft.foodpandaUrl.trim() !== original.foodpandaUrl));
  const change = <K extends keyof ProfileDraft>(key: K, value: ProfileDraft[K]) => setDraft((old) => old ? { ...old, [key]: value } : old);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!draft || !original || saving || (!identityChanged && !linksChanged)) return;
    const input = {
      name: draft.name, expectedVersion: original.version, expectedReviewCount: original.reviewCount,
      ...(districtChanged ? { district: draft.district } : {}),
      // Unedited links are omitted, so identity changes cannot accidentally clear them.
      ...(draft.openriceUrl.trim() !== original.openriceUrl ? { openriceUrl: draft.openriceUrl } : {}),
      ...(draft.foodpandaUrl.trim() !== original.foodpandaUrl ? { foodpandaUrl: draft.foodpandaUrl } : {}),
    };
    if (input.openriceUrl !== undefined && !openRiceRestaurantUrl(input.openriceUrl.trim())) { setError("請使用 OpenRice 香港餐廳主頁網址，不含搜尋參數或相片下載連結。"); return; }
    if (input.foodpandaUrl !== undefined && !foodpandaRestaurantUrl(input.foodpandaUrl.trim())) { setError("請使用 Foodpanda 香港餐廳主頁網址，不含追蹤參數。"); return; }
    setSaving(true); setError("");
    try {
      const response = await collectionFetch(`/api/restaurants/${draft.id}/identity`, collectionId, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "暫時無法儲存餐廳資料。");
      setEditing(false); setDraft(null); setOriginal(null);
      await onSaved();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "請稍後再試。"); }
    finally { setSaving(false); }
  }
  return <>
    <div className="restaurant-profile-panel restaurant-openrice-panel">
      <div className="restaurant-profile-info">
        {links.length
          ? links.map(reference => <a key={reference.provider} className="restaurant-app-link" href={reference.url} target="_blank" rel="noopener noreferrer" aria-label={reference.label} title={reference.label}><img src={pageAsset(reference.icon)} width={32} height={32} alt={reference.provider} /></a>)
          : <p className="restaurant-openrice-pending">餐廳連結待確認</p>}
        {canEdit && profile && <button type="button" className="restaurant-profile-edit" aria-label="編輯餐廳資料" title="編輯餐廳資料" onClick={() => void edit()}><Pencil size={17} aria-hidden="true" /></button>}
      </div>
    </div>
    {editing && <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <section className="dialog restaurant-profile-dialog" ref={dialogFocus} role="dialog" aria-modal="true" aria-labelledby="restaurant-profile-title" onKeyDown={(event) => { if (event.key === "Escape") close(); }}>
        <div className="dialog-head"><h2 id="restaurant-profile-title">編輯餐廳資料</h2><button type="button" className="icon-button" aria-label="關閉餐廳資料設定" disabled={saving} onClick={close}>×</button></div>
        {error && <p className="notice error" role="alert">{error}</p>}
        {loading && <p role="status">載入餐廳資料…</p>}
        {draft && <form onSubmit={save} aria-busy={saving}>
          <fieldset disabled={saving} className="restaurant-profile-fields">
            <label className="field">餐廳名稱（包括分店）<input required maxLength={120} value={draft.name} onChange={(event) => change("name", event.target.value)} /></label>
            <label className="field">地區<select value={draft.district} onChange={(event) => change("district", event.target.value)}>
              <option value="" disabled>請選擇香港地區</option>
              {districtGroups.map((group) => <optgroup key={group.label} label={group.label}>{group.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</optgroup>)}
            </select></label>
            <label className="field">OpenRice 餐廳連結<input type="url" inputMode="url" autoCapitalize="none" spellCheck={false} maxLength={2000} value={draft.openriceUrl} onChange={(event) => change("openriceUrl", event.target.value)} placeholder="已確認分店的 OpenRice 餐廳主頁" /></label>
            <label className="field">Foodpanda 餐廳連結（選填）<input type="url" inputMode="url" autoCapitalize="none" spellCheck={false} maxLength={2000} value={draft.foodpandaUrl} onChange={(event) => change("foodpandaUrl", event.target.value)} placeholder="已確認分店的 Foodpanda 餐廳主頁" /></label>
          </fieldset>
          {identityChanged && <p className="restaurant-profile-impact" role="status">將一併更新 {original?.reviewCount} 筆用餐紀錄的{affectedFields}。</p>}
          <div className="dialog-actions"><button type="button" className="button secondary" disabled={saving} onClick={close}>取消</button><button type="submit" className="button primary" disabled={saving || !draft.name.trim() || (!identityChanged && !linksChanged)}>{saving ? "儲存中…" : "儲存餐廳資料"}</button></div>
        </form>}
      </section>
    </div>}
  </>;
}
