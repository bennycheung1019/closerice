import {test} from "node:test";
import assert from "node:assert/strict";
import {averageScore, dishesForBranch, recentFeedback} from "../lib/meal-summary";

const opinion = (authorId: string, score: number | null, comment: string, updatedAt: string, selectedFoods: string[] | null = null) =>
  ({id:authorId+updatedAt,authorId,authorName:authorId,authorPictureUrl:null,score,comment,updatedAt,selectedFoods});
const meal = (id: string, food: string, ...opinions: ReturnType<typeof opinion>[]) => ({id,diningDate:id,food,opinions});

test("the average is per score and comments are from distinct contributors", () => {
  const visits = [meal("2","麵",opinion("A",4,"最愛","3"),opinion("C",null," ","4")),
    meal("1","飯",opinion("A",3.5,"舊","1"),opinion("B",null,"好味","2"))];
  assert.equal(averageScore(visits),3.75);
  assert.deepEqual(recentFeedback(visits,"").map(e=>e.opinion.comment),["最愛","好味"]);
  assert.equal(recentFeedback(visits,"好味")[0].opinion.authorId,"B");
  assert.equal(averageScore([meal("3","蛋")]),null);
});
test("shared multi-dish comments stay on the visit unless attributed", () => {
  const visits=[meal("3","雞飯、奶茶, 雞飯",opinion("A",4.5,"整餐","3"),opinion("B",5,"夠滑","2",["奶茶"])),
    meal("2","奶茶",opinion("C",4,"香","1"))];
  const dishes=dishesForBranch(visits);
  assert.deepEqual(dishes.map(d=>[d.name,d.orders,d.feedback.map(f=>f.opinion.comment)]),[["奶茶",2,["夠滑","香"]],["雞飯",1,[]]]);
});
