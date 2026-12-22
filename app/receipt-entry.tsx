import { Camera, Images, PenLine, ChevronRight } from "lucide-react";
import { pageAsset } from "../lib/client-urls";
import { useEffect, useRef, useState } from "react";
import { collectionFetch } from "../lib/client-api";
import type { District } from "../lib/districts";
import { receiptImage } from "../lib/receipt-image";

export type ScanResult = {
  restaurant: string; food: string; diningDate: string | null; channel: "dine_in" | "takeaway" | "keeta" | "foodpanda" | null;
  orderNumber: string; amountCents: number | null; district: District | null;
};

export default function ReceiptEntry({ mobile, group, apply, busy, choosing, manual }: {
  mobile: boolean; choosing: boolean; manual: () => void;
  group: string; apply: (scan: ScanResult) => string; busy: (value: boolean) => void;
}) {
  const request = useRef<AbortController | null>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"camera" | "gallery" | "manual">("manual");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  useEffect(() => () => request.current?.abort(), []);
  function cancel() {
    request.current?.abort();
    request.current = null;
    busy(false); setMode("manual"); setNotice(""); setError("");
  }
  async function read(input: HTMLInputElement, source: "camera" | "gallery") {
    const file = input.files?.[0];
    if (!file) return;
    input.value = "";
    cancel();
    const controller = new AbortController();
    request.current = controller;
    setMode(source); busy(true); setNotice("正在辨認訂單…");
    const timeout = window.setTimeout(() => {
      if (request.current === controller && !controller.signal.aborted) {
        cancel(); setError("掃描逾時，請重試或手動填寫。");
      }
    }, 45000);
    try {
      const form = new FormData();
      form.append("image", await receiptImage(file), "receipt.jpg");
      if (controller.signal.aborted) return;
      const response = await collectionFetch("/api/scan", group, { method: "POST", signal: controller.signal, body: form });
      const data = await response.json() as { scan?: ScanResult; error?: string };
      if (controller.signal.aborted) return;
      if (!response.ok || !data.scan) throw new Error(data.error || "無法辨認，請試另一張圖片或手動填寫。");
      const feedback = apply(data.scan);
      setNotice(feedback);
    } catch (cause) {
      if (controller.signal.aborted) return;
      setNotice("");
      setError(cause instanceof Error && !(cause instanceof TypeError || cause instanceof SyntaxError) ? cause.message : "暫時無法連線掃描。請重試或手動填寫。");
    } finally {
      clearTimeout(timeout);
      if (request.current === controller && !controller.signal.aborted) { request.current = null; busy(false); setMode("manual"); }
    }
  }
  return <div className="receipt-entry">
    {choosing && <p className="choice-title">想點樣記低呢餐？</p>}
    <div role="group" aria-label="新增方式" className="receipt-choices">
      {([
        ["camera", Camera, "拍照自動填", "影低手上嘅收據"],
        ["gallery", Images, "從相簿選", "揀訂單截圖或收據"],
        ["manual", PenLine, "手動填寫", "自己輸入用餐資料"],
      ] as const).map(([key, Icon, title, description]) => <button key={key} type="button" aria-label={title}
        aria-pressed={(!choosing || mode !== "manual") && mode === key}
        onClick={() => {
          if (key === "manual") { cancel(); manual(); }
          else (key === "camera" ? camera : gallery).current?.click();
        }}>
        {choosing ? <img src={pageAsset("entry-" + key + (mobile ? ".webp" : ".svg"))} alt="" /> : <Icon />}
        <span>{title}{choosing && <small>{description}</small>}</span>
        {choosing && <ChevronRight/>}
      </button>)}
      <input hidden ref={camera} type="file" capture="environment" accept="image/*" onChange={e => void read(e.currentTarget, "camera")} />
      <input hidden ref={gallery} type="file" accept="image/*" onChange={e => void read(e.currentTarget, "gallery")} />
    </div>
    <p className="hint">收據或截圖只會傳送給 AI 辨認，不會儲存。</p>
    {notice && <p className="scan-feedback" role="status">{notice}{mode !== "manual" && <button type="button" onClick={cancel}>取消掃描</button>}</p>}
    {error && <p role="alert" className="scan-feedback error-text">{error}</p>}
  </div>;
}
