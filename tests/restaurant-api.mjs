// Run against a Wrangler dry-run bundle; set CLOSERICE_TEST_BUNDLE to its directory.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { Miniflare } from 'miniflare';
const bundleDir = process.env.CLOSERICE_TEST_BUNDLE ?? '/private/tmp/closerice-restaurant-test-bundle';
const options = {
  modules: true, modulesRoot: bundleDir, scriptPath: `${bundleDir}/index.js`,
  compatibilityDate: '2026-05-22', compatibilityFlags: ['nodejs_compat'],
  d1Databases: ['DB'],
  bindings: { RESTAURANT_ENRICHMENT_TOKEN_HASH: createHash('sha256').update('test-only-service-token').digest('base64url'), RESTAURANT_ENRICHMENT_COLLECTION_IDS: 'home', RESTAURANT_ENRICHMENT_EXCLUDED_IDS: ' branch-excluded ' },
};
const mf = new Miniflare(options);
const session = (token) => ({ Cookie: `__Secure-closerice_session=${token}` });
const service = { Authorization: 'Bearer test-only-service-token' };
const url = (path) => `https://bunbun.space/closerice/api/${path}`;
const call = (path, headers = {}, body) => mf.dispatchFetch(url(path), { method: body ? 'PATCH' : 'GET', headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
try {
  const db = await mf.getD1Database('DB');
  for (const file of (await readdir('drizzle')).filter((name) => name.endsWith('.sql')).sort()) {
    for (const statement of (await readFile(`drizzle/${file}`, 'utf8')).split('--> statement-breakpoint').map((part) => part.trim()).filter(Boolean)) await db.prepare(statement).run();
  }
  for (const id of ['admin', 'editor', 'viewer', 'outsider']) {
    await db.prepare("INSERT INTO users(id,google_subject,email,created_at) VALUES(?,?,?,'2026-01-01')").bind(id,id,`${id}@example.invalid`).run();
    await db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(createHash('sha256').update(`test-${id}`).digest('base64url'),id,Date.now()+1000000).run();
  }
  await db.prepare("INSERT INTO site_admins VALUES('admin','2026-01-01')").run();
  for (const id of ['home','work']) await db.prepare("INSERT INTO collections VALUES(?,?,'admin','2026-01-01')").bind(id,id).run();
  for (const [id,role] of [['editor','editor'],['viewer','viewer']]) await db.prepare("INSERT INTO memberships VALUES('home',?,?,'2026-01-01')").bind(id,role).run();
  for (const [id,group] of [['branch-home','home'],['branch-work','work'],['branch-excluded','home']]) {
    await db.prepare("INSERT INTO restaurant_branches(id,collection_id,name,district,created_at,updated_at) VALUES(?,?,?,'mong_kok','2026-01-01','2026-01-01')").bind(id,group,id === 'branch-excluded' ? '測試忽略餐廳' : '測試餐廳').run();
    await db.prepare("INSERT INTO reviews(id,owner_id,collection_id,restaurant_id,restaurant,food,dining_date,created_at,updated_at) VALUES(?,'admin',?,?,'測試餐廳','私人訂單','2026-01-01','2026-01-01','2026-01-01')").bind(`review-${id}`,group,id).run();
  }
  assert.equal((await call('enrichment/restaurants')).status,403);
  assert.equal((await call('enrichment/restaurants',session('test-editor'))).status,403);
  assert.equal((await call('enrichment/restaurants',{Authorization:'Bearer wrong'})).status,403);
  const pending = await (await call('enrichment/restaurants',service)).json();
  assert.deepEqual(pending.restaurants.map((r)=>r.id),['branch-home']);
  assert(!JSON.stringify(pending).includes('私人訂單'));
  assert.equal((await call('enrichment/restaurants/branch-work',service)).status,404);
  assert.equal((await call('enrichment/restaurants/branch-excluded',service)).status,404);
  assert.equal((await call('enrichment/restaurants/branch-excluded',{...session('test-admin'),Origin:'https://bunbun.space'},{expectedVersion:1,reviewState:'verified'})).status,404);
  assert.equal((await call('restaurants/branch-excluded',{...session('test-editor'),'X-Collection-Id':'home'})).status,200);
  assert.equal((await db.prepare("SELECT version FROM restaurant_branches WHERE id='branch-excluded'").first()).version,1);
  assert.equal((await call('restaurants/branch-home',{...session('test-outsider'),'X-Collection-Id':'home'})).status,403);
  assert.equal((await call('restaurants/branch-work',{...session('test-editor'),'X-Collection-Id':'home'})).status,404);
  const openriceUrl = 'https://www.openrice.com/en/hongkong/r-amico-1890-mong-kok-western-pizza-r445102';
  const details = { expectedVersion:1,openriceUrl,reviewState:'verified',reviewNotes:'已核對分店主頁' };
  assert.equal((await call('enrichment/restaurants/branch-home',service,{expectedVersion:1,reviewState:'verified'})).status,400);
  assert.equal((await call('enrichment/restaurants/branch-home',service,details)).status,200);
  const linked = (await (await call('enrichment/restaurants/branch-home',service)).json()).restaurant;
  assert.equal(linked.openriceUrl,openriceUrl);
  assert.equal('address' in linked,false);
  assert.equal('coverPhotoUrl' in linked,false);
  assert.equal('sourceUrl' in linked,false);
  await db.prepare("UPDATE restaurant_branches SET checked_at='2026-01-01' WHERE id='branch-home'").run();
  assert.equal((await (await call('enrichment/restaurants',service)).json()).restaurants.length,0,'a matched OpenRice link completes enrichment even without a cover');
  assert.equal((await call('enrichment/restaurants/branch-home',service,{...details,expectedVersion:2,openriceUrl:openriceUrl+'/photos/all'})).status,400);
  assert.equal((await call('enrichment/restaurants/branch-home',service,details)).status,409);
  assert.equal((await call('enrichment/restaurants/branch-home',service,{...details,expectedVersion:2,openriceUrl:'https://www.openrice.com/en/hongkong/r-sen-ryo-tsim-sha-tsui-japanese-sushi-sashimi-r188922'})).status,409);
  assert.equal((await call('enrichment/restaurants/branch-home',service,{...details,expectedVersion:2,coverPhotoUrl:'https://lh3.googleusercontent.com/photo',coverSourceUrl:'https://www.google.com/maps/',coverAttribution:'Google',coverLicense:'claimed',coverUsage:'licensed'})).status,400);
  assert.equal((await call('enrichment/restaurants/branch-home',service,{...details,expectedVersion:2,coverPhotoUrl:'https://127.0.0.1/image.jpg'})).status,400);
  assert.equal((await call('enrichment/restaurants/branch-home',service,{...details,expectedVersion:2,name:'unauthorized rename'})).status,400);
  assert.equal((await call('restaurants/branch-home',{...session('test-viewer'),'X-Collection-Id':'home',Origin:'https://bunbun.space'},{...details,expectedVersion:2})).status,403);
  assert.equal((await call('enrichment/restaurants/branch-home',{...session('test-admin'),Origin:'https://evil.example'},{...details,expectedVersion:2})).status,403);
  const { openriceUrl: unusedOpenriceUrl, ...olderClientDetails } = details;
  assert.equal((await call('restaurants/branch-home',{...session('test-editor'),'X-Collection-Id':'home',Origin:'https://bunbun.space'},{...olderClientDetails,expectedVersion:2,reviewNotes:'成員確認分店'})).status,200);
  assert.equal((await db.prepare("SELECT openrice_url FROM restaurant_branches WHERE id='branch-home'").first()).openrice_url,openriceUrl);
  assert.equal((await call('enrichment/restaurants/branch-home',service,{...details,expectedVersion:3})).status,409);
  assert.equal((await (await call('enrichment/restaurants',service)).json()).restaurants.length,0);
  assert.equal((await db.prepare('SELECT count(*) n FROM admin_audit').first()).n,2);
  assert.equal((await db.prepare('SELECT count(*) n FROM reviews').first()).n,3);
  assert.equal((await call('restaurants/branch-home',{...session('test-editor'),'X-Collection-Id':'home',Origin:'https://bunbun.space'},{expectedVersion:3,openriceUrl:'',reviewState:'pending'})).status,200);
  assert.equal((await db.prepare("SELECT openrice_url FROM restaurant_branches WHERE id='branch-home'").first()).openrice_url,'');
  const foodpandaUrl = 'https://www.foodpanda.hk/zh/restaurant/pu6a/asia-star-chicken-rice-mong-kok-pu6a';
  await db.prepare("UPDATE restaurant_branches SET manual_lock=0,checked_at='2026-01-01' WHERE id='branch-home'").run();
  assert.deepEqual((await (await call('enrichment/restaurants',service)).json()).restaurants.map(r=>r.id),['branch-home']);
  assert.equal((await call('enrichment/restaurants/branch-home',service,{expectedVersion:4,foodpandaUrl,reviewState:'verified'})).status,200);
  await db.prepare("UPDATE restaurant_branches SET checked_at='2026-01-01' WHERE id='branch-home'").run();
  assert.equal((await (await call('enrichment/restaurants',service)).json()).restaurants.length,0,'Foodpanda fallback completes the reference-link check');
  assert.equal((await call('enrichment/restaurants/branch-home',service,{expectedVersion:5,foodpandaUrl:'https://www.foodpanda.hk/zh/restaurant/v3ea/hong-kong-restaurant'})).status,409);
  assert.equal((await call('restaurants/branch-home',{...session('test-editor'),'X-Collection-Id':'home',Origin:'https://bunbun.space'},{expectedVersion:5,reviewNotes:'保留使用者指定 Foodpanda 連結'})).status,200);
  const fallback = (await (await call('restaurants/branch-home',{...session('test-editor'),'X-Collection-Id':'home'})).json()).restaurant;
  assert.equal(fallback.foodpandaUrl,foodpandaUrl);
  assert.equal(fallback.openriceUrl,'');
  const createHeaders = { ...session('test-editor'), 'X-Collection-Id':'home', Origin:'https://bunbun.space', 'Content-Type':'application/json' };
  const meal = { restaurant:'測試餐廳', district:'mong_kok', food:'飯', diningDate:'2026-11-03', comment:'測試', score:3.5, channel:'dine_in' };
  const created = await mf.dispatchFetch(url('reviews'), { method:'POST', headers:createHeaders, body:JSON.stringify(meal) });
  assert.equal(created.status,201);
  const newId = (await created.json()).id;
  assert.equal((await db.prepare('SELECT restaurant_id id FROM reviews WHERE id=?').bind(newId).first()).id,'branch-home');
  const edited = await call(`reviews/${newId}`,createHeaders,{...meal,restaurant:'另一間餐廳'});
  assert.equal(edited.status,200);
  assert.notEqual((await db.prepare('SELECT restaurant_id id FROM reviews WHERE id=?').bind(newId).first()).id,'branch-home');
  const agentCreated = await mf.dispatchFetch(url('agent/reviews'), {method:'POST',headers:createHeaders,body:JSON.stringify(meal)});
  assert.equal(agentCreated.status,201);
  const list = await (await call('reviews',createHeaders)).json();
  assert(list.reviews.every((review)=>review.restaurantProfile?.id === review.restaurantId));
  // District correction uses an exact saved OpenRice page and updates only the
  // linked branch and its meal records in one guarded transaction.
  await db.prepare("UPDATE restaurant_branches SET openrice_url=?,manual_lock=0 WHERE id='branch-home'").bind(openriceUrl).run();
  await db.prepare("INSERT INTO photos(id,review_id,owner_id,collection_id,object_key,content_type,original_name,created_at) VALUES('district-photo','review-branch-home','admin','home','district-photo','image/jpeg','meal.jpg','2026-01-01')").run();
  await db.prepare("INSERT INTO restaurant_branches(id,collection_id,name,district,created_at,updated_at) VALUES('branch-collision','home','測試餐廳','central','2026-01-01','2026-01-01')").run();
  const linkedDistricts = await (await call('enrichment/restaurants/linked?limit=50',service)).json();
  assert(linkedDistricts.restaurants.some((r)=>r.id==='branch-home' && r.openriceUrl===openriceUrl));
  assert(!linkedDistricts.restaurants.some((r)=>r.id==='branch-excluded'));
  assert(!JSON.stringify(linkedDistricts).includes('私人訂單'));
  const beforeDistrict = (await (await call('enrichment/restaurants/branch-home',service)).json()).restaurant;
  const districtPayload = {expectedVersion:beforeDistrict.version,district:'prince_edward',openriceUrl,evidenceNote:'已讀取分店頁面並確認地區為太子'};
  const auditBefore = (await db.prepare('SELECT count(*) n FROM admin_audit').first()).n;
  assert.equal((await call('enrichment/restaurants/branch-home/district',service,{...districtPayload,district:'not_a_district'})).status,400);
  assert.equal((await call('enrichment/restaurants/branch-home/district',service,{...districtPayload,openriceUrl:'https://www.openrice.com/en/hongkong/r-sen-ryo-tsim-sha-tsui-japanese-sushi-sashimi-r188922'})).status,400);
  assert.equal((await call('enrichment/restaurants/branch-home/district',service,{...districtPayload,district:'central'})).status,409,'same-name branch in target district requires manual reconciliation');
  const correction = await call('enrichment/restaurants/branch-home/district',service,districtPayload);
  assert.equal(correction.status,200);
  const correctionBody = await correction.json();
  assert.equal(correctionBody.changed,true);
  assert.equal(correctionBody.restaurant.district,'prince_edward');
  assert(correctionBody.updatedReviews>=2);
  const corrected = (await (await call('enrichment/restaurants/branch-home',service)).json()).restaurant;
  assert.equal(corrected.district,'prince_edward');
  assert.equal(corrected.version,beforeDistrict.version+1);
  assert.equal((await db.prepare("SELECT count(*) n FROM reviews WHERE restaurant_id='branch-home' AND district!='prince_edward'").first()).n,0);
  assert.equal((await db.prepare("SELECT count(*) n FROM photos WHERE id='district-photo' AND review_id='review-branch-home'").first()).n,1);
  assert.equal((await db.prepare('SELECT count(*) n FROM admin_audit').first()).n,auditBefore+1);
  assert.equal((await call('enrichment/restaurants/branch-home/district',service,districtPayload)).status,409,'stale version must not rewrite reviews');
  const noop = await call('enrichment/restaurants/branch-home/district',service,{...districtPayload,expectedVersion:corrected.version});
  assert.equal(noop.status,200);
  assert.equal((await noop.json()).changed,false);
  await db.prepare("UPDATE restaurant_branches SET manual_lock=1 WHERE id='branch-home'").run();
  assert.equal((await call('enrichment/restaurants/branch-home/district',service,{...districtPayload,expectedVersion:corrected.version,district:'mong_kok'})).status,409);
  // Member-facing correction changes the existing branch, not the review identity.
  const identityPath = 'restaurants/branch-home/identity';
  const peekIdentity = await call(identityPath, createHeaders);
  assert.equal(peekIdentity.status, 200);
  const preview = await peekIdentity.json();
  const patchIdentity = { expectedVersion: preview.version, expectedReviewCount: preview.reviewCount, name: '分店正名', district: 'central' };
  assert(preview.reviewCount >= 2);
  assert.equal((await call(identityPath, {...createHeaders, ...session('test-viewer')}, patchIdentity)).status, 403);
  assert.equal((await call(identityPath, {...createHeaders, Origin:'https://evil.example'}, patchIdentity)).status, 403);
  assert.equal((await call('restaurants/branch-work/identity', createHeaders, patchIdentity)).status, 404);
  assert.equal((await call(identityPath, createHeaders, {...patchIdentity, expectedReviewCount:preview.reviewCount-1})).status, 409);
  assert.equal((await call(identityPath, createHeaders, {...patchIdentity, name:preview.name})).status, 409);
  assert.equal((await call(identityPath, createHeaders, {...patchIdentity, district:'unknown'})).status, 400);
  assert.equal((await call(identityPath, createHeaders, {...patchIdentity, openriceUrl:'https://example.invalid/restaurant'})).status, 400);
  const good = await call(identityPath, createHeaders, patchIdentity);
  assert.equal(good.status, 200);
  assert.deepEqual(await good.json(), {changed:true,updatedReviews:preview.reviewCount});
  const fixed = await (await call(identityPath, createHeaders)).json();
  assert.deepEqual(fixed, {...preview, name:patchIdentity.name, district:patchIdentity.district, version:preview.version+1});
  const branch = (await (await call('restaurants/branch-home', createHeaders)).json()).restaurant;
  assert.equal(branch.openriceUrl,openriceUrl);
  assert.equal(branch.foodpandaUrl,foodpandaUrl);
  assert.equal((await db.prepare("SELECT count(*) n FROM reviews WHERE restaurant_id='branch-home' AND restaurant=? AND district=?").bind(patchIdentity.name,patchIdentity.district).first()).n,preview.reviewCount);
  assert.equal((await db.prepare("SELECT count(*) n FROM photos WHERE id='district-photo' AND review_id='review-branch-home'").first()).n,1);
  assert.equal((await db.prepare("SELECT count(*) n FROM admin_audit WHERE action='restaurant.identity.update'").first()).n,1);
  assert.equal((await db.prepare("SELECT name FROM restaurant_branches WHERE id='branch-work'").first()).name,'測試餐廳');
  assert.equal((await call(identityPath, createHeaders, patchIdentity)).status,409);
  const unchanged = await call(identityPath,createHeaders,{...patchIdentity,expectedVersion:fixed.version});
  assert.deepEqual(await unchanged.json(), {changed:false,updatedReviews:0});
  assert.equal((await db.prepare("SELECT count(*) n FROM admin_audit WHERE action='restaurant.identity.update'").first()).n,1);
  // The pencil's unified form uses one guarded transaction for identity + links.
  const readBranch = async () => (await (await call(identityPath,createHeaders)).json());
  const rawBranch = () => db.prepare("SELECT * FROM restaurant_branches WHERE id='branch-home'").first();
  const auditCount = async () => (await db.prepare('SELECT count(*) n FROM admin_audit').first()).n;
  const mealsBefore = (await db.prepare("SELECT * FROM reviews WHERE restaurant_id='branch-home' ORDER BY id").all()).results;
  const opinionsBefore = (await db.prepare('SELECT * FROM review_opinions ORDER BY id').all()).results;
  const photosBefore = (await db.prepare('SELECT * FROM photos ORDER BY id').all()).results;
  const nextOpenrice = 'https://www.openrice.com/en/hongkong/r-test-restaurant-r12345';
  let saved = await readBranch();
  const identityBody = (changes={}) => ({name:saved.name,district:saved.district,expectedVersion:saved.version,expectedReviewCount:saved.reviewCount,...changes});
  const beforeLinkMeals = (await db.prepare("SELECT * FROM reviews WHERE restaurant_id='branch-home' ORDER BY id").all()).results;
  assert.equal((await call(identityPath,createHeaders,identityBody({openriceUrl:nextOpenrice}))).status,200);
  saved = await readBranch();
  assert.equal(saved.openriceUrl,nextOpenrice);
  assert.equal(saved.foodpandaUrl,foodpandaUrl,'omitted Foodpanda URL is preserved');
  assert.deepEqual((await db.prepare("SELECT * FROM reviews WHERE restaurant_id='branch-home' ORDER BY id").all()).results,beforeLinkMeals,'link-only save leaves meals and timestamps untouched');
  const unchangedVersion = saved.version;
  const unchangedAudit = await auditCount();
  assert.deepEqual(await (await call(identityPath,createHeaders,identityBody())).json(),{changed:false,updatedReviews:0});
  assert.equal((await readBranch()).version,unchangedVersion);
  assert.equal(await auditCount(),unchangedAudit);
  const beforeFailed = await rawBranch();
  for (const body of [
    identityBody({name:'invalid combined',openriceUrl:nextOpenrice+'?tracking=1'}),
    identityBody({name:'invalid combined',foodpandaUrl:'https://example.invalid/foodpanda'}),
    identityBody({name:'測試餐廳',district:'central',openriceUrl}),
    identityBody({name:'stale version',expectedVersion:saved.version-1,openriceUrl}),
    identityBody({name:'stale meal count',expectedReviewCount:saved.reviewCount+1,openriceUrl}),
  ]) {
    const failure = await call(identityPath,createHeaders,body);
    assert([400,409].includes(failure.status));
    assert.deepEqual(await rawBranch(),beforeFailed,'rejected combined edit must leave every profile column unchanged');
    assert.equal(await auditCount(),unchangedAudit);
  }
  // A failure after the branch update must roll back the entire D1 transaction.
  await db.prepare("CREATE TRIGGER test_reject_meal_update BEFORE UPDATE OF restaurant ON reviews WHEN NEW.restaurant='rollback test' BEGIN SELECT RAISE(ABORT,'synthetic rollback test'); END").run();
  assert.equal((await call(identityPath,createHeaders,identityBody({name:'rollback test',openriceUrl}))).status,500);
  assert.deepEqual(await rawBranch(),beforeFailed);
  assert.equal(await auditCount(),unchangedAudit);
  await db.prepare('DROP TRIGGER test_reject_meal_update').run();
  const combined = await call(identityPath,createHeaders,identityBody({name:'一併更新分店',district:'tsim_sha_tsui',openriceUrl,foodpandaUrl:''}));
  assert.equal(combined.status,200);
  assert.deepEqual(await combined.json(),{changed:true,updatedReviews:saved.reviewCount});
  saved=await readBranch();
  assert.equal(saved.id,'branch-home');
  assert.equal(saved.name,'一併更新分店');
  assert.equal(saved.district,'tsim_sha_tsui');
  assert.equal(saved.openriceUrl,openriceUrl);
  assert.equal(saved.foodpandaUrl,'','only an explicit empty URL clears the saved link');
  assert.equal(saved.version,unchangedVersion+1);
  assert.equal(await auditCount(),unchangedAudit+1);
  const finalMeals=(await db.prepare("SELECT * FROM reviews WHERE restaurant_id='branch-home' ORDER BY id").all()).results;
  assert.equal(finalMeals.length,mealsBefore.length);
  const stableMeal = ({restaurant,district,updated_at,...rest})=>rest;
  assert.deepEqual(finalMeals.map(stableMeal),mealsBefore.map(stableMeal),'preserve meal IDs, author, content, amount and branch association');
  assert(finalMeals.every(meal=>meal.restaurant===saved.name && meal.district===saved.district));
  assert.deepEqual((await db.prepare('SELECT * FROM review_opinions ORDER BY id').all()).results,opinionsBefore);
  assert.deepEqual((await db.prepare('SELECT * FROM photos ORDER BY id').all()).results,photosBefore);
  console.log('Unified editor passed: link-only, identity-only, combined, no-op, preserved IDs/content/photos/URLs, validation, collision, stale count/version, atomic rollback.');
  // Older branches can have an empty district and their linked meals can store NULL.
  await db.prepare("INSERT INTO restaurant_branches(id,collection_id,name,district,created_at,updated_at) VALUES('legacy-branch','home','舊餐廳','','2026-01-01','2026-01-01')").run();
  await db.prepare("INSERT INTO reviews(id,owner_id,collection_id,restaurant_id,restaurant,district,food,amount_cents,dining_date,created_at,updated_at) VALUES('legacy-meal','admin','home','legacy-branch','舊餐廳',NULL,'奶茶',1800,'2026-01-01','2026-01-01','2026-01-01')").run();
  const legacyPath = 'restaurants/legacy-branch/identity';
  const readLegacy = async () => (await (await call(legacyPath, createHeaders)).json());
  const readLegacyMeal = () => db.prepare("SELECT * FROM reviews WHERE id='legacy-meal'").first();
  const originalMeal = await readLegacyMeal();
  const legacy = await readLegacy();
  const linkOnlyLegacy = {name:legacy.name,expectedVersion:legacy.version,expectedReviewCount:legacy.reviewCount,openriceUrl:nextOpenrice};
  assert.equal(legacy.district,'');
  assert.equal((await call(legacyPath, createHeaders, linkOnlyLegacy)).status,200);
  assert.deepEqual(await readLegacy(),{...legacy,openriceUrl:nextOpenrice,reviewState:'verified',version:legacy.version+1});
  assert.deepEqual(await readLegacyMeal(),originalMeal,'a legacy link-only edit must not rewrite the meal');
  assert.equal((await call(legacyPath, createHeaders,{...linkOnlyLegacy,name:'舊餐廳（正名）',expectedVersion:legacy.version+1})).status,200);
  assert.equal((await readLegacyMeal()).district,null,'a rename must preserve an unknown district on the meal');
  assert.equal((await call(legacyPath, createHeaders,{name:'舊餐廳（正名）',district:'prince_edward',expectedVersion:legacy.version+2,expectedReviewCount:legacy.reviewCount})).status,200);
  const assigned = await readLegacy();
  assert.equal(assigned.openriceUrl,nextOpenrice);
  assert.equal(assigned.district,'prince_edward');
  assert.deepEqual(stableMeal(await readLegacyMeal()),stableMeal(originalMeal));
  assert.equal((await readLegacyMeal()).district,'prince_edward');
  assert.equal((await call(legacyPath, createHeaders,{name:assigned.name,district:'',expectedVersion:assigned.version,expectedReviewCount:assigned.reviewCount,openriceUrl})).status,400,'a populated district cannot be cleared');
  assert.deepEqual(await readLegacy(),assigned);
  console.log('Legacy branch passed: link-only edit, preserve NULL meal district on rename, assign a district, reject clearing it.');
  await mf.setOptions({ ...options, bindings:{} });
  assert.equal((await call('enrichment/restaurants',service)).status,403);
  console.log('API passed: authentication, group scopes, private data isolation, validation, stale writers, manual protection, audit, service disabled by default.');
} finally { await mf.dispose(); }
