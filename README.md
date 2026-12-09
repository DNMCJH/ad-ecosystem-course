# Multi-Site Targeted Advertising Ecosystem

[中文说明](README_CN.md)

A course project connecting a storefront, an ad platform, a news site, and a social feed. Each site runs as its own application with a dedicated SQLite database. The sites exchange signed HTTP requests and scoped identity tokens.

| Site | Local URL | Database | What to try |
| --- | --- | --- | --- |
| Xinghai Store | [Storefront](http://127.0.0.1:3001) | `shop.db` | Browse products and submit a campaign |
| Tide Ads | [Ad platform](http://127.0.0.1:3002) | `adplatform.db` | Review creatives, inspect interests, and reconcile spend |
| Morning Edition | [News](http://127.0.0.1:3003) | `news.db` | Read bilingual features and see display ads |
| Twilight | [Social feed](http://127.0.0.1:3004) | `social.db` | Browse posts with an in-feed ad |

## Run the four course sites

Use Node.js 24 and npm. In a fresh clone, run:

```bash
npm ci
npm run seed
npm start
```

`npm run seed` recreates the four local demo databases. Once seeded, use `npm start` to preserve your session data. The services bind to loopback by default.

The local ad platform login screen lists the demonstration accounts. Use `merchant / demo123` to submit a creative from the storefront and `admin / admin123` to review it in Tide Ads. The advertiser and publisher dashboards display the activity for their own member account.

## Walk through a delivery

1. Open [Ad comparison](http://127.0.0.1:3001/demo) and select **用新访客开始**. This gives you a fresh visitor ID.
2. Open the X1 camera or the Air running shoes, then return to the comparison. Both columns use the same eligible candidates. The first ranks by effective bid and the second also uses the visitor's interests.
3. Follow the links to the news site and the social feed with the same visitor ID. Find the actual ad and open its explanation. Keep at least half of the ad in view for one second, then click through to the product.
4. Follow **核对实际投放与结算** and sign in as the administrator. Match the delivery request to its impression, click, and ledger entries. Comparison previews are read-only.

The platform accepts approved creatives within their campaign budget. It charges CPM on an impression or CPC on a click, deduplicates repeated events, and credits 70% to the publisher and 30% to the platform.

## Run with separate containers

With Docker running, execute `node scripts/start-containers.js`. Each service has a separate data volume and read-only root filesystem and runs as a non-root user. The storefront and each publisher connect to the ad platform on separate Docker networks. Run `node scripts/verify-containers.js` to inspect the running containers.

## Connect Talent Agent

Talent Agent's interview example is an optional third publisher. It runs in a separate Next.js application and connects to Tide Ads with its own publisher credential. The visitor can grant it the anonymous ID for two minutes. The demo works with preset interview questions and exchanges only ad-related fields. [Integration source](https://github.com/DNMCJH/talent-agent/tree/127996c44a3b1e56c5b59e78886f7303e6e55ca0/frontend/src/app/interview-demo)

Clone the Talent Agent integration branch next to this repository, install its frontend dependencies with pnpm, and start the five-site demo with Docker running:

```bash
git clone --branch feat/voice-mock-interview --single-branch https://github.com/DNMCJH/talent-agent.git ../talent-agent
git -C ../talent-agent checkout --detach 127996c44a3b1e56c5b59e78886f7303e6e55ca0
pnpm --dir ../talent-agent/frontend install --frozen-lockfile
node scripts/start-five.js ../talent-agent/frontend
```

Open the [five-site comparison](http://127.0.0.1:14101/demo). Start a fresh visitor, view the M1 USB microphone, then use **授权匿名访客并前往** in the Talent Agent row. The [interview example](http://localhost:14105/interview-demo) displays the resulting ad and reports actual impressions and clicks to Tide Ads.

![Three publishers in the ad comparison after a microphone visit](docs/screenshots/final-shop-demo.png)

[Interview ad](docs/screenshots/talent-interview.png) · [Settlement record](docs/screenshots/talent-settlement.png)

## Checks and documentation

```bash
npm run verify
npm run smoke
```

Run both after seeding a fresh clone. The smoke test writes demo visits and delivery records, so use a disposable copy for verification. This project includes local demo credentials and runs as a teaching environment.

- [Chinese project report](docs/项目报告.md)
- [Demonstration walkthrough](docs/演示脚本.md)
- [Ad delivery and settlement walkthrough](docs/广告生态验收.md)
- [API and signature reference](docs/接口说明.md)
- [Editorial and image credits](README_CN.md#晨报精读与素材来源)
