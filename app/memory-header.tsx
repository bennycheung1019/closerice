import { BookOpen, ChevronRight, Plus, Settings, UsersRound } from "lucide-react";
import { useState } from "react";
import { pageAsset } from "../lib/client-urls";
import type { CollectionSummary } from "./collection-app";

export function MemoryHeader({ groups, current, select, add, user, settings = false, detail = false }: {
  groups: CollectionSummary[]; current?: CollectionSummary; select: (id: string) => void; add?: () => void;
  user: {name: string; pictureUrl: string | null}; settings?: boolean; detail?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  return <header className={`memory-header${detail ? " detail-nav" : ""}${settings ? " settings-nav" : ""}`}>
    <a href="/closerice/" aria-label="Closerice 首頁"><img src={pageAsset("brand-logo.png?v=3")} alt="Closerice" /></a>
    {current && <label className="group-switch">
      <UsersRound size={18} aria-hidden />
      <select className="header-group-select" aria-label="切換食評群組" value={current.id} onChange={event => select(event.target.value)}>
        {groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
      </select>
    </label>}
    <nav aria-label="主要導覽">
      <a href="/closerice/" aria-current={settings ? undefined : "page"}><BookOpen size={20} />食評</a>
      <a href="/closerice/settings/" aria-current={settings ? "page" : undefined}><Settings size={20} />設定</a>
    </nav>
    {current && current.role !== "viewer" && (add
      ? <button type="button" className="button primary" onClick={add}><Plus size={19} />新增紀錄</button>
      : <a className="button primary" href="/closerice/?view=new"><Plus size={19} />新增紀錄</a>)}
    <a className="side-profile" href="/closerice/settings/" aria-label="帳戶設定">
      {user.pictureUrl && !failed ? <img src={user.pictureUrl} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : <b>{user.name[0]}</b>}
      <span>{user.name}</span><ChevronRight size={17}/>
    </a>
  </header>;
}
