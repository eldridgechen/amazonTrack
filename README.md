# Amazon Tracking Assistant

## MOD 对账助手 1.3.0

[安装或更新独立油猴脚本](https://raw.githubusercontent.com/eldridgechen/amazonTrack/main/mod-reconcile.user.js) · [使用说明](docs/05-MOD对账助手.md)

先在 MOD 的 Deals → Locations 同步仓库地址。仅地址匹配的 Amazon 包裹参与物流对账，缺地址可逐条补录。支持隔离浏览器中的 Amazon 文件合并、MOD 收货核对和按实际 GROUP 核价。未绑定 Commit 的收货行可按同一 Deal 的同期报价复核，疑似扣减 1% 单独标记。原订单整理脚本可以继续独立使用。

升级时保留同名脚本及本地缓存。请勿把导出的订单、物流和核价 JSON 提交到仓库。

## Amazon 订单整理助手

[安装或更新 Amazon 物流号与包裹商品金额助手](https://raw.githubusercontent.com/eldridgechen/amazonTrack/main/amazon-tracking-assistant.user.js)

### 1.2.9 修复物流链接超过 80 个时漏取

当前页面已加载的订单卡片不再截断到前 80 个物流链接。相同链接只读取一次，仍逐个请求；单个页面读取失败会列入异常，其余继续处理。工作台显示候选数与成功读取数。尚未加载的订单或其他分页不会自动翻页读取。

### 1.2.8 订单单价与物流链接修复

同一价格组件内的无障碍文本与可视文本完全一致时只计一次，冲突时保留待识别。优先读取订单数量徽标。排除商品标题含 Sleep Tracking 的商品链接，缩短 Echo、Fire TV 和 Roku 常见型号名。同一次提取按订单复用解析结果，重新提取时刷新。金额为商品单价乘包裹数量，未分摊订单优惠。

### 1.2.7 筛选、导出与订单关联修复

列表仍简写前四种型号，筛选、复制 TSV 和导出 CSV 包含全部型号。筛选保留输入大小写，中文输入法组词时暂缓刷新。补充支持 `/gp/your-account/order-history`。物流页缺少订单详情时，按链接所在订单卡回退。多张卡同一链接的订单号有冲突时留空待复核。

### 1.2.6 样例修复版（待真实页面复测）

根据用户提供的诊断结构，读取包裹 `OL > LI` 缩略图数量徽标，单件无徽标按 1 件处理；不读取列表外的推荐商品。保留同一 ASIN 的不同商品行，过滤同一行内重复图片。商品名从订单商品行补齐，新增 `iPad A16` 简称。

订单单价从最小单商品购买行读取，不使用订单汇总金额。同 ASIN 跨订单且单价一致时可匹配；单价冲突、数量超出、缺价时仍显示待识别。合包样例的脱敏结构回归结果为 `iPad Air M4 ×3; MacBook Air 13 ×3; iPad A16 ×2`，金额 `$6,542.00`；同订单另一个包裹的商品不计入。

这是截图与诊断驱动的修复，已通过合成 HTML 回归，尚未在用户登录页面完成端到端复测。订单详情 DOM 与样例结构不一致时可能仍待识别，不能视为全部真实页面已验收。

重新提取后点击“复制诊断报告”，报告包含逐页祖先节点计数、名称来源类型、数量徽标线索，以及订单详情提取的商品数、数量和是否获得单价；不输出页面 HTML、商品名、URL、订单号或物流号。窗口标题显示版本号，可确认是否更新成功。

回归测试：先运行 `npm ci`，再运行 `npm test` 和 `npm run check`。`tests/item-parsing.test.js` 直接运行脚本内的实际解析函数及合成 HTML；`tests/critical-parsing.test.js` 是历史规则测试。HTML 解析依赖只用于开发测试，不打包到油猴脚本。

Tampermonkey userscript for Amazon US order history. It reads every package page linked from the loaded order cards and presents:

- tracking numbers read exactly from `.pt-delivery-card-trackingId`;
- all order IDs exposed by that package page (so a package can have multiple orders);
- a package item total only when the package items can be uniquely matched to order-detail items with an explicit item price.

`TBA...SEE` is normalized to the underlying `TBA...` number. Other text or URLs are never used to invent a tracking number. If product identity, quantity, or unit price cannot be confirmed, the value is **待识别**; an order total is never used as a substitute.

版本 1.1 新增本地物流工作台：可筛选和勾选包裹、复制单号或 TSV、导出 UTF-8 CSV，并把报单状态标记为“待报单”或“已报单（本地）”。物品名会压缩成便于报单核对的短名（如 `iPad Air M4 ×1`、`MacBook Air 13 ×4`），完整名称仍只在页面内用于匹配。该标记只保存在浏览器本地，不代表 BFMR、MOD 或任何平台已成功接收。

工作台的“复制诊断报告”只输出脚本版本、选择器和数量统计，不包含订单号、物流号、商品、地址或登录信息；页面结构变化时可将该报告用于排查。

## Install

1. Install Tampermonkey in your browser.
2. Create a new script and paste the content of `amazon-tracking-assistant.user.js`.
3. Save, open Amazon US order history, wait for the desired orders to load, and select **提取物流号及商品金额**.

The script only reads pages with same-origin authenticated `fetch` requests. It does not place orders, change order data, or submit forms.

## 产品与设计文档（中文）

本仓库当前是保守提取脚本；可视化工作台和报单辅助功能尚处于设计阶段。设计明确区分“已提取”和“平台已报单”，不会假设 BFMR/MOD 存在可用接口。

- [执行简报](docs/01-执行简报.md)：需求边界、交付及验证方式。
- [竞品与工作流调研](docs/02-竞品与工作流调研.md)：公开证据、推断与待确认事项。
- [产品需求文档（PRD）](docs/03-产品需求文档.md)：目标、功能优先级、规则、验收与路线图。
- [技术与交互设计](docs/04-技术与交互设计.md)：页面、数据模型、架构、可靠性、集成和安全。

## Scope and verification

The script was checked for JavaScript syntax and has fixture tests for the critical parsing rules. Amazon can change its page markup; before relying on price totals, compare a few output rows against the package and order-detail pages. Amounts marked **待识别** require manual review.
