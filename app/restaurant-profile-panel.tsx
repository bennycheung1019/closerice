"use client";

import { useState } from "react";
import { Pencil } from "lucide-react";
import { collectionFetch } from "../lib/client-api";
import { restaurantReference, type RestaurantProfile } from "../lib/restaurant-profile";
import { districtGroups } from "../lib/districts";
import { pageAsset } from "../lib/client-urls";

type Props = { profile: RestaurantProfile | null; name: string; district: string; collectionId: string; canEdit: boolean; onSaved: () => Promise<void> };
type IdentityDraft = { id: string; name: string; district: string; version: number; reviewCount: number };
export default function RestaurantProfilePanel({ profile, name, district, collectionId, canEdit, onSaved }: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(profile);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [identityOpen, setIdentityOpen] = useState(false);
  const [identity, setIdentity] = useState<IdentityDraft | null>(null);
  const [identityBusy, setIdentityBusy] = useState(false);
  const [identityError, setIdentityError] = useState("");
  async function editIdentity() {
    if (!profile) return;
    setIdentityOpen(true); setIdentityBusy(true); setIdentity(null); setIdentityError("");
    try {
      const response = await collectionFetch(`/api/restaurants/${profile.id}/identity`, collectionId);
      const result = await response.json() as IdentityDraft & { error?: string };
      if (!response.ok || result.id !== profile.id || !Number.isInteger(result.reviewCount)) {
        throw new Error(result.error ?? "暫時無法讀取分店，請稍後再試。");
      }
      setIdentity(result);
    } catch (cause) { setIdentityError(cause instanceof Error ? cause.message : "請稍後再試。"); }
    finally { setIdentityBusy(false); }
  }
  async function saveIdentity(event: React.FormEvent) {
    event.preventDefault();
    if (!identity || identityBusy) return;
    setIdentityBusy(true); setIdentityError("");
    try {
      const response = await collectionFetch(`/api/restaurants/${identity.id}/identity`, collectionId, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: identity.name, district: identity.district, expectedVersion: identity.version, expectedReviewCount: identity.reviewCount }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "暫時無法儲存分店。");
      setIdentityOpen(false);
      await onSaved();
    } catch (cause) { setIdentityError(cause instanceof Error ? cause.message : "請稍後再試。"); }
    finally { setIdentityBusy(false); }
  }
  const reference = restaurantReference(profile);
  const icons = { OpenRice: "platforms/openrice-app-icon.jpg", Foodpanda: "platforms/foodpanda-app-icon.jpg" };
  const change = <K extends keyof RestaurantProfile>(key: K, value: RestaurantProfile[K]) => setDraft((old) => old ? { ...old, [key]: value } : old);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!draft) return;
    setSaving(true); setError("");
    try {
      const { openriceUrl, foodpandaUrl, reviewNotes } = draft;
      const response = await collectionFetch(`/api/restaurants/${draft.id}`, collectionId, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedVersion: draft.version, openriceUrl, foodpandaUrl, reviewNotes, reviewState: openriceUrl || foodpandaUrl ? "verified" : "pending" }) });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "暫時無法儲存餐廳資料。");
      await onSaved(); setEditing(false);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "請稍後再試。"); }
    finally { setSaving(false); }
  }
  return <>
    <div className="restaurant-profile-panel restaurant-openrice-panel">
      <div className="restaurant-profile-info">
        {reference
          ? <a className="restaurant-app-link" href={reference.url} target="_blank" rel="noopener noreferrer" aria-label={reference.label} title={reference.label}><img src={pageAsset(icons[reference.provider])} width={32} height={32} alt={reference.provider} /></a>
          : <p className="restaurant-openrice-pending">餐廳連結待確認</p>}
        {canEdit && profile && <button type="button" className="restaurant-profile-edit" aria-label="編輯餐廳連結" title="編輯餐廳連結" onClick={() => { setDraft(profile); setError(""); setEditing(true); }}><Pencil size={17} aria-hidden="true" /></button>}
        {canEdit && profile && <button type="button" className="button secondary restaurant-identity-edit" onClick={() => void editIdentity()}>編輯分店</button>}
      </div>
    </div>
    {identityOpen && <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget && !identityBusy) setIdentityOpen(false); }}>
      <section className="dialog restaurant-profile-dialog" role="dialog" aria-modal="true" aria-labelledby="restaurant-identity-title" onKeyDown={(event) => { if (event.key === "Escape" && !identityBusy) setIdentityOpen(false); }}>
        <div className="dialog-head"><h2 id="restaurant-identity-title">編輯分店</h2><button type="button" className="icon-button" aria-label="關閉編輯分店" disabled={identityBusy} onClick={() => setIdentityOpen(false)}>×</button></div>
        {identityError && <p className="notice error" role="alert">{identityError}</p>}
        {identityBusy && !identity && <p role="status">載入分店資料…</p>}
        {identity && <form onSubmit={saveIdentity}>
          <fieldset disabled={identityBusy} className="restaurant-identity-fields">
            <label className="field">餐廳名稱（包括分店）<input autoFocus required maxLength={120} value={identity.name} onChange={(e) => setIdentity({ ...identity, name: e.target.value })} /></label>
            <label className="field">地區<select required value={identity.district} onChange={(e) => setIdentity({ ...identity, district: e.target.value })}>
              <option value="" disabled>請選擇地區</option>
              {districtGroups.map((group) => <optgroup key={group.label} label={group.label}>{group.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</optgroup>)}
            </select></label>
          </fieldset>
          <p className="hint">儲存後會一併更新 {identity.reviewCount} 筆用餐紀錄的餐廳名稱及地區。原有食評、相片及餐廳連結不變。</p>
          <div className="dialog-actions"><button type="button" className="button secondary" disabled={identityBusy} onClick={() => setIdentityOpen(false)}>取消</button><button type="submit" className="button primary" disabled={identityBusy || !identity.name.trim() || !identity.district}>{identityBusy ? "儲存中…" : "儲存分店"}</button></div>
        </form>}
      </section>
    </div>}
    {editing && draft && <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setEditing(false); }}><section className="dialog restaurant-profile-dialog" role="dialog" aria-modal="true" aria-labelledby="restaurant-profile-title"><div className="dialog-head"><div><h2 id="restaurant-profile-title">編輯餐廳連結</h2><p className="hint">{name} · {district || "未分類"}</p></div><button type="button" className="icon-button" aria-label="關閉餐廳連結設定" disabled={saving} onClick={() => setEditing(false)}>×</button></div>{error && <p className="notice error" role="alert">{error}</p>}<form onSubmit={save}>
      <label className="field">OpenRice 餐廳連結<input type="url" maxLength={2000} value={draft.openriceUrl ?? ""} onChange={(event) => change("openriceUrl", event.target.value)} placeholder="已確認分店的 OpenRice 餐廳主頁" /></label>
      <label className="field">Foodpanda 餐廳連結<input type="url" maxLength={2000} value={draft.foodpandaUrl ?? ""} onChange={(event) => change("foodpandaUrl", event.target.value)} placeholder="已確認分店的 Foodpanda 餐廳主頁" /></label>
      <p className="hint">請先核對餐廳名稱及分店。連結會開啟標示的原網站，不會下載或儲存相片。</p><div className="dialog-actions"><button type="button" className="button secondary" disabled={saving} onClick={() => setEditing(false)}>取消</button><button className="button primary" disabled={saving}>{saving ? "儲存中…" : "儲存連結"}</button></div>
    </form></section></div>}
  </>;
}
