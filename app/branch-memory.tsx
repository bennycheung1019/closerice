import { useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Images, Utensils } from "lucide-react";
import { dishesForBranch } from "../lib/meal-summary";
import type { Review } from "./review-app";

export function BranchPhotos({ visits, view }: { visits: Review[]; view: (review: Review, index: number) => void }) {
  const track = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const slides = visits.flatMap(review => review.photos.map((photo, index) => ({ review, photo, index })));
  if (!slides.length) return null;
  function move(step: number) {
    const box = track.current;
    if (!box) return;
    const next = (current + step + slides.length) % slides.length;
    box.scrollTo({ left: next * box.clientWidth, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }
  return <section className="branch-photos" aria-label="分店食物相片" aria-roledescription="相片輪播" onKeyDown={event => {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault(); move(event.key === "ArrowLeft" ? -1 : 1);
    }
  }}>
    <div className="photo-track" ref={track} onScroll={event => {
      const el = event.currentTarget;
      if (el.clientWidth) setCurrent(Math.max(0,Math.min(slides.length - 1, Math.round(el.scrollLeft / el.clientWidth))));
    }}>
      {slides.map(({ review, photo, index }, i) => <button type="button" key={photo.id} tabIndex={i === current ? 0 : -1}
        onClick={() => view(review, index)} aria-label={`放大相片 ${i+1}，${review.diningDate} 用餐`}>
        <img src={photo.url} alt="" loading={i ? "lazy" : "eager"}/>
      </button>)}
    </div>
    {slides.length > 1 && <>
      <button type="button" className="slide-prev" aria-label="上一張分店相片" onClick={() => move(-1)}><ChevronLeft/></button>
      <button type="button" className="slide-next" aria-label="下一張分店相片" onClick={() => move(1)}><ChevronRight/></button>
      <span aria-live="polite"><Images size={14}/>{Math.min(current+1,slides.length)} / {slides.length}</span>
    </>}
  </section>;
}

export function BranchDishes({ visits, compact }: { visits: Review[]; compact: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const [all, setAll] = useState(false);
  const dishes = dishesForBranch(visits);
  if (!dishes.length) return null;
  const heading = <><Utensils size={18}/>大家食過咩 <small>{dishes.length} 款</small></>;
  return <section className="branch-dishes">
    <h2>{compact ? <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {heading}<ChevronDown size={18}/>
    </button> : heading}</h2>
    {(!compact || expanded) && <>
    {dishes.slice(0,all ? undefined : 4).map(dish => {
      const title = <><b>{dish.name}</b><small>{dish.orders} 次</small></>;
      if (!dish.feedback.length) return <div className="dish-row" key={dish.name}>{title}</div>;
      return <details key={dish.name}>
        <summary className="dish-row">{title}<ChevronDown size={17}/></summary>
        {dish.feedback.map(({ opinion, visit }, i) => <div key={i} className="dish-note">
          <strong>{opinion.authorName || "成員"}</strong>
          {opinion.score != null && <span> ★ {opinion.score.toFixed(1)}</span>}
          <button type="button" onClick={() => {
            const record = document.getElementById("visit-" + visit.id);
            record?.focus({ preventScroll: true });
            record?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
          }}>{visit.diningDate} ↗</button>
          {opinion.comment && <p>{opinion.comment}</p>}
        </div>)}
      </details>;
    })}
    {dishes.length > 4 && <button type="button" className="more-dishes" onClick={() => setAll(!all)}>{all ? "收起" : `查看全部 ${dishes.length} 款`}</button>}
    </>}
  </section>;
}
