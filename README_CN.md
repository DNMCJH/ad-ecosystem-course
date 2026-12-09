# 多站点广告精准投放生态圈的设计与实现

[English README](README.md)

星海商城上报商品浏览，潮汐广告平台审核素材、累计兴趣、选择广告并结算费用。晨报和微光可以用同一位访客的标识请求广告，拿到与商品浏览相关的素材。四站分别运行，各自持有 SQLite 数据库。

| 站点 | 本机入口 | 数据库 | 主要功能 |
| --- | --- | --- | --- |
| 星海商城 | [商城](http://127.0.0.1:3001) | `shop.db` | 商品、商家中心、浏览上报 |
| 潮汐广告平台 | [后台](http://127.0.0.1:3002) | `adplatform.db` | 会员、审核、兴趣档案、投放与分账 |
| 晨报 | [新闻](http://127.0.0.1:3003) | `news.db` | 报道、双语精读、横幅和文章广告 |
| 微光 | [信息流](http://127.0.0.1:3004) | `social.db` | 图文帖子、原生广告与事件回传 |

## 快速开始

用 Node.js 24。首次克隆后在项目根目录执行：

```bash
npm ci
npm run seed
npm start
```

`npm run seed` 会重建四个本地演示数据库。后续直接运行 `npm start`。要测试容器隔离，在 Docker 就绪后执行 `node scripts/start-containers.js`，再运行 `node scripts/verify-containers.js`。容器分别挂载本站数据卷，以非 root 用户运行，商城、晨报和微光通过各自的 Docker 网络访问平台。

| 角色 | 账号 | 本地演示密码 |
| --- | --- | --- |
| 商城消费者 | `alice`、`bob`、`carol` | `demo123` |
| 商城商家 | `merchant` | `demo123` |
| 平台管理员 | `admin` | `admin123` |
| 广告投放商 | `advertiser` | `demo123` |
| 晨报广告位运营 | `news_pub` | `demo123` |
| 微光广告位运营 | `social_pub` | `demo123` |

## 演示精准投放与结算

1. 打开[投放对照](http://127.0.0.1:3001/demo)，点击「用新访客开始」。没有浏览兴趣时，每家媒体的两列应选到同一条广告。
2. 打开相机或跑鞋商品页，确认浏览已上报，再返回对照。左列按等效出价排序，右列计入访客兴趣。两列使用同一批候选素材、广告位与预算。
3. 从对照页进入两个媒体。查看晨报首页横幅、微光信息流第二条，展开「为什么看到这条」。至少一半广告可见并持续一秒时回传曝光，点击后回到商品页。
4. 在商城对照页选择「核对实际投放与结算」，以管理员身份按请求编号查看曝光、点击和流水。广告主、广告位运营可用各自账号查看消耗或收益。

对照预览只计算排序。实际媒体请求和可见曝光会留下投放记录。平台用整数 micros 记账，CPM 按曝光计费，CPC 按点击计费，媒体与平台按 70% / 30% 分账。重复回传按事件去重。

要从一条新素材演示完整流程，可用商家账号在商城提交，确认待审期间不会参加投放，再由平台管理员审核并查看两家媒体的投放与账务。[广告生态验收](docs/广告生态验收.md)

## Talent Agent 接入

Talent Agent 的模拟面试示例可作为第三家媒体。准备 Docker 与 pnpm，在课程项目根目录运行下列命令。[接入源码](https://github.com/DNMCJH/talent-agent/tree/127996c44a3b1e56c5b59e78886f7303e6e55ca0/frontend/src/app/interview-demo)

```bash
git clone --branch feat/voice-mock-interview --single-branch https://github.com/DNMCJH/talent-agent.git ../talent-agent
git -C ../talent-agent checkout --detach 127996c44a3b1e56c5b59e78886f7303e6e55ca0
pnpm --dir ../talent-agent/frontend install --frozen-lockfile
node scripts/start-five.js ../talent-agent/frontend
```

打开[五站投放对照](http://127.0.0.1:14101/demo)，开启新访客并浏览「星海 M1 USB 麦克风」，回到对照页点击 Talent Agent 行的「授权匿名访客并前往」。商城用 Ed25519 签发两分钟有效的匿名授权，示例页验签后用专属媒体账号请求广告。麦克风广告按 CPM ¥9.5 计费，单次有效曝光扣 ¥0.0095，媒体入账 ¥0.00665，平台入账 ¥0.00285。五站模式保留单独的本机密钥文件。[模拟面试示例](http://localhost:14105/interview-demo)

![同一访客浏览麦克风后三家媒体的投放对照](docs/screenshots/final-shop-demo.png)

[面试示例广告](docs/screenshots/talent-interview.png) · [平台结算记录](docs/screenshots/talent-settlement.png)

## 文档与验证

- [课程项目报告](docs/项目报告.md)
- [演示脚本](docs/演示脚本.md)
- [核心接口与签名](docs/接口说明.md)
- [答辩问题](docs/答辩问题.md)

`npm run verify` 核对库文件与表归属，`npm run smoke` 验证跨站身份、投放、审核、计费、权限与隔离。建议在初始化后的测试副本执行，测试会产生浏览和投放样例数据。当前配置面向本机课程演示。

## 晨报精读与素材来源

精读页收录真实报道的英文选段、中文译文、词句解析和复述题。文中预测以各篇原文的发布时间为准。

- 美国能源信息署，太阳能与美国发电量预测，2026 年 1 月 16 日。[原文](https://www.eia.gov/todayinenergy/detail.php?id=67005) · [EIA 内容使用说明](https://www.eia.gov/about/copyrights_reuse.php)
- NASA，2025 年全球气温，2026 年 1 月 14 日。[原文](https://www.nasa.gov/news-release/nasa-releases-global-temperature-data/) · [NASA / Apollo 17 配图](https://images.nasa.gov/details/as17-148-22727)
- NASA Science，韦布望远镜观测亚海王星，2025 年 5 月 5 日。想象图署名 NASA、ESA、CSA 和 Dani Player（STScI）。[原文](https://science.nasa.gov/missions/webb/nasas-webb-lifts-veil-on-common-but-mysterious-type-of-exoplanet/) · [NASA 媒体使用说明](https://www.nasa.gov/nasa-brand-center/images-and-media/)

| 素材 | 来源 |
| --- | --- |
| 太阳能设施 | [Pexels 356036](https://www.pexels.com/photo/356036/) |
| 相机、跑鞋、香薰机 | [Pexels 90946](https://www.pexels.com/photo/90946/)、[4932920](https://www.pexels.com/photo/4932920/)、[11001974](https://www.pexels.com/photo/11001974/) |
| 耳机、精华、摄影集 | [Pexels 11199906](https://www.pexels.com/photo/11199906/)、[8490165](https://www.pexels.com/photo/8490165/)、[4553502](https://www.pexels.com/photo/4553502/) |
| 帐篷、手冲咖啡壶 | [Pexels 10771788](https://www.pexels.com/photo/10771788/)、[18150916](https://www.pexels.com/photo/18150916/) |
| 麦克风 | [James Jeremy Beckers / Unsplash](https://unsplash.com/photos/a-microphone-on-a-stand-on-a-table-S7LjPdDlB4s) |
| 晨报城市头版 | [Pexels 1034662](https://www.pexels.com/photo/1034662/) |
| 科技、文化与咖啡 | [Pexels 1714208](https://www.pexels.com/photo/1714208/)、[1674049](https://www.pexels.com/photo/1674049/)、[302899](https://www.pexels.com/photo/302899/) |
| 户外配图 | [Pexels 210186](https://www.pexels.com/photo/210186/)、[1366919](https://www.pexels.com/photo/1366919/) |

[Pexels 许可](https://www.pexels.com/license/) · [Unsplash 许可](https://unsplash.com/license)
