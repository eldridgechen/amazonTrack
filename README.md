# Amazon Tracking Assistant

本仓库只维护 Amazon 物流助手、AmazonTrack 包裹与对账助手和 [MOD 原站辅助](apps/desktop/mod-assist.user.js) 三份独立油猴脚本及其文档和测试。客户端与 Chrome 扩展单独维护。使用本地脚本请核对管理器中实际版本。

## 按订单收货地址分流到 Buying Group、MOD 或 BFMR

在装有篡改猴（Tampermonkey）的 Chrome 中，点击下方脚本名即可安装或更新。若页面只显示源码，复制链接，在篡改猴「管理面板 → 实用工具 → 从 URL 安装」打开。核对名称和版本，更新原条目并保留存储。

同一批订单用一个入口读取即可。

下方更新链接指向 GitHub 主分支。若管理器显示较早的版本，说明该链接还未包含下方修复。使用本机测试包时请核对包内脚本版本。桌面端分流说明适用于 AmazonTrack Desktop 0.3.4 b19 本机测试版。

- [Amazon 物流助手 1.2.20](https://raw.githubusercontent.com/eldridgechen/amazonTrack/main/amazon-tracking-assistant.user.js) 在已有结果勾选包裹，点「按地址分流 · JSON」，填写该浏览器固定的来源别名。
- [AmazonTrack 包裹与对账助手 1.3.14](https://raw.githubusercontent.com/eldridgechen/amazonTrack/main/mod-reconcile.user.js) 在 Amazon 端点「导出此来源」。原有含地址的 mod-amazon-2 文件也可直接使用。

在 AmazonTrack Desktop 0.3.4 b19 的「包裹工作台」点「按地址分流」，选择 JSON 文件，用当前 Deal 的完整仓库地址核对。相同门牌、不同单元分别处理。缺地址、多平台共址、订单关联或单号有冲突会留待复核。Amazon 是购买渠道，收货平台按包裹判断。

核对会员标识、商品和已报单号后，手动将候选单号粘贴到 [Buying Group](https://buyinggroup.com/faqs) 的 Tracking Management → Tracking Import。助手不会执行 Commit、报单或付款。JSON 包含收货地址、订单与商品，请私下保管，不要上传。常规 CSV、TSV 和诊断不含地址。工作台维护在独立的私有仓库。

## AmazonTrack 包裹与对账助手 1.3.14

同一页面、来源和范围内优先复用两分钟内的成功结果。需要复查时可勾选「本次重新读取」，或在 Amazon 页面选择「重新读取当前页」。中止、验证或分页失败时不以半份记录覆盖原快照。切换浏览器环境时请核实来源别名。

[安装或更新独立油猴脚本](https://raw.githubusercontent.com/eldridgechen/amazonTrack/main/mod-reconcile.user.js) · [使用说明](docs/05-MOD对账助手.md)

先在 MOD 的 Deals → Locations 同步仓库地址。仅地址匹配的 Amazon 包裹参与物流对账，缺地址可逐条补录。支持隔离浏览器中的 Amazon 文件合并、MOD 收货核对和按实际 GROUP 核价。未绑定 Commit 的收货行可按同一 Deal 的同期报价复核，疑似扣减 1% 单独标记。原订单整理脚本可以继续独立使用。

升级时更新原条目并保留本地缓存。请勿把导出的订单、物流和核价 JSON 提交到仓库。

### 1.3.14 包裹与对账助手

- 在 Amazon，右下角打开「AmazonTrack 包裹与对账助手 1.3.14」。物流页优先「核对本页物流」，只看当前卡片。订单列表用「核对最新物流」，先确认范围。面板打开时不会误触背后另一份脚本的同名按钮，关闭或按 Esc 可退出。
- 「已采集」是本地记录。「待分流」请在本机工作台按地址核对。Buying Group 查重看 Carrier 历史，收货要看平台回执。MOD 网站仍点「MOD 对账」核实仓库、收货与核价。
- 旧收货明细的单号用加号、冒号、括号等符号分隔时，核对和导出会拦下每个相关候选。作废行跳过，件数和金额保留在原待拆分行。可用已有快照重新「导出此来源」，之前生成的文件不会自动修正。
- 沿用原脚本 `mod-reconcile.user.js`、原始名称和命名空间，管理器可能仍显示「MOD 对账助手 · Amazon 多账号」。请更新原条目并保留存储，勿新建第二份。来源别名、`mod-amazon-2` 文件、站点权限和缓存格式不变。

### 1.3.13 多单号收货记录查重

同一条 MOD 收货明细列有多个物流号时，「核对本页物流」「核对最新物流」和「导出此来源」按完整号码逐个查重。支持斜杠、竖线、顿号及中英文逗号和分号。可能断行或两号粘连时暂停相关候选，作废行不参与。请回到原明细核实，不能据此确认入库。

「导出核对明细」统一分组和明细的完整物流号写法，保留原始单号字段，并把多号明细涉及的包裹标为待复核。数量和金额只留在原待拆分组，不重复分配。使用 Desktop b18 时，旧文件请在新版脚本中用现有快照重新导出，无需重新访问 Amazon 或重新同步。b18 切换旧快照可能漏拦，请保留完整明细并在支持历史查重的版本重新核对。Buying Group 仍需另行核对各页 Carrier 主号、副号与仓库回执。

## MOD 原站辅助 0.2.1

可选安装。打开单个 MOD Deal，按需选择「复制整个 Deal」或「复制含仓库的 Deal」，复核每款商品的 UPC、链接和仓库单元。脚本可定位数量或报单位置，点击及提交由本人在原站完成。无需安装其它脚本。

## Amazon 订单整理助手

[安装或更新 Amazon 物流号与包裹商品金额助手](https://raw.githubusercontent.com/eldridgechen/amazonTrack/main/amazon-tracking-assistant.user.js)

### 1.2.20 / MOD 1.3.12 拆包与运输进度核对

「核对最新物流」按订单和配送组核对。同一组的重复导航只读一次，只有订单号、没有配送标识的组保留件数并显示「关联待复核」，其他有效组继续读取。不同组共用同一配送标识、标识重复或订单冲突时停止批次。两分钟内只改变导航参数（`ref`、`ref_`）或参数顺序可以复用成功结果，本地报单标记仍会重新核对。

物流页标题、当前节点或进度条互相矛盾时，同一运单保留单号用于查重，运输进度显示「进度冲突，待复核」。合包订单数与可核实的订单明细不符时，清除本页的旧核对结果。Amazon 物流、Buying Group 查重和仓库收货分别核实。

### 1.2.19 / MOD 1.3.11 订单关联与旧记录复核

常规提取支持仅带 `.order-card` 的订单卡。新入口要求订单标题、详情链接与配送组互相匹配。专用物流链接中的订单参数互相冲突时不发请求。物流页缺少详情链接时，仅保留唯一订单卡线索并标为待复核。若返回了其他订单的详情链接，停止跟进。Amazon 助手保留号码供复核，禁止直接复制这两类待复核号。MOD 助手会跳过错单包裹并保留原记录。

MOD 的旧记录若在长号前几位、末几位或多个分段之间换行，仅对相符的候选号提示复核。1.3.11 补充识别换行的同时短横线两侧带有空格的旧记录。Desktop b18 同样会检查带短横线的断行。明确的主副号仍独立处理。物流进度和同号拦截均不能代替收货回执。

### 1.2.18 / MOD 1.3.9 分段单号与防重复

两个脚本在 Amazon 专用物流字段和本地报单标记中识别分段的 USPS、UPS 和 TBA 号码，兼容重复短横线和空格。两个完整号码粘连时留待复核。预核文件只给出地址和配送组，出号后可在包裹页点「核对本页物流」，再到 Desktop 的「按地址分流 → 只查物流号」对照平台主副号。历史存在疑似断行时先检查清单。平台收货仍需独立凭证。

### 1.2.17 核对本页物流

在 Amazon 美国站英文版的 Track package 页面点「核对本页物流」。也可从「AmazonTrack 包裹与对账助手 1.3.14」打开同名功能。只读已打开的包裹，不重新请求物流页或订单详情，不写账本。两份脚本选一个入口即可。更新后在脚本管理器中核对版本号，再重新打开需要核对的页面。

| 要核对的内容 | 以什么为准 |
| --- | --- |
| 订单和预计日期 | 订单卡或该组的到货承诺。预计日期不证明发货 |
| 单号和运输进度 | 物流卡的唯一单号、当前节点、当前步骤和可识别的事件。第 1/4 步可以还没有单号。第 2/4 步显示已发货时，离开发货方设施不等于承运商已扫描 |
| Buying Group 收货 | 以对应账号的仓库回执和实际件数为准。平台跟踪历史用于查重，未找到记录仍需核实 |

同单不同配送组分开核对。关联不符时不套用其他包裹单号。同号进度矛盾时保留查重提示，进度待复核。只读面板的进度不写入原有导出文件或桌面账本。

### 1.2.16 分开看订单、物流与仓库收货

「核对最新物流」逐组显示 Amazon 订单进度和物流证据。Amazon 助手在本页显示可选取的只读结果，方便切换到工作台对照。关闭或离页时清除显示。已出号和待核单号分别统计订单页显示的配送组及件数。数量不确定时显示「件数待核」。实际收货件数请查仓库回执。预计送达只表示计划。有单号但无运输事件时显示「已出号 · 运输进度待核」。同一订单内各组独立判断。常规提取在关联订单下方显示进度，来源冲突时提示待核。导出格式不变。

在 Desktop 0.3.4 b19 的「按地址分流 → 只查物流号（无需文件）」可核对单个完整号码。用「追加 Buying Group 历史记录」加入 Carrier 列。主号或副号相同都拦截。清单未命中仍需核对其他页。是否收货另看仓库回执。

### 只核对最新一批物流

Amazon 美国站英文订单列表左下角点「核对最新物流」（Check latest tracking），或从右下角「AmazonTrack 包裹与对账助手 1.3.14」点同名按钮。刷新后按页面入口的版本核实是否更新。同一标签页内同一脚本的 Amazon 读取串行进行，两次请求开始至少间隔 2 秒。登录、验证或限流时停止，不自动重试。两份脚本只用一份核对，缓存各自独立。更新时请保留同名脚本的存储。若看到旧版，请先核对下载链接与版本号，避免重复安装。

- 先确认下单日、订单数和物流页数符合预期。范围限当前页最近下单日中可识别的配送组，没有翻页或其他订单详情请求。取消时不读取。遇到验证、跳转、限流、断网或页面变化就停止，不自动重试。
- 只从唯一的物流卡字段取号并核对订单链接。同号合并显示，缺号、多卡、跨批次和关联不清分开提示。页面内容一致时可在两分钟内复用，重新检查本机标记。物流详情页没有明确单号时不重新请求当前页。
- 只读结果不写账本、不生成报单清单。地址预核仍用「预核最新订单」。本地同号需要复核，未命中也要在[工作台核对 Buying Group 历史记录](docs/05-MOD对账助手.md#只核对最新物流)，不能据此认定平台未报。

### 1.2.14 分段单号与旧版报单标记

搭配 MOD 对账助手 1.3.5 和 Desktop 0.3.4 b15 使用。Amazon 专用物流字段、已报标记和桌面查重统一识别常见分段的 TBA、UPS 1Z 和 22 位数字单号。已报、待复核或状态异常的包裹不进入可复制清单。只将地址用于平台归类，会员标识和平台回执仍需单独核对。

更新原条目并保留存储。若管理器显示旧版本，请核对更新链接与脚本版本后再安装。遇到人机验证时先停止，验证完成后再核对当前订单。两份助手选一个读取即可。

### 1.2.13 配送组换序与报单查重

同一订单下的配送组换序不会多算件数。同款确实分成多组时分别保留。两分钟内只发生组内商品或配送组排序变化时，可复用本页同一来源的完整预核结果。数量、地址或来源变化会重新核对。遇到人机验证即停。升级后请用一份最新预核文件替换旧预览，避免混用旧版按位置编号的文件。

「复制单号」跳过本地已标记的单号，全部跳过时不会改剪贴板。CSV、TSV 保留完整勾选明细及状态用于核对。分流 JSON 将已标记包裹列为待复核。两个脚本都在导出前读取当前 Amazon 浏览器里的最新标记，兼容中文旧状态及 TBA 尾随的 SEE。存储异常时先检查浏览器，不要清空历史。

### 1.2.12 预核最新订单

在 Amazon 美国站英文订单列表选择「预核最新订单」（英文界面为 Preview latest orders），输入当前隔离浏览器的来源别名。也可使用 MOD 对账助手 1.3.5 的同名按钮，选其中一个即可。先看提示里的下单日和订单数。读取范围限本页最新日期、待发货或在途的配送组，普通商品行和轮播卡分别计数。已有地址优先复用，缺地址的订单最多各读取一次详情。两分钟内同一页面、来源和内容复用完整预核结果，遇验证或账户变化停止。

在本机工作台按地址分流，选择 Amazon-Precheck 文件。附加会员标识变化不影响仓库判断，仍要核实会员归属。仅显示待补物流，预核不会发货、生成物流号、写入 MOD 记录或代报。发货后重新用正式物流文件核对，粘贴已有的 Tracking 或 Carrier 内容，排除重复后再人工复核。

### 1.2.11 按订单收货地址分流

在已有结果中勾选需要核对的包裹，导出供桌面端使用的 JSON。导出时不会重新访问订单详情，普通表格和诊断报告仍省略地址。

### 1.2.10 减少重复读取

已打开的物流页直接从专用字段读取。当前标签页内的同一脚本串行读取物流和订单详情，当前版本两次请求的开始时间至少相隔两秒。两分钟内同页同范围可复用成功结果，显示原采集时间。需要新数据时选择「立即重新读取」。可手工中止。遇到登录、验证、访问限制或页面变化即停止，未尝试的页面单独计数，未知价格保持待识别。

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
2. Open the [Amazon userscript](https://raw.githubusercontent.com/eldridgechen/amazonTrack/main/amazon-tracking-assistant.user.js) and confirm the installation or update in Tampermonkey. Keep your existing script data.
3. Open Amazon US order history, wait for the desired orders to load, and select **提取物流号及商品金额**.

The script only reads pages with same-origin authenticated `fetch` requests. It does not place orders, change order data, or submit forms.

## 产品与设计文档（中文）

本仓库维护独立提取脚本。桌面工作台和 Chrome 助手由私有仓库维护。平台状态以实际回执为准。

- [执行简报](docs/01-执行简报.md)：需求边界、交付及验证方式。
- [竞品与工作流调研](docs/02-竞品与工作流调研.md)：公开证据、推断与待确认事项。
- [产品需求文档（PRD）](docs/03-产品需求文档.md)：目标、功能优先级、规则、验收与路线图。
- [技术与交互设计](docs/04-技术与交互设计.md)：页面、数据模型、架构、可靠性、集成和安全。

## 本地检查

使用已有开发依赖执行 npm run check 和 npm test。合成测试覆盖物流号后缀、拆分合包、商品短名与金额、同页复用、请求间隔与中止、仓库地址和 MOD 核价。脚本不会在不同指纹浏览器间共享会话或同步缓存。请在原站复核当次登录账号、最新状态和提交回执。

## Scope and verification

The script was checked for JavaScript syntax and has fixture tests for the critical parsing rules. Amazon can change its page markup; before relying on price totals, compare a few output rows against the package and order-detail pages. Amounts marked **待识别** require manual review.
