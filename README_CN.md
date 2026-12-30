# 多站点广告精准投放生态圈

[English README](README.md) · [在线投放对照](https://ad.vcbrief.site/) · [偏好回放](https://ad.vcbrief.site/replay) · [验收报表](https://ad.vcbrief.site/ad-demo/platform/admin/outcomes?traffic=test)

在商城浏览一件商品，为什么晨报和微光会出现相关广告？点击广告后下单，广告主、媒体和平台各记了多少钱？这个 Web 应用开发课程项目把这条路径拆成五个可访问的站点。四个核心站点各有进程和 SQLite 数据库，通过签名 HTTP 请求协作。Talent Agent 的模拟面试页作为第三家媒体接入。

## 网站与项目结构

| 网站 | 源码 | 主要职责 |
| --- | --- | --- |
| [星海商城](https://ad.vcbrief.site/ad-demo/shop/) | [apps/shop](apps/shop) | 商品搜索、浏览授权、商家投放、购物车与模拟订单 |
| [潮汐广告平台](https://ad.vcbrief.site/ad-demo/platform/login) | [apps/adplatform](apps/adplatform) | 审核、兴趣建模、广告排序、预算、分账与归因 |
| [晨报](https://ad.vcbrief.site/ad-demo/news/) | [apps/news](apps/news) | 双语精读、阅读反馈、横幅与文中广告 |
| [微光](https://ad.vcbrief.site/ad-demo/social/) | [apps/social](apps/social) | 图文动态、点赞收藏、推荐及信息流广告 |
| [Talent Agent](https://ad.vcbrief.site/interview-demo) | [integrations/talent](integrations/talent) · [服务入口](deploy/talent.js) | 五个方向的模拟面试练习、广告展示与点击回传 |

每个核心站点的 `server.js` 负责 HTTP 路由，`lib/` 实现业务规则，`db.js` 管理本站数据库，`views/` 与 `public/` 负责页面和交互。[shared](shared) 复用视图、图标、内容加载和曝光判定。[scripts](scripts) 负责启动、生成课堂样本和回归测试。[deploy](deploy) 提供五站打包与请求适配代码。[docs](docs) 收录接口、报告和演示步骤。

![在商城对比按出价和按兴趣选出的广告](docs/screenshots/course-comparison.jpg)

## 在本机运行五站

安装 Node.js 24 和 npm，在仓库根目录运行以下命令。无需另外下载 Talent Agent，也无需模型服务。

```bash
npm ci
npm ci --prefix integrations/talent
npm run preview:five
```

看到「五站已就绪」后打开 [本机演示](http://127.0.0.1:15900/)。首次启动会生成 600 位模拟访客的历史记录。预览使用 15900 至 15905 端口，数据库与日常开发环境隔离。按 Ctrl+C 结束后清除本次预览数据。公开站和本机五站预览均限制管理写入。如需提交素材、执行审核，请使用下方四站开发模式。

## 四站开发与管理操作

| 星海商城 | 潮汐广告平台 | 晨报 | 微光 |
| --- | --- | --- | --- |
| [3001](http://127.0.0.1:3001) | [3002](http://127.0.0.1:3002) | [3003](http://127.0.0.1:3003) | [3004](http://127.0.0.1:3004) |

使用 Node.js 24。课堂演示推荐在项目根目录执行以下命令。已安装依赖时可跳过第一行。

```bash
npm ci
npm run demo
```

打开[投放对照](http://127.0.0.1:3001/demo)。首次启动自动初始化各站的 `data/demo/`，后续复用。这个模式的预置计划不设截止日期，新建计划正常执行排期和预算限制。四站模式可演示商家提交和管理员审核。以下带 `--demo` 的只读检查针对这套持久化演示库。

常规模式仍用 `npm start` 读取各站 `data/` 下的原库。仅在需要重新初始化时执行 `npm run seed`，它会清空常规库的数据。
要测试容器隔离，在 Docker 就绪后执行 `node scripts/start-containers.js`，再运行 `node scripts/verify-containers.js`。容器分别挂载本站数据卷，以非 root 用户运行，商城、晨报和微光通过各自的 Docker 网络访问平台。

| 角色 | 账号 | 本地演示密码 |
| --- | --- | --- |
| 商城消费者 | `alice`、`bob`、`carol` | `demo123` |
| 商城商家 | `merchant` | `demo123` |
| 平台管理员 | `admin` | `admin123` |
| 广告投放商 | `advertiser` | `demo123` |
| 晨报广告位运营 | `news_pub` | `demo123` |
| 微光广告位运营 | `social_pub` | `demo123` |

## 三分钟演示从广告到订单

打开[公网投放对照](https://ad.vcbrief.site/ad-demo/shop/demo)或[本机五站预览](http://127.0.0.1:15900/)，点击「同意并进入验收模式」。测试访客有独立购物车、库存额度和订单。请在同一浏览器、同一个域名完成以下步骤。

1. 搜索「USB 话筒」或直接浏览麦克风，返回对照页，点击「授权匿名访客并前往」进入 Talent Agent。
2. 点击麦克风广告返回商城，加入购物车，数量改为 2 后提交模拟订单。订单详情显示匹配素材与请求编号，不收真实款项。
3. 点击「查看转化效果」，以管理员身份进入验收报表。按订单尾号与请求编号核对成交额和分账。一次点击只归因一次，未点广告直接购买的商品行归为自然成交。
4. 浏览相机，从商城进入晨报和微光，对比推荐与最新排序。前台连续可见满 8 秒、收藏、点赞和减少此类会参与后续排序。面试回答仅保存在标签页。
5. 通过「管理授权」撤回，清除商城浏览和平台兴趣。关闭期间的订单不上传。再次开启不补报历史私密订单。

现场、验收、模拟和样例分开查看。验收数据只能验证流程。点击转化率按获归因点击数除以点击数，每单成本按广告费除以归因订单数，ROAS 按归因商品成交额除以广告费。每位转化访客成本无法区分新客与复购。近 30 天现场数据按素材做平滑估计，曝光至少 30 次才影响出价比较和排序分数，调整系数限制在 0.85 至 1.15。

## 演示精准投放与结算

1. 打开[投放对照](http://127.0.0.1:3001/demo)，点击「同意并开始体验」。没有浏览兴趣时，两种排序选中同一条广告，页面合并为一张预览图。
2. 打开相机或跑鞋商品页，确认浏览已上报，再返回对照。当结果不同，左图按等效出价排序，右图计入访客兴趣。相同结果只展示一次，媒体入口仍各自独立。
3. 从对照页进入两个媒体。查看晨报首页横幅、微光信息流第二条，展开「为什么看到这条」。至少一半广告可见并持续一秒时回传曝光，点击后回到商品页。
4. 在商城对照页选择「核对实际投放与结算」，以管理员身份按请求编号查看曝光、点击和流水。广告主、广告位运营可用各自账号查看消耗或收益。

对照预览只计算排序。实际媒体请求和可见曝光会留下投放记录。平台用整数 micros 记账，CPM 按曝光计费，CPC 按点击计费，媒体与平台按 70% / 30% 分账。重复回传按事件去重。

要从一条新素材演示完整流程，可用商家账号在商城提交，确认待审期间不会参加投放，再由平台管理员审核并查看两家媒体的投放与账务。[广告生态验收](docs/广告生态验收.md)

## 商品、广告与模拟访客

本机 Node 演示在启动时按站点分别初始化一次，使用独立的演示库。若已经存在旧演示数据，先保留既有记录，再追加扩展数据。首次回放会比以后的启动慢。普通 `npm start` 和 Docker 仍使用基础样例。

| 本机模式 | 商品 | 品类 | 广告 | 有素材的广告主 |
| --- | ---: | ---: | ---: | ---: |
| `npm run demo` | 88 | 12 | 98 | 19 |
| `npm run preview:five` | 89 | 12 | 100 | 19 |

以上为未手动增删时的初始规模，均含一条待审广告。五站中 10 件商品有两套已审核创意，有的共用商品图但标题不同。品牌广告主使用独立平台账号，例如弧度 `brand_01 / demo123` 和回响 `brand_02 / demo123`。商城仍用一个商家账号管理目录。

- 打开[素材库](http://127.0.0.1:3002/login?next=%2Fadmin%2Fad-traces)，选择管理员。按品类、品牌、标题或编号筛选，点击素材可追踪投放与结算。
- 在[投放对照](http://127.0.0.1:3001/demo)通过「全部商品」选择任意在售商品。相同候选只展示一组对照。连续看同一版位时，素材会根据有效曝光次数轮换。
- [30 天模拟回放](http://127.0.0.1:3002/login?next=%2Fadmin%3Ftraffic%3Dsimulation%26days%3D30)使用合成数据。600 位匿名访客由脚本生成，具有不同偏好和浏览时间。商城与平台从同一份静态样本和时间基准分别初始化。平台按时间顺序调用实际兴趣、选材、曝光、点击和记账函数，不在浏览器逐页访问媒体，不伪造媒体回调。回放只使用新建的 80 个推广计划，不消耗原有计划预算。它只运行一次，日期窗口会随时间向前移动。
- 管理员总览可在「现场投放」与「模拟回放」间切换，7 天与 30 天选项只控制趋势图。现场投放可能含本机浏览器验收流量。模拟回放的曝光和点击概率由脚本设定，不能用来估计真实商业效果。后台可按现场、验收、模拟、初始样例查看，广告主和媒体默认展示现场数据。验收不消耗现场预算，历史未标注的浏览器测试仍可能计入现场。

![广告素材库](docs/screenshots/course-creatives.jpg)

## 答辩快速演示

打开[偏好回放](http://127.0.0.1:3001/demo/replay)，点击「自动演示」，约 20 秒可依次展示形成、误点、转移、消退。也能换商品追加一天或暂停浏览 30 天、91 天。模拟时间只改变内存里的事件年龄，广告候选按当前时间过滤，不会修改个人画像、预算或真实投放记录。详见[演示脚本](docs/演示脚本.md)。

现场浏览在商城落库时一并登记同步状态。超时、限流和服务端故障触发退避重试，含首次最多尝试 8 次。商家中心可查看等待同步与待排查数量。晨报与微光在回传前核对访客与请求归属。

## 指标与复查

用新访客依次浏览便携三脚架、皮革相机包、人像定焦镜头和针织盖毯。回到「投放对照」，查看类目分和「为什么选中」。在初始库存且未曝光时，摄影偏好仍占优。单看亚麻靠垫和针织盖毯只有一天的家居兴趣，两个商品都带织物标签，无法据此认定长期偏好。

平台根据近 90 天的有效浏览形成偏好。同日同类目和标签组合只保留一次，跨日重复和近期探索分别加权。最近 4 个浏览日内，某个类目至少出现 3 天时，只出现 0 或 1 天的类目在窗口之前的历史分保留四分之一。标签独立应用同样的规则。详见[排序规则](docs/项目报告.md#42-广告排序)。

用 `node scripts/evaluate-preferences.js --demo`检查下一次浏览的类目和商品命中数。脚本仅只读访问模拟数据，使用固定的 80 件商品，不考虑预算与曝光。课堂数据和单种子压力测试参与了调参。另有五组随机种子，分别模拟稳定兴趣和第 9 天起切换兴趣，每天有 25% 概率随机浏览。每组前 12 天用于预测第 13 天。频次基线分别预测最常见类目和最常见商品，并列时取最近一次。该实验不能估计广告点击率或收入。

管理员总览按所选来源计算累计数据，初始样例另在结算流水查阅。兴趣命中、改变首选及对账只覆盖当前来源中留有出价首选的请求。偏好改变轮换结果的比例仅计算留有轮换对照的请求。预览没有投放记录。平台以广告请求时间按北京时间归集。点击率按点击数除以曝光数计算，分母为零时显示「—」。点击访客档案里的请求编号可核对整笔流水，结算页也支持输入媒体展示的前 8 位编号。

同一访客、版位、素材在滚动 24 小时内已有两次确认曝光时，后续请求会排除该素材。预览和未曝光的请求不占次数。多版位页面排除已选落地页，同品牌素材会降权。多个有效浏览组合下，跨媒体看过的落地页也会降权。计划可设日预算，按北京时间每小时释放 1/24，按天重置。选材和结算各检查一次，不预扣预算。已返回的并发广告仍可能在回传时因额度不足而不计费。

执行 `node scripts/verify-edition.js --demo` 可只读核验模拟事件、商品素材、曝光频控、日消耗、总预算和三方流水。这项检查面向未手工删除过样本的本机演示库。

![模拟回放统计](docs/screenshots/course-simulation.jpg)

`npm test` 在内存及临时数据库运行排序、排期、分账和统计测试。排序用六类有对应广告的样例商品，先浏览第一件两次、再浏览最后一件一次，覆盖 36 组有序组合及两个主版位。测试衡量最后一件商品对应广告是否胜出，不衡量真实点击增量。使用 `node scripts/verify-isolation.js --demo` 检查四站开发模式的数据库隔离。

## Talent Agent 接入

课程仓库收录[面试练习组件](integrations/talent/src/app/interview-demo/interview-desk.tsx)、[广告接入代码](integrations/talent/src/lib/interview-demo-ads.ts)和[独立服务](deploy/talent.js)。五站预览只运行面试练习，登录、简历、模型等功能属于独立的 Talent Agent 项目。练习回答留在浏览器标签页。

在投放对照中浏览麦克风，再通过 Talent Agent 行跳转。商城签发有效期两分钟的匿名授权，面试页验签后向广告平台请求素材。若命中麦克风广告，按每千次曝光 9.5 元计算，一次有效曝光扣 0.0095 元，媒体和平台分别获得 0.00665 元与 0.00285 元。点击后可在商城模拟下单，核对订单归因。

![模拟面试页与广告位](docs/screenshots/course-interview.jpg)

[商城首页](docs/screenshots/course-shop.jpg) · [共享图标与许可](shared/Lucide.LICENSE)

## 文档与验证

- [课程项目报告](docs/项目报告.md)
- [演示脚本](docs/演示脚本.md)
- [核心接口与签名](docs/接口说明.md)
- [答辩问题](docs/答辩问题.md)

`npm test` 执行回归测试。在全新的测试副本中先运行 `npm run seed` 初始化常规库，再用 `npm run verify` 核对库文件与表归属，`npm run smoke` 验证跨站身份、投放、审核、计费、权限与隔离。建议在初始化后的测试副本执行，测试会产生浏览和投放样例数据。当前配置面向本机课程演示。

## 晨报精读与素材来源

新增 80 件商品的图片由 ImageGen 生成并在两站分别本地保存，品牌、价格、库存和评价均为虚构示例。相机、耳机、跑鞋和麦克风的宽幅场景图由 ImageGen 参考项目已有商品图生成，仅供课程演示。商城切换场景图不产生额外浏览事件。广告平台只为匹配预置标题和图片路径的素材提供对应宽幅图，其他广告保留原素材。

晨报有 7 篇根据公开资料独立编写的双语长文，每篇 12 段，附章节目录、3 项关键数据、词句笔记、复述题与原始资料链接。文中预测以资料发布时间为准。微光在初始 8 条动态外补充 28 条社区样例，资料帖附来源。Talent Agent 的课程练习页覆盖 5 个方向、25 道情境题，回答和复习状态保存在当前标签页。

信息流首条广告在第 1 条动态后，后续位置随动态数量分配，36 条动态时在第 9、17、24、32 条后。正文广告在第 4 和第 9 段后。新增广告接近视口才请求，页面长度不足或相邻广告间距不足一屏会跳过。页面主题只影响当次排序，不写入个人画像。文章和回放可在鼠标悬停时预取，不预取商品页、真实投放和回传接口。

- 英国铁路与公路办公室，[2024/25 车站客流](https://dataportal.orr.gov.uk/media/msigcn24/station-usage-2024-25-statistical-release.pdf)
- 国际电信联盟，[2025 年全球联网数据](https://www.itu.int/en/mediacentre/Pages/PR-2025-11-17-Facts-and-Figures.aspx)
- 美国国家公园管理局，[大烟山国家公园旅游经济](https://www.nps.gov/grsm/learn/news/tourism-to-great-smoky-mountains-national-park-contributes-%242-billion-to-local-economy.htm)
- 荷兰国立博物馆，[《夜巡》数字化](https://www.rijksmuseum.nl/en/press/press-releases/rijksmuseum-publishes-717-gigapixel-photograph-of-the-night-watch)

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
