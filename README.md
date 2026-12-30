# 多站点广告精准投放生态圈 · Multi-Site Advertising

[中文说明与演示步骤](README_CN.md) · [投放对照 / Live demo](https://ad.vcbrief.site/) · [偏好回放 / Replay](https://ad.vcbrief.site/replay) · [验收报表 / Test orders](https://ad.vcbrief.site/ad-demo/platform/admin/outcomes?traffic=test)

Follow one product from a store visit to an ad, a click, a simulated order and three ledger entries. Four independent Node.js services own separate SQLite databases and exchange signed HTTP requests. A standalone interview practice page connects as a third publisher.

## 项目结构 / Project structure

| Live site | Source | Responsibility |
| --- | --- | --- |
| [星海商城 · Store](https://ad.vcbrief.site/ad-demo/shop/) | [apps/shop](apps/shop) | Search, consent, product views, merchant submissions, cart and orders |
| [潮汐 · Tide Ads](https://ad.vcbrief.site/ad-demo/platform/login) | [apps/adplatform](apps/adplatform) | Creative review, ranking, budgets, attribution and settlement |
| [晨报 · News](https://ad.vcbrief.site/ad-demo/news/) | [apps/news](apps/news) | Bilingual reading, feedback and article ads |
| [微光 · Social](https://ad.vcbrief.site/ad-demo/social/) | [apps/social](apps/social) | Posts, reactions and sponsored feed items |
| [Talent Agent · Interview](https://ad.vcbrief.site/interview-demo) | [integrations/talent](integrations/talent) · [HTTP adapter](deploy/talent.js) | Interview practice, consented handoff and ad events |

Each core site uses `server.js` for routes, `lib/` for business rules, `db.js` for its own data and `views/` plus `public/` for its interface. [shared](shared) contains the common renderer, icons, content loading and ad visibility checks. [scripts](scripts) contains launchers, sample generation and tests. [deploy](deploy) packages the five sites and adapts requests for a single origin. [docs](docs) contains the report, API reference and walkthrough.

![Product visit and ad comparison](docs/screenshots/course-comparison.jpg)

## Run all five sites

Use Node.js 24 and npm in this repository. The course copy of the interview page is self-contained.

```bash
npm ci
npm ci --prefix integrations/talent
npm run preview:five
```

Wait for **五站已就绪** and open [the comparison](http://127.0.0.1:15900/). The launcher uses ports 15900–15905 and creates a disposable data set with 600 simulated visitors. Ctrl+C stops the preview and removes its temporary data. Use the four-site mode below for merchant submissions and approval. Public and packaged previews restrict administrative writes.

## Run the four course sites

[Store](http://127.0.0.1:3001) · [Tide Ads](http://127.0.0.1:3002) · [News](http://127.0.0.1:3003) · [Social](http://127.0.0.1:3004)

Use Node.js 24 and npm. In a fresh clone, run:

```bash
npm ci
npm run demo
```

The classroom demo initializes each site's `data/demo/` once. Its sample campaigns have no scheduled end date. User campaigns keep their own dates and budgets. Run `npm test` for the regression suite and `node scripts/verify-isolation.js --demo` to check database ownership.

In the standard mode, `npm run seed` resets the regular databases under `data/`. Once seeded, use `npm start` to preserve your session data. The services bind to loopback by default.

The local ad platform login screen lists the demonstration accounts. Use `merchant / demo123` to submit a creative from the storefront and `admin / admin123` to review it in Tide Ads. The advertiser and publisher dashboards display the activity for their own member account.

## Walk through a delivery

1. Open [Ad comparison](http://127.0.0.1:3001/demo) and select **同意并开始体验**. This gives you a fresh visitor ID.
2. Open the X1 camera or the Air running shoes, then return to the comparison. Identical outcomes share one preview. When the selections differ, both columns use the same eligible candidates. The first ranks by effective bid and the second also uses the visitor's interests.
3. Follow the links to the news site and the social feed with the same visitor ID. Find the actual ad and open its explanation. Keep at least half of the ad in view for one second, then click through to the product.
4. Follow **核对实际投放与结算** and sign in as the administrator. Match the delivery request to its impression, click, and ledger entries. Comparison previews are read-only.

The platform accepts approved creatives within their campaign budget. It charges CPM on an impression or CPC on a click, deduplicates repeated events, and credits 70% to the publisher and 30% to the platform.

The ranker combines 90 days of deduplicated browsing with a two-hour recency bonus. Topics recurring on three of the last four active days reduce the influence of older, infrequent alternatives. Categories and tags are evaluated separately. Confirmed exposures affect rotation. Compare the bid, rotation and personalized winners on the shop preview. Run `node scripts/evaluate-preferences.js --demo` against the synthetic inventory for a next-view comparison with last-view and frequency baselines. The admin dashboard distinguishes interest matches from actual changes to the bid-only winner. The decision metrics exclude previews and rows without a recorded baseline. Choose live, test, simulation or sample in the dashboard. Advertiser and publisher summaries default to live traffic. Historical live traffic can contain unmarked tests. Search the ledger by request ID or its first eight characters.

## From click to order

Use **同意并进入验收模式** for acceptance testing. Select a product, open a publisher through the comparison page, click its ad and add the product to the cart. Submit a simulated order and follow **查看转化效果**. The latest eligible same-product click within seven days receives credit once per visitor and traffic source. No real payment takes place. Test receipts are separate from live spend. Personalization is opt-in and can be withdrawn under **个性化设置**.

## Classroom walkthrough

Open the [preference replay](http://127.0.0.1:3001/demo/replay) and start autoplay. Four stages show a stable interest, a detour, a sustained change and expiry in about 20 seconds. The replay evaluates the same ranking policy against live inventory without writing views, impressions or charges. Return to the live comparison to demonstrate settlement.

## Expanded classroom inventory

Native four-site and five-site demos load 88 and 89 products respectively across 12 categories. They start with 98 and 100 ads respectively, including one pending creative. Nineteen advertisers have separate accounts. Extra product images are ImageGen illustrations of fictional items.

[Creative library](http://127.0.0.1:3002/login?next=%2Fadmin%2Fad-traces) · [30-day replay](http://127.0.0.1:3002/login?next=%2Fadmin%3Ftraffic%3Dsimulation%26days%3D30)

The one-time replay runs the platform's selection, impression, click and settlement logic for 600 simulated visitors. Exposure and click probabilities are scripted. Traffic never represents real commercial performance. The 80 new plans supply replay inventory. Each site initializes independently. Use `node scripts/verify-edition.js --demo` or `--demo` for a read-only audit.

Selection excludes a creative after two confirmed impressions per viewer and slot in a rolling 24-hour window. Equally relevant candidates rotate by prior creative and brand exposure. Pages avoid repeated destinations. Optional daily budgets release hourly in Shanghai time and are checked again at settlement.

![Campaign inventory](docs/screenshots/course-creatives.jpg)
![Replay metrics](docs/screenshots/course-simulation.jpg)

## Run with separate containers

With Docker running, execute `node scripts/start-containers.js`. Each service has a separate data volume and read-only root filesystem and runs as a non-root user. The storefront and each publisher connect to the ad platform on separate Docker networks. Run `node scripts/verify-containers.js` to inspect the running containers.

## Interview publisher

In the five-site preview, select **同意并进入验收模式**, open the M1 USB microphone and return to the comparison. Choose **授权匿名访客并前往** in the Talent Agent row. The store signs a two-minute grant. The interview page verifies it and requests an ad without sharing the interview answer. A qualifying microphone impression at ¥9.50 CPM costs ¥0.0095. The publisher receives ¥0.00665 and the platform receives ¥0.00285. Follow the product link to test order attribution.

![Interview practice with a sponsored placement](docs/screenshots/course-interview.jpg)

[Storefront](docs/screenshots/course-shop.jpg) · [Interview component](integrations/talent/src/app/interview-demo/interview-desk.tsx) · [Publisher SDK](integrations/talent/src/lib/interview-demo-ads.ts)

The storefront and campaign artwork include generated illustrations. Shared icons come from [Lucide](shared/Lucide.LICENSE).

## Checks and documentation

```bash
npm test
npm run seed
npm run verify
npm run smoke
```

Run these checks in a fresh clone. Seeding replaces regular local data. The smoke test writes demo visits and delivery records, so use a disposable copy for verification. This project includes local demo credentials and runs as a teaching environment.

- [Chinese project report](docs/项目报告.md)
- [Demonstration walkthrough](docs/演示脚本.md)
- [Ad delivery and settlement walkthrough](docs/广告生态验收.md)
- [API and signature reference](docs/接口说明.md)
- [Editorial and image credits](README_CN.md#晨报精读与素材来源)
