// ==UserScript==
// @name         Amazon 物流号与包裹商品金额助手
// @namespace    https://github.com/eldridgechen/amazonTrack
// @version      1.2.22
// @description  从 Amazon 物流详情页精确读取运单号，提供本地复核、导出及 Buying Group 地址分流。
// @match        https://www.amazon.com/your-orders/*
// @match        https://www.amazon.com/gp/css/order-history*
// @match        https://www.amazon.com/gp/your-account/order-history*
// @match        https://www.amazon.com/progress-tracker/*
// @match        https://www.amazon.com/gp/progress-tracker/*
// @match        https://www.amazon.com/gp/your-account/order-details*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  const BUTTON_ID = 'amazon-tracking-assistant-button';
  const PANEL_ID = 'amazon-tracking-assistant-panel';
  const STORAGE_KEY = 'amazon-tracking-assistant-submissions-v1';
  const SCRIPT_VERSION = '1.2.22';
  const ORDER_RE = /\b\d{3}-\d{7}-\d{7}\b/g;

  const text = value => String(value || '').replace(/\s+/g, ' ').trim();
  const unique = values => [...new Set(values.filter(Boolean))];
  const orderIds = value => unique(String(value || '').match(ORDER_RE) || []);

  const LANGUAGE_KEY = 'amazon-tracking-assistant-language-v1';
  const MESSAGES = {
    en: {
      checkTracking: 'Check latest tracking', checkCurrent: 'Check this package', trackingLabels: {
        orders: ' orders · ', pages: ' tracking pages', ask: 'Check only these pages without reading details, saving or submitting. Continue?',
        noLinks: 'No safe tracking links. Check Your Orders.', noLink: 'No tracking link',
        verification: 'Stopped. Complete the human verification on Amazon, then check this package. No automatic retry.',
        stopped: 'Stopped. Check sign-in, verification, rate limits or page changes. No automatic retry.',
        multiple: 'Multiple tracking fields, review', missing: 'No tracking number shown', invalid: 'Review tracking format', mismatch: 'Review order link',
        held: 'Local match, blocked', unknown: 'Local marks unavailable, hold submission', pending: 'Check platform history', merged: 'Same number grouped',
        order: 'Order', logistics: 'Tracking', unconfirmed: 'Check status', placed: 'Placed', preparing: 'Preparing to ship', unshipped: 'Not yet shipped', shipped: 'Shipped',
        eta: 'Estimated delivery', unscheduled: 'Date pending', late: 'Delayed', transit: 'In transit', out: 'Out for delivery', delivered: 'Delivered per Amazon',
        group: ' group(s)', units: ' unit(s)', unknownUnits: 'Quantity unconfirmed', waiting: 'Number unverified',
        departed: 'Left the shipper facility', step: 'Step {step}', conflict: 'Conflicting progress, review',
        numbered: 'Number issued', unchecked: 'Transit not verified', receipt: 'Warehouse receipt · Unconfirmed', check: 'Duplicate check',
        notice: 'Order suffix / group · Verify receipt with the warehouse. Check reporting history with the suggested recipient.', cached: ' · Cached results',
      },
      precheck: 'Preview latest orders', previewError: 'No eligible orders or incomplete details. Check the latest order date and sign-in on Your Orders.',
      previewAsk: 'Preview {count} orders placed on {date} on this page. Read at most one detail per order missing an address. Private JSON for local routing only. Enter the browser alias.',
      extract: 'Extract packages & amounts', extracting: 'Reading package pages…', again: 'View packages & amounts',
      refresh: 'Read again now', previous: 'View previous successful read',
      cancelRead: 'Stop reading', cancelled: 'Stopped by you. Completed {count} packages. Not attempted: {remaining} package pages.',
      captured: 'Read at {time}. Successful results can be reused on this page for 2 minutes.',
      reused: 'Reused the read from {time}. No new requests. Use Read again now to check for changes.',
      stopped: 'Stopped for sign-in, verification, a limit, interruption or page change. Completed {count} packages. Not attempted: {remaining} package pages. Check Amazon before reading again.',
      guide: 'How matching and amounts work', more: 'More tools',
      title: 'Amazon Package Workbench', close: 'Close', language: 'Language', system: 'System language',
      overview: 'Read {visited} of {total} candidate package pages; found {count} tracking numbers; {errors} errors.',
      warning: 'Tracking numbers come only from .pt-delivery-card-trackingId. Review means fallback or conflicting order details. Submitted (local) is not a platform receipt.',
      amountHelp: 'Package item total = confirmed item unit prices × package quantities (USD); excludes tax, shipping and order-level adjustments. Missing prices or ambiguous matches remain unidentified.',
      groupingHelp: 'Items are grouped by model, ignoring recognized colors and storage sizes. Expand to review original names and quantities. Unknown models keep their original names.',
      routing: 'Route by address · JSON', routingAlias: 'Export {count} selected packages with shipping addresses and order details for local routing. Keep this file private. Enter the same browser alias used for imports.',
      routingInvalid: 'Use 1–32 letters, digits, periods, underscores or hyphens.', routingEmpty: 'Select a package first.',
      marksError: 'Local submission records could not be verified. Check browser storage before continuing.',
      excluded: 'Skipped {count} locally marked or unverified tracking numbers.',
      filter: 'Filter tracking, order or item', copyNumbers: 'Copy tracking numbers', copyTable: 'Copy TSV', csv: 'Export CSV', diagnostic: 'Copy diagnostics',
      tracking: 'Tracking number', orders: 'Linked orders', items: 'Associated items', amount: 'Package item total (USD)', orderState: 'Order association', submission: 'Submission status',
      confirmed: 'Confirmed', review: 'Needs review', unknown: 'Unidentified', notFound: 'Not found',
      pending: 'Pending submission', submitted: 'Submitted (local)', markPending: 'Mark pending', markSubmitted: 'Mark submitted (local)',
      details: 'Original items', errors: 'Read errors ({count})', selectAll: 'Select all visible packages', selectRow: 'Select package {tracking}',
      partial: 'Some items or quantities need review', failed: 'Read or parse failed',
      diagPath: 'Page path', diagCards: 'Order cards', diagLinks: 'Candidate links', diagVisited: 'Pages read', diagFound: 'Tracking numbers found', diagMissing: 'Missing tracking field', diagErrors: 'Read errors',
      diagPolicy: 'Policy: dedicated tracking field only; no whole-page guesses for order associations.'
    },
    'zh-CN': {
      checkTracking: '核对最新物流', checkCurrent: '核对本页物流', trackingLabels: {
        orders: ' 笔订单 · ', pages: ' 个物流页', ask: '只核对上述范围，不读取订单详情，不写入或提交。继续吗？',
        noLinks: '没有可安全读取的物流链接，请核对订单页。', noLink: '无物流链接',
        verification: '已停止。请在 Amazon 完成人机验证，再核对本页物流。未自动重试。',
        stopped: '已停止。请检查登录、人机验证、访问限制或订单页面变化。未自动重试。',
        multiple: '多条物流字段，待复核', missing: '未显示物流号', invalid: '物流号格式待复核', mismatch: '关联待复核',
        held: '本地同号，已拦截', unknown: '本地记录不可用，暂停报单', pending: '待核对平台历史', merged: '同号合并',
        order: '订单', logistics: '物流', unconfirmed: '进度待核', placed: '已下单', preparing: '准备发货', unshipped: '待发货', shipped: '已发货',
        eta: '预计送达', unscheduled: '日期待定', late: '延误', transit: '运输中', out: '派送中', delivered: 'Amazon 显示送达',
        group: ' 组', units: ' 件', unknownUnits: '件数待核', waiting: '待核单号',
        departed: '已离开发货方设施', step: '第 {step} 步', conflict: '进度冲突，待复核',
        numbered: '已出号', unchecked: '运输进度待核', receipt: '平台收货 · 待确认', check: '查重',
        notice: '订单尾号 / 配送组 · 平台收货以仓库回执为准。请核对对应平台的报单历史。', cached: ' · 复用本页结果',
      },
      precheck: '预核最新订单', previewError: '未找到可核对的订单或资料不完整。请检查当前订单页、登录状态及最新下单日。',
      previewAsk: '预核本页 {date} 的 {count} 笔在途或待发货订单。缺地址时每单最多读取一次详情。文件含收货地址，仅用于本机分流，请私下保管。输入浏览器来源别名。',
      extract: '提取物流号及商品金额', extracting: '正在读取物流页…', again: '查看物流号及商品金额',
      refresh: '立即重新读取', previous: '查看上次成功结果',
      cancelRead: '中止读取', cancelled: '已手动中止。已完成 {count} 个包裹，未尝试 {remaining} 个物流页。',
      captured: '本次读取时间 {time}。同页成功结果可在 2 分钟内复用。',
      reused: '已复用 {time} 的读取结果，未发起新请求。如需核实变化，请点“立即重新读取”。',
      stopped: '登录、验证、访问限制、读取中断或页面变化，已停止。已完成 {count} 个包裹，未尝试 {remaining} 个物流页。请先在 Amazon 核对，再手动读取。',
      guide: '识别与计价说明', more: '更多工具',
      title: 'Amazon 物流工作台', close: '关闭', language: '语言', system: '跟随系统',
      overview: '候选物流页 {total} 个，成功读取 {visited} 个，识别 {count} 个单号；异常 {errors} 个。',
      warning: '仅从 .pt-delivery-card-trackingId 读取单号。“待复核”表示仅有订单卡关联或关联有冲突；“已报单（本地）”不是平台成功回执。',
      amountHelp: '运单商品总额＝已确认商品单价 × 本包裹数量（USD）；不含税费、运费及订单级调整。缺价或匹配不唯一时显示待识别。',
      groupingHelp: '物品按型号合并，忽略已识别的颜色和容量；展开可复核原始名称及数量。无法识别型号时保留原名。',
      routing: '按地址分流 · JSON', routingAlias: '将选中的 {count} 个包裹交给本机工作台核对 Buying Group 等平台。文件含收货地址和订单明细，请私下保管。输入与导入时相同的浏览器来源别名。',
      routingInvalid: '别名限 1–32 位文字、数字、点、下划线或短横线。', routingEmpty: '请先勾选包裹。',
      marksError: '无法核实本地报单记录，请先检查浏览器存储。', excluded: '已排除 {count} 个本地已标记或关联待复核的单号。',
      filter: '筛选物流号、订单号或物品', copyNumbers: '复制单号', copyTable: '复制 TSV', csv: '导出 CSV', diagnostic: '复制诊断报告',
      tracking: '物流号', orders: '关联订单', items: '关联物品', amount: '运单商品总额（USD）', orderState: '订单关联', submission: '报单状态',
      confirmed: '已确认', review: '待复核', unknown: '待识别', notFound: '未找到',
      pending: '待报单', submitted: '已报单（本地）', markPending: '标为待报单', markSubmitted: '标为已报单（本地）',
      details: '原始物品', errors: '读取异常（{count}）', selectAll: '选择所有可见运单', selectRow: '选择运单 {tracking}',
      partial: '部分物品或数量待复核', failed: '读取或解析失败',
      diagPath: '页面路径', diagCards: '订单卡', diagLinks: '候选物流链接', diagVisited: '已读取物流页', diagFound: '识别物流号', diagMissing: '缺少物流号字段', diagErrors: '读取异常',
      diagPolicy: '数据策略：仅从专用字段读取物流号；页面全文不用于推测订单关联。'
    },
    'zh-TW': {
      checkTracking: '核對最新物流', checkCurrent: '核對本頁物流', trackingLabels: {
        orders: ' 筆訂單 · ', pages: ' 個物流頁', ask: '只核對上述範圍，不讀取訂單詳情，不寫入或提交。繼續嗎？',
        noLinks: '沒有可安全讀取的物流連結，請核對訂單頁。', noLink: '無物流連結',
        verification: '已停止。請在 Amazon 完成人機驗證，再核對本頁物流。未自動重試。',
        stopped: '已停止。請檢查登入、人機驗證、存取限制或訂單頁面變化。未自動重試。',
        multiple: '多個物流欄位，待複核', missing: '未顯示物流號', invalid: '物流號格式待複核', mismatch: '關聯待複核',
        held: '本機同號，已攔截', unknown: '本機記錄不可用，暫停報單', pending: '待核對平台歷史', merged: '同號合併',
        order: '訂單', logistics: '物流', unconfirmed: '進度待核', placed: '已下單', preparing: '準備出貨', unshipped: '待出貨', shipped: '已出貨',
        eta: '預計送達', unscheduled: '日期待定', late: '延誤', transit: '運送中', out: '派送中', delivered: 'Amazon 顯示送達',
        group: ' 組', units: ' 件', unknownUnits: '件數待核', waiting: '待核單號',
        departed: '已離開出貨方設施', step: '第 {step} 步', conflict: '進度衝突，待複核',
        numbered: '已出單號', unchecked: '運送進度待核', receipt: '平台收貨 · 待確認', check: '查重',
        notice: '訂單尾號 / 配送組 · 平台收貨以倉庫回執為準。請核對對應平台的報單歷史。', cached: ' · 重用本頁結果',
      },
      precheck: '預核最新訂單', previewError: '未找到可核對的訂單或資料不完整。請檢查目前訂單頁、登入狀態與最新下單日。',
      previewAsk: '預核本頁 {date} 的 {count} 筆運送中或待出貨訂單。缺地址時每筆最多讀一次詳情。檔案含收貨地址，僅供本機分流，請妥善保管。輸入瀏覽器來源別名。',
      extract: '擷取物流號及商品金額', extracting: '正在讀取物流頁…', again: '查看物流號及商品金額',
      refresh: '立即重新讀取', previous: '查看上次成功結果',
      cancelRead: '中止讀取', cancelled: '已手動中止。已完成 {count} 個包裹，未嘗試 {remaining} 個物流頁。',
      captured: '本次讀取時間 {time}。同頁成功結果可在 2 分鐘內重複使用。',
      reused: '已重複使用 {time} 的讀取結果，未發出新請求。如需核實變化，請按「立即重新讀取」。',
      stopped: '登入、驗證、存取限制、讀取中斷或頁面變更，已停止。已完成 {count} 個包裹，未嘗試 {remaining} 個物流頁。請先在 Amazon 核對，再手動讀取。',
      guide: '辨識與計價說明', more: '更多工具',
      title: 'Amazon 物流工作台', close: '關閉', language: '語言', system: '跟隨系統',
      overview: '候選物流頁 {total} 個，成功讀取 {visited} 個，識別 {count} 個單號；異常 {errors} 個。',
      warning: '僅從 .pt-delivery-card-trackingId 讀取單號。「待複核」表示僅有訂單卡關聯或關聯有衝突；「已報單（本機）」不是平台成功回執。',
      amountHelp: '運單商品總額＝已確認商品單價 × 本包裹數量（USD）；不含稅費、運費及訂單級調整。缺價或配對不唯一時顯示待識別。',
      groupingHelp: '物品按型號合併，忽略已識別的顏色和容量；展開可複核原始名稱及數量。無法識別型號時保留原名。',
      routing: '按地址分流 · JSON', routingAlias: '將選取的 {count} 個包裹交給本機工作台核對 Buying Group 等平台。檔案含收貨地址和訂單明細，請妥善保管。輸入與匯入時相同的瀏覽器來源別名。',
      routingInvalid: '別名限 1–32 位文字、數字、點、底線或短橫線。', routingEmpty: '請先勾選包裹。',
      marksError: '無法核實本機報單記錄，請先檢查瀏覽器儲存空間。', excluded: '已排除 {count} 個本機已標記或關聯待複核的單號。',
      filter: '篩選物流號、訂單號或物品', copyNumbers: '複製單號', copyTable: '複製 TSV', csv: '匯出 CSV', diagnostic: '複製診斷報告',
      tracking: '物流號', orders: '關聯訂單', items: '關聯物品', amount: '運單商品總額（USD）', orderState: '訂單關聯', submission: '報單狀態',
      confirmed: '已確認', review: '待複核', unknown: '待識別', notFound: '未找到',
      pending: '待報單', submitted: '已報單（本機）', markPending: '標為待報單', markSubmitted: '標為已報單（本機）',
      details: '原始物品', errors: '讀取異常（{count}）', selectAll: '選擇所有可見運單', selectRow: '選擇運單 {tracking}',
      partial: '部分物品或數量待複核', failed: '讀取或解析失敗',
      diagPath: '頁面路徑', diagCards: '訂單卡', diagLinks: '候選物流連結', diagVisited: '已讀取物流頁', diagFound: '識別物流號', diagMissing: '缺少物流號欄位', diagErrors: '讀取異常',
      diagPolicy: '資料策略：僅從專用欄位讀取物流號；頁面全文不用於推測訂單關聯。'
    }
  };

  function chooseLanguage(preferences) {
    for (const value of preferences || []) {
      const tag = String(value).toLowerCase();
      if (/^zh(?:-|$)/.test(tag)) return /(?:hant|tw|hk|mo)/.test(tag) ? 'zh-TW' : 'zh-CN';
      if (/^en(?:-|$)/.test(tag)) return 'en';
    }
    return 'en';
  }
  function loadLanguage() {
    try { const saved = localStorage.getItem(LANGUAGE_KEY); return saved === 'system' || Object.hasOwn(MESSAGES, saved) ? saved : 'system'; } catch (_) { return 'system'; }
  }
  let languagePreference = loadLanguage();
  let refreshPanel = null;
  let extractionState = 'extract';
  function locale() { return languagePreference === 'system' ? chooseLanguage(navigator.languages?.length ? navigator.languages : [navigator.language]) : languagePreference; }
  function t(key, values = {}) { return (MESSAGES[locale()][key] || MESSAGES.en[key] || key).replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? '')); }
  function setLanguage(value) {
    languagePreference = value === 'system' || Object.hasOwn(MESSAGES, value) ? value : 'system';
    try { localStorage.setItem(LANGUAGE_KEY, languagePreference); } catch (_) { /* Keep in memory. */ }
    updateButton(); if (refreshPanel) refreshPanel();
  }
  function money(amount) { return new Intl.NumberFormat(locale(), { style: 'currency', currency: 'USD' }).format(amount); }
  function stateLabel(value) { return t(({ '已确认': 'confirmed', '待复核': 'review', '待识别': 'unknown', pending: 'pending', submitted: 'submitted' })[value] || 'unknown'); }

  const pendingStates = new Set([undefined, 'pending', '待报单', '待報單', 'Pending submission']);
  const submissionHold = row => !!(row.sourceSubmitted || row.submitted || !pendingStates.has(row.submissionState));

  // 仅从 TBA 数字单号末尾移除 Amazon 附加的 SEE。
  function normalizeTracking(value) {
    let id = String(value || '').trim().toUpperCase();
    // Only normalize a complete known carrier number. Never fuse columns or two IDs.
    if (id.length <= 54 && /^[A-Z0-9].*[A-Z0-9]$/.test(id)) {
      const compact = id.replace(/[- \u00a0\u2009\u202f\u2010-\u2014]/g, '');
      if (/^(?:1Z[A-Z0-9]{16}|TBA\d{12}(?:SEE)?|\d{22}){2}$/.test(compact)) return '';
      if (id !== compact && /^(?:1Z[A-Z0-9]{16}|TBA\d{12}(?:SEE)?|\d{22})$/.test(compact)) {
        if (/^\d{8,}[ \u00a0\u2009\u202f]+\d{8,}$/.test(id)) return '';
        id = compact;
      }
    }
    return id.replace(/^(TBA\d+)SEE$/, '$1');
  }

  // Only the delivery card is evidence. Never take the first fragment of a split number.
  function trackingFromDeliveryCard(doc) {
    const fields = doc.querySelectorAll('.pt-delivery-card-trackingId');
    if (fields.length !== 1) return '';
    const field = fields[0];
    const value = field.textContent.trim()
      .replace(/^(?:tracking\s*(?:id|number)?|运单号|追踪号)\s*[:：#-]\s*/i, '')
      .replace(/(?:\s+|(?<=\d))See all updates[.!]?\s*$/i, '');
    const id = normalizeTracking(value);
    if (/^\d{3}-\d{7}-\d{7}$/.test(id) || /^B[A-Z0-9]{9}$/.test(id) || /^(?:TRACKING|T-\d+$)/.test(id) ||
        (/^TBA/.test(id) && !/^TBA\d+$/.test(id))) return '';
    return /^[A-Z0-9][A-Z0-9-]{6,48}[A-Z0-9]$/.test(id) && /\d/.test(id) ? id : '';
  }

  function absoluteUrl(value) {
    try { return new URL(value, location.href); } catch (_) { return null; }
  }

  function sameOrigin(url) {
    const parsed = absoluteUrl(url);
    return parsed && parsed.origin === location.origin ? parsed.href : '';
  }

  function isTrackingLink(link) {
    const href = link.href || '';
    const label = `${link.innerText || ''} ${link.getAttribute('aria-label') || ''}`;
    const path = absoluteUrl(href)?.pathname || '';
    if (/\/(?:dp|gp\/product)\//i.test(path)) return false;
    return /progress-tracker|track_package|\/track(?:ing)?(?:[/?_-]|$)/i.test(path) ||
      /^(?:track (?:your )?(?:package|shipment|order)|追踪包裹|追蹤包裹)$/i.test(text(label)) ||
      /^track (?:your )?(?:package|shipment|order)$/i.test(text(link.innerText));
  }

  const legacyCard = '[data-order-id], .yohtmlc-order-card, .a-box-group';
  function findOrderCards() {
    const cards = [...document.querySelectorAll(legacyCard)];
    // Some lists expose only .order-card. Never broaden an existing card's scope.
    for (const card of document.querySelectorAll('.order-card')) {
      if (!card.closest(legacyCard) && !card.querySelector(legacyCard) &&
          card.querySelector('.order-header') && card.querySelector('.delivery-box')) cards.push(card);
    }
    return cards.filter(card => !cards.some(parent => parent !== card && parent.contains(card)));
  }

  function packageLinks() {
    const seen = new Map();
    for (const card of findOrderCards()) {
      const header = !card.matches(legacyCard) && card.querySelector('.order-header');
      const headerIds = header ? orderIds(header.innerText) : null;
      if (header) {
        const details = header.querySelectorAll('a[href*="order-details"]');
        if (card.querySelectorAll('.order-header').length !== 1 || headerIds.length !== 1 || details.length !== 1 ||
            !sameOrderDetails(absoluteUrl(details[0].href), headerIds[0])) continue;
      }
      for (const link of card.querySelectorAll(header ? '.delivery-box a[href]' : 'a[href]')) {
        if (!isTrackingLink(link)) continue;
        const owner = link.closest('[data-order-id], .yohtmlc-order-card') || card;
        const ids = headerIds || orderIds(owner.getAttribute('data-order-id') || owner.innerText);
        const fallbackOrder = ids.length === 1 ? ids[0] : '';
        const url = sameOrigin(link.href);
        if (!url) continue;
        const parsed = absoluteUrl(url);
        const target = packageTarget(parsed, fallbackOrder);
        if (target === null || (header && !target)) continue;
        const key = target ? target + '/' + trackerGroup(parsed) : url;
        const box = link.closest('.delivery-box');
        const states = box?.querySelectorAll('.yohtmlc-shipment-status-primaryText');
        const progress = fallbackOrder && recentTracker(url, fallbackOrder) && states?.length === 1 ?
          groupProgress(text(states[0].innerText)) : null;
        const previous = seen.get(key);
        if (!previous) seen.set(key, { url, fallbackOrder, progress });
        else {
          if (previous.fallbackOrder !== fallbackOrder) previous.fallbackOrder = '';
          if (!previous.fallbackOrder || JSON.stringify(previous.progress) !== JSON.stringify(progress)) previous.progress = null;
        }
      }
    }
    // All loaded links are processed serially by runExtraction. Do not truncate the list.
    return [...seen.values()];
  }

  function packageOrderLinks(doc) {
    const links = new Map();
    for (const link of doc.querySelectorAll('a[href*="order-details"]')) {
      const url = sameOrigin(link.href);
      const id = orderIds(`${link.href} ${link.innerText}`)[0];
      if (url && id) links.set(id, url);
    }
    return links;
  }

  function packageOrders(doc, fallbackOrder) {
    const explicit = [...packageOrderLinks(doc).keys()];
    // 页面全文可能包含推荐或历史订单；详情链接是唯一高置信度来源。
    // 无显式链接时仅使用发起订单卡的回退值，并强制标为待复核。
    return explicit.length ? { ids: explicit, confidence: '已确认' } : {
      ids: fallbackOrder ? [fallbackOrder] : [],
      confidence: '待复核'
    };
  }

  function asinFromElement(element) {
    if (!element) return '';
    const link = element.matches?.('a[href]') ? element : element.querySelector?.('a[href*="/dp/"],a[href*="/gp/product/"]');
    const direct = element.getAttribute?.('data-asin');
    if (/^[A-Z0-9]{10}$/i.test(direct || '')) return direct.toUpperCase();
    const source = `${link?.href || ''}`;
    return (source.match(/(?:\/dp\/|\/gp\/product\/|data-asin[=:/]?)([A-Z0-9]{10})/i) || [])[1]?.toUpperCase() || '';
  }

  function imageKey(image) {
    const source = image?.currentSrc || image?.src || '';
    return (source.match(/\/images\/I\/([^._/]+)/i) || [])[1]?.toLowerCase() || '';
  }

  function validItemName(value) {
    const name = text(value);
    return name && !/^\d+$/.test(name) && !/^[A-Z0-9]{10}$/i.test(name) &&
      !/^(?:qty|quantity|数量|數量)\s*[:：]?\s*\d+$/i.test(name) &&
      !/^(?:Climate Pledge Friendly|product image|商品图片)$/i.test(name) ? name : '';
  }
  function itemName(image, container) {
    const link = image.closest('a[href*="/dp/"],a[href*="/gp/product/"]');
    // Image-link text can be only a quantity badge or an ASIN. Prefer descriptive attributes.
    return [image.getAttribute('alt'), image.getAttribute('title'),
      link?.getAttribute('title'), link?.getAttribute('aria-label'), link?.textContent]
      .map(validItemName).find(Boolean) || '';
  }
  function itemQuantity(container) {
    const match = text(container?.textContent).match(/(?:qty|quantity|数量|數量)\s*[:：]?\s*(\d+)/i);
    const value = match ? Number(match[1]) : null;
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  const PRODUCT_LINK = 'a[href*="/dp/"],a[href*="/gp/product/"]';
  function thumbnailQuantity(link, tile) {
    const explicit = itemQuantity(tile);
    if (explicit !== null) return explicit;
    // Observed package markup: OL > LI > product link, with an optional numeric badge.
    // Never search the OL or arbitrary page spans (price decimals also look like badges).
    const isPackageTile = tile?.tagName === 'LI' && tile.parentElement?.tagName === 'OL' &&
      tile.querySelectorAll(PRODUCT_LINK).length === 1;
    const label = text((isPackageTile ? tile : link)?.textContent);
    if (/^[1-9]\d{0,2}$/.test(label)) return Number(label);
    if (isPackageTile && !label) return 1;
    return null;
  }
  function readItems(scope, orderId) {
    const found = [], seen = new Map();
    for (const image of scope.querySelectorAll('img')) {
      // Product images must be inside their own Amazon product link. This excludes badges,
      // recommendation art and other decorative images from the package card.
      const productLink = image.closest('a[href*="/dp/"],a[href*="/gp/product/"]');
      if (!productLink) continue;
      const container = productLink.closest('[data-asin], li, .a-box, .a-section') || productLink.parentElement;
      const key = imageKey(image), asin = asinFromElement(productLink);
      if (!asin && !productLink) continue;
      const identity = asin ? `asin:${asin}` : `image:${key}`;
      // Repeated thumbnails in one item container do not represent extra units.
      const containers = seen.get(identity) || new Set();
      if (containers.has(container)) continue;
      containers.add(container); seen.set(identity, containers);
      found.push({ asin, key, identity, name: itemName(image, container), quantity: thumbnailQuantity(productLink, container),
        price: orderId ? amountFromItem(container) : null, orderId });
    }
    return found;
  }
  function packageItems(doc) {
    const trackingField = doc.querySelector('.pt-delivery-card-trackingId');
    if (!trackingField) return [];
    // Amazon varies the enclosing card class. Find the smallest ancestor that contains an
    // actual product link, but reject ancestors containing multiple tracking cards. Never
    // use doc.body, otherwise recommendations and neighbouring packages leak into this row.
    for (let node = trackingField.parentElement; node && node !== doc.body; node = node.parentElement) {
      const cardCount = node.querySelectorAll('.pt-delivery-card-trackingId').length;
      const hasProduct = node.querySelector('a[href*="/dp/"],a[href*="/gp/product/"]');
      if (cardCount === 1 && hasProduct) return readItems(node);
    }
    return [];
  }

  function itemDiagnostics(doc) {
    const fields = doc.querySelectorAll('.pt-delivery-card-trackingId');
    const ancestors = [];
    for (let node = fields[0]?.parentElement; node && node !== doc.body && ancestors.length < 12; node = node.parentElement) {
      ancestors.push({ tag: node.tagName, trackingFields: node.querySelectorAll('.pt-delivery-card-trackingId').length,
        images: node.querySelectorAll('img').length,
        productLinks: node.querySelectorAll('a[href*="/dp/"],a[href*="/gp/product/"]').length });
    }
    const items = packageItems(doc);
    return { trackingFields: fields.length, ancestors, items: items.map((item, index) => ({
      index: index + 1, hasName: !!item.name, quantity: item.quantity, hasAsin: !!item.asin
    })), imageLinks: [...doc.querySelectorAll('a[href*="/dp/"],a[href*="/gp/product/"]')]
      .filter(link => link.querySelector('img')).slice(0, 40).map(link => {
        const image = link.querySelector('img');
        const classify = value => !text(value) ? 'empty' : /^\d+$/.test(text(value)) ? 'number' :
          /^[A-Z0-9]{10}$/i.test(text(value)) ? 'asin' : validItemName(value) ? 'description' : 'rejected';
        return { alt: classify(image.getAttribute('alt')), title: classify(link.getAttribute('title')),
          linkText: classify(link.textContent), ancestors: (() => {
            const result = [];
            for (let node = link.parentElement; node && node !== doc.body && result.length < 4; node = node.parentElement) {
              result.push({ tag: node.tagName, images: node.querySelectorAll('img').length,
                explicitQuantity: itemQuantity(node), numericSpans: [...node.querySelectorAll('span')]
                  .map(span => text(span.textContent)).filter(value => /^\d{1,3}$/.test(value)).slice(0, 8) });
            }
            return result;
          })() };
      }) };
  }
  function amountFromItem(container) {
    // Explicit USD item UNIT price only. Never use tax, shipping or order totals.
    const value = text(container?.textContent);
    const match = value.match(/(?:^|[^a-z])(?:item\s*price|price)\s*:?\s*(?:US\$|USD\s*\$?|\$)\s*([\d,]+\.\d{2})(?!\d)/i);
    if (!match || /(?:CAD|AUD|NZD|HKD|CNY|EUR|GBP)\s*\$/i.test(value)) return null;
    const cents = Number(match[1].replace(/[, .]/g, ''));
    return Number.isSafeInteger(cents) ? cents / 100 : null;
  }
  function orderItems(doc, orderId) {
    const result = [], seen = new Set();
    for (const link of doc.querySelectorAll(PRODUCT_LINK)) {
      const image = link.querySelector('img'), asin = asinFromElement(link);
      if (!image || !asin) continue;
      // Find the smallest single-product purchase row. Stop before shipment/order totals,
      // another thumbnail or recommendation blocks; title links alone are not extra items.
      for (let row = link.parentElement; row && row !== doc.body; row = row.parentElement) {
        const value = text(row.textContent);
        const imageLinks = [...row.querySelectorAll(PRODUCT_LINK)].filter(a => a.querySelector('img'));
        if (imageLinks.length !== 1 || /(?:subtotal|grand total|order summary|shipping\s*&\s*handling)/i.test(value)) break;
        if (!/(?:sold by|return window|退货|銷售方|销售方)/i.test(value)) continue;
        const titles = [...row.querySelectorAll(PRODUCT_LINK)].filter(a => asinFromElement(a) === asin)
          .map(a => validItemName(a.textContent)).filter(Boolean);
        const name = titles[0] || itemName(image, row);
        // Count the screen reader and visual copies only once within a single price widget.
        const widgets = row.querySelectorAll('.a-price');
        let priceText = value;
        if (widgets.length === 1) {
          const widget = widgets[0];
          const spoken = text(widget.querySelector('.a-offscreen')?.textContent);
          const visual = text(widget.querySelector('[aria-hidden="true"]')?.textContent);
          if (spoken && spoken === visual) priceText = value.replace(text(widget.textContent), () => spoken);
        }
        const prices = [...priceText.matchAll(/(?:US\$|USD\s*\$?|\$)\s*([\d,]+\.\d{2})(?!\d)/g)];
        if (!name || prices.length !== 1) continue;
        if (seen.has(row)) break;
        seen.add(row);
        const badge = row.querySelector('.od-item-view-qty');
        let quantity = badge ? Number(text(badge.textContent)) : itemQuantity(row) ?? thumbnailQuantity(link, link.parentElement);
        // Quantity may be beside the anchor, in the image-only column. Do not inspect
        // number spans from the text/price column or infer quantity from the order total.
        for (let column = link.parentElement; quantity === null && column && column !== row; column = column.parentElement) {
          const label = text(column.textContent);
          if (/^[1-9]\d{0,2}$/.test(label)) quantity = Number(label);
        }
        if (quantity === null) quantity = 1; // Amazon purchase rows omit the badge for one unit.
        const foreign = /(?:CAD|AUD|NZD|HKD|CNY|EUR|GBP)/i.test(value);
        const price = foreign ? null : Number(prices[0][1].replace(/,/g, ''));
        result.push({ asin, key: imageKey(image), identity: `asin:${asin}`, name, quantity, price, orderId });
        break;
      }
    }
    return result;
  }

  function modelName(value) {
    const original = text(value).normalize('NFKC');
    if (!original) return '';
    const pods = original.match(/^Apple (AirPods (?:Pro )?\d+) Wireless Earbuds\b/i);
    if (pods && !/\b(?:cover|replacement|compatible with|protector|ear tips)\b/i.test(original)) return pods[1];
    const device = original.match(/^(?:Amazon )?(Echo Dot(?: Max)?|Echo Show \d+|Fire TV Stick (?:HD|4K(?: Select| Max)?)|Roku Streaming Stick (?:HD|4K))(?=,|$| \(newest model\)| \(\d+(?:st|nd|rd|th) gen\)| with Voice Remote)/i);
    if (device) return [device[1], original.match(/\((\d+(?:st|nd|rd|th) gen)\)/i)?.[1]].filter(Boolean).join(' ');
    // Recognize device titles conservatively; accessories mentioning a device keep their names.
    if (!/^(?:(?:Apple\s+)?(?:\d{4}\s+)?(?:iPad|iPhone|MacBook|Mac\s+mini)|Samsung\s+Galaxy|Google\s+Pixel|Microsoft\s+Surface|Nintendo\s+Switch|Sony\s+PlayStation)\b/i.test(original)) {
      const concise = text(original.split(/[:：|]/)[0]);
      return concise.length > 48 ? `${concise.slice(0, 47)}…` : concise;
    }
    // Stable short forms for common Apple device titles. Marketing text, colour, storage and chip
    // details are intentionally excluded so that identical models group into a concise report row.
    if (/\biPad Air\b/i.test(original)) {
      const chip = original.match(/\bM\d+\b/i)?.[0]?.toUpperCase();
      return chip ? `iPad Air ${chip}` : 'iPad Air';
    }
    if (/\biPad\b/i.test(original) && /\bA\d+\s+chip\b/i.test(original)) {
      return `iPad ${original.match(/\bA\d+(?=\s+chip\b)/i)[0].toUpperCase()}`;
    }
    if (/\bMacBook Air\b/i.test(original)) {
      const size = original.match(/\b(13|15)(?:\.\d+)?-inch\b/i)?.[1];
      return size ? `MacBook Air ${size}` : 'MacBook Air';
    }
    if (/\bMac\s+mini\b/i.test(original)) {
      const chip = original.match(/\bM\d+\b/i)?.[0]?.toUpperCase();
      return chip ? `Mac mini ${chip}` : 'Mac mini';
    }
    let name = original.split(/[:：;]/)[0].replace(/^Apple\s+/i, '');
    name = name.replace(/\b\d+(?:\.\d+)?\s*(?:TB|GB)\b/gi, '')
      .replace(/\b(?:space\s+gr[ae]y|space\s+black|rose\s+gold|starlight|silver|pink|blue|purple|yellow|gold|gray|grey|black|white)\b/gi, '')
      .replace(/(?:银色|銀色|粉色|蓝色|藍色|紫色|深空灰色?|太空灰色?|星光色)/g, '')
      .replace(/\b(\d+)(?:st|nd|rd|th)\s+(?:generation|gen)\b/gi, '$1')
      .replace(/[()[\]]/g, ' ').replace(/[、,，|]/g, ' ')
      .replace(/\s*[-–]\s*$/g, '');
    // Preserve family, generation/chip, screen size, connectivity and unknown qualifiers.
    return text(name).replace(/^ipad\s*(mini|pro|air)?\s*/i, (_, family) => 'iPad' + (family ? ' ' + ({ mini: 'mini', pro: 'Pro', air: 'Air' })[family.toLowerCase()] : '') + ' ').trim();
  }
  function groupItems(items) {
    const groups = new Map();
    for (const item of items || []) {
      const name = modelName(item.name);
      const key = name ? name.toLowerCase() : item.identity;
      const group = groups.get(key) || { name, quantity: 0, uncertain: false };
      if (!Number.isSafeInteger(item.quantity) || item.quantity < 1) group.uncertain = true;
      else group.quantity += item.quantity;
      groups.set(key, group);
    }
    return [...groups.values()];
  }
  function itemsSummary(items, limit = Infinity) {
    const groups = groupItems(items);
    const visible = groups.slice(0, limit).map(g => `${g.name || t('unknown')} ×${g.uncertain ? '?' : g.quantity}`);
    if (groups.length > limit) visible.push(`+${groups.length - limit}`);
    return visible.join('; ') || t('unknown');
  }
  function reconcileItems(packageProductList, products) {
    let cents = 0, complete = packageProductList.length > 0;
    const used = new Map();
    const items = packageProductList.map(pkg => {
      const candidates = products.filter(p => (pkg.asin && p.asin === pkg.asin) || (!pkg.asin && pkg.key && p.key === pkg.key));
      // The same ASIN can occur in several constituent orders. Equal unit prices may be
      // pooled; differing prices must remain unresolved, never averaged or picked first.
      const priceSet = new Set(candidates.map(p => p.price));
      const product = candidates.length && priceSet.size === 1 ? candidates[0] : null;
      const titles = unique(candidates.map(p => p.name));
      const item = { ...pkg, name: pkg.name || (titles.length === 1 ? titles[0] : ''), price: null };
      const validQty = Number.isSafeInteger(pkg.quantity) && pkg.quantity > 0;
      const identity = pkg.asin ? `asin:${pkg.asin}` : `image:${pkg.key}`;
      const consumed = (used.get(identity) || 0) + (validQty ? pkg.quantity : 0);
      used.set(identity, consumed);
      const available = candidates.reduce((sum, p) => sum + (Number.isSafeInteger(p.quantity) && p.quantity > 0 ? p.quantity : NaN), 0);
      if (!product || !validQty || !Number.isSafeInteger(available) || consumed > available || !Number.isFinite(product.price) || product.price < 0) complete = false;
      else { item.price = product.price; cents += Math.round(product.price * 100) * pkg.quantity; }
      return item;
    });
    return { items, amount: complete ? cents / 100 : null, state: complete ? '已确认' : '待识别' };
  }
  // Per userscript and document, never shared via localStorage or GM storage.
  const amazonReads = new WeakMap();
  const amazonReuseMs = 120000;
  let amazonPageRevision = 0;
  // One queue for both kinds of request in this userscript and document.
  // A local pacing choice, not a guarantee about the site's limits.
  const amazonInterval = 2000;
  let nextAmazonRequest = 0, amazonStopped = false, inFlight;
  function stopAmazon(manual = true) {
    amazonStopped = manual;
    inFlight?.abort();
  }
  class AmazonReadStop extends Error {}
  class AmazonVerification extends AmazonReadStop {}
  class AmazonPageError extends Error {}

  function amazonAccount(doc = document) {
    return text(doc.querySelector('#nav-link-accountList-nav-line-1,#nav-link-accountList .nav-line-1')?.textContent);
  }

  const amazonBlockedPath = /(?:signin|sign-in|login|captcha|checkpoint|challenge|\/ap\/(?:cvf|mfa)|\/ax\/claim\/verify)/i;
  function needsVerification(doc) {
    if (doc.querySelector('#captchacharacters,#auth-captcha-image,form[action*="validateCaptcha"],input[name="cvf_captcha_input"]'))
      return true;
    if ([...doc.querySelectorAll('title,h1,h2,h3,h4')].some(node =>
      /^(?:check the box to continue|verify you are human|robot check|captcha)[.!]?$/i.test(text(node.textContent)))) return true;
    return [...doc.querySelectorAll('label')].some(node => /^I am human[.!]?$/i.test(text(node.textContent))) &&
      [...doc.querySelectorAll('button,input[type="submit"]')].some(node =>
        /^Continue shopping$/i.test(text(node.textContent || node.value)));
  }

  function amazonRestricted(doc) {
    if (doc === document && amazonBlockedPath.test(location.pathname)) return true;
    if (needsVerification(doc)) return true;
    const account = amazonAccount(doc);
    if (/^(?:hello,?\s*)?(?:sign[ -]?in|log[ -]?in|登录|登入)$/i.test(account)) return true;
    if (doc !== document && account && amazonAccount() && account !== amazonAccount()) return true;
    if (doc.querySelector(
      '#ap_password,#ap_email,#authportal-main-section,#auth-mfa-form,' +
      'form[name="signIn"],form[action*="signin"],' +
      'form[action*="checkpoint"],form[action*="captcha"]',
    )) return true;
    const challenge = /^(?:amazon(?:\.com)?\s*[:–-]?\s*)?(?:sign[ -]?in|robot check|captcha|security check|verify (?:your identity|you are human)|authentication required|too many requests|service unavailable|access denied|rate limit exceeded|登录|登入|请完成验证|請完成驗證)(?=\s|$|[.:!：])/i;
    for (const heading of doc.querySelectorAll('title,h1,h2,h3,h4')) {
      const label = text(heading.textContent);
      if (challenge.test(label)) return true;
    }
    const human = /(?:sorry,?\s*)?we (?:just )?need to make sure you['’]re not a robot|enter the characters you see (?:below|in this image)|automated access to amazon data|click the button below to continue shopping|too many requests|rate limit exceeded|please verify (?:that )?you are (?:a )?human|请输入图中显示的字符|請輸入圖中顯示的字元/i;
    for (const p of doc.querySelectorAll('p,body > div,body > span,body')) {
      if (p.tagName === 'P' && human.test(text(p.textContent))) return true;
      if ([...p.childNodes].some(n => n.nodeType === 3 && human.test(n.data))) return true;
    }
    return false;
  }

  const onTracker = () => /^\/(?:gp\/)?progress-tracker\/package\/?$/i.test(location.pathname);
  function amazonLinks() {
    const tracker = /\/progress-tracker(?:\/|$)/i.test(location.pathname);
    // Never re-request the open tracker or follow unrelated cards when it has no number.
    if (tracker) return [{ url: location.href, fallbackOrder: '', current: true }];
    return packageLinks();
  }

  // The URL and account label only participate in a transient digest. Keep no
  // request parameters, account names, shipping addresses or HTML in the cache key.
  async function amazonDigest(value) {
    if (!globalThis.crypto?.subtle || typeof TextEncoder === 'undefined') return '';
    try {
      const bytes = new TextEncoder().encode(JSON.stringify(value));
      return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).join('.');
    } catch (_) {
      return ''; // No reliable key, so no reuse.
    }
  }

  function amazonScope(links, source = '', extra = null) {
    const orders = links[0]?.current ? packageOrderLinks(document) : null;
    return amazonDigest([
      source, amazonPageRevision, location.href, amazonAccount(), links, extra,
      orders ? [packageCountMatches(document, orders.size), trackingFromDeliveryCard(document), trackerProgress(document),
        [...orders], packageItems(document), shippingAddress(document)] : null,
    ]);
  }

  function amazonRecent(key) {
    const last = amazonReads.get(document);
    const age = last && Date.now() - last.at;
    if (key && last?.key === key && age >= 0 && age < amazonReuseMs) return last;
    amazonReads.delete(document);
    return null;
  }

  function amazonGuard() {
    const page = document, path = location.href, account = amazonAccount(), revision = amazonPageRevision;
    return () => {
      if (amazonStopped || page !== document || path !== location.href || revision !== amazonPageRevision ||
          account !== amazonAccount() || amazonRestricted(document))
        throw new AmazonReadStop();
    };
  }

  async function fetchDocument(url, guard = () => {}, started, expectedOrder, trackerOrder) {
    guard();
    try {
      const wait = Math.min(amazonInterval, nextAmazonRequest - Date.now());
      if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
      guard();
      inFlight = globalThis.AbortController ? new AbortController() : null;
      nextAmazonRequest = Date.now() + amazonInterval;
      started?.();
      const source = absoluteUrl(url);
      const tracker = trackerOrder || trackerOrderId(source);
      const response = await fetch(url, { credentials: 'include', redirect: tracker ? 'error' : 'follow', signal: inFlight?.signal });
      guard();
      const target = absoluteUrl(response.url || url);
      if (target?.origin === location.origin && /^\/checkpoint\/continue\/?$/i.test(target.pathname))
        throw new AmazonVerification();
      if (!target || target.origin !== location.origin ||
          (tracker && (!recentTracker(target.href, tracker) || !trackerGroup(source) ||
            trackerGroup(source) !== trackerGroup(target))) ||
          amazonBlockedPath.test(target.pathname) ||
          [401, 403, 408, 429, 503].includes(response.status) || response.status >= 500)
        throw new AmazonReadStop();
      const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
      guard();
      if (amazonRestricted(doc)) {
        if (needsVerification(doc)) throw new AmazonVerification();
        throw new AmazonReadStop();
      }
      if (!response.ok) throw new AmazonPageError('HTTP ' + Number(response.status));
      if (expectedOrder) {
        // Ignore unrelated order numbers in recommendations. Only compare the
        // detail route and the order's dedicated heading with the requested ID.
        const finalIds = orderIds(target.href);
        const headings = [...doc.querySelectorAll('#orderDetails .order-id, #orderId, [data-testid="order-id"], .order-date-invoice-item .order-id')];
        if (!target.pathname.includes('order-details') || finalIds.some(id => id !== expectedOrder) ||
            headings.some(el => orderIds(el.textContent).some(id => id !== expectedOrder)))
          throw new AmazonPageError('订单详情不一致，请复核');
      }
      return doc;
    } catch (error) {
      if (error instanceof AmazonPageError || error instanceof AmazonReadStop) throw error;
      throw new AmazonReadStop(); // Network interruptions and error strings must not leak the URL.
    } finally {
      inFlight = null;
    }
  }
  // Only compare complete US ship-to fields. Never search the order body for a ZIP or recipient.
  function addressKey(value) {
    const s = text(value)
      .toUpperCase()
      .replace(/[.,]/g, '')
      .replace(/\s+(?:UNITED STATES(?: OF AMERICA)?|USA|US)$/, '')
      .replace(/(\d{5})-\d{4}$/, '$1')
      .replace(/\bDELAWARE (?=\d{5}$)/, 'DE ')
      .replace(/\bOREGON (?=\d{5}$)/, 'OR ')
      .replace(/\bNEW HAMPSHIRE (?=\d{5}$)/, 'NH ')
      .replace(/\bROAD\b/g, 'RD')
      .replace(/\bCIRCLE\b/g, 'CIR')
      .replace(/\bSTREET\b/g, 'ST')
      .replace(/\bAVENUE\b/g, 'AVE')
      .replace(/\b(?:APT|SUITE|STE|UNIT)\b\s*#?\s*|#\s*/g, 'UNIT ')
      .replace(/\bUNIT ([A-Z])[- ](\d+)\b/g, 'UNIT $1$2');
    return /^\d+[A-Z]? [A-Z0-9 '-]+ [A-Z][A-Z '-]* [A-Z]{2} \d{5}$/.test(s) &&
      s.length <= 180 &&
      // A reference like M12345 is one token, not a second postal code.
      !/ \d{5,}(?:-\d{4})? .*\d{5}$/.test(s)
      ? s
      : '';
  }
  function shippingAddress(root, invalid = '') {
    if (!root) return '';
    const blocks = [
      ...root.querySelectorAll(
        '#shippingAddress, #shipping-address, .shipping-address, .ship-to-address, .yohtmlc-recipient, .pt-delivery-card-address, [data-testid="shipping-address"], [data-component="shippingAddress"]',
      ),
    ];
    for (const heading of root.querySelectorAll('h4,h5,h3,.a-text-bold')) {
      if (
        !/^(?:Ship to|Shipping address|Delivery address|收货地址|配送地址)[:：]?$/i.test(
          text(heading.textContent),
        )
      )
        continue;
      const section = heading.parentElement;
      if (section?.querySelectorAll('.displayAddressUL').length === 1) blocks.push(section);
    }
    const addresses = [];
    for (const block of unique(blocks).filter(
      (b) => !blocks.some((other) => other !== b && other.contains(b)),
    )) {
      const lists = [...block.querySelectorAll('.displayAddressUL')];
      // Order history renders a recipient button even when the address
      // hasn't been opened. A name alone is not a conflicting destination.
      if (!lists.length && block.matches('.order-header .yohtmlc-recipient') &&
          block.querySelector('.a-popover-trigger') && !/\b\d{5}\b/.test(block.innerText || '')) continue;
      for (const row of lists.length ? lists : [block]) {
        const fields = [
          ...row.querySelectorAll(
            '.displayAddressAddressLine1,.displayAddressAddressLine2,.displayAddressCityStateOrRegionPostalCode,.displayAddressCountryName',
          ),
        ];
        const raw = fields.length
          ? fields.map((f) => text(f.textContent)).join(' ')
          : row.innerText
              ?.split(/\n/)
              .map(text)
              .filter(Boolean)
              .filter((line, i, lines) => i >= lines.findIndex((x) => /^\d+\s/.test(x)))
              .join(' ');
        const key = addressKey(raw);
        if (!key) return invalid;
        addresses.push(key);
      }
    }
    if (!addresses.length) return '';
    return unique(addresses).length === 1 ? addresses[0] : invalid;
  }
  // On Amazon the standalone scripts share only local fingerprints and choices.
  // These suggestions never grant eligibility for reporting or reconciliation.
  const receiverPrefix = 'amazontrack-receiver-v1:';
  const receiverSites = ['Buying Group', 'MOD', 'BFMR'];
  const receiverCopy = {
    'zh-CN': {
      title: '收货商', choose: '设置收货商', check: '待复核', missing: '缺地址', conflict: '地址或关联冲突', incomplete: '地址不完整',
      shared: '多平台共址', unit: '核对单元', unavailable: '规则不可用', forget: '取消关联',
      confirm: '为这个仓库记住以下选择？同一浏览器的同址包裹会一起更新。只保存地址摘要和选项，不报单。',
      stale: '收货商设置已变化，请重新核对。', failed: '未能保存，请检查浏览器存储。',
      reference: '核对会员标识', warehouse: '同步仓库', local: '本机设置',
      hint: '下拉框只改此包裹或配送组。地址标签影响同仓包裹。报单前请核对会员和平台历史。',
      parcel: '仅此包裹', group: '仅此组', reset: '取消指定', assigned: '已指定', fromGroup: '配送组指定',
      all: '全部平台', none: '未分配', copy: '复制该平台单号', handoff: '复制给工作台', copied: '已复制', skipped: '跳过待核或同号', noCopy: '没有可复制的单号',
      copyError: '无法复制，请检查剪贴板权限。', book: '仓库地址簿', paste: '粘贴街道、单元、城市、州、邮编，可粘贴整段 Deal。不要填写姓名或电话。',
      rules: '此浏览器仅记仓库编号和平台。可重新粘贴地址替换，留空只改平台。', select: '识别地址', save: '保存所选',
      edit: '修改', remove: '删除', cancel: '取消', saved: '已保存', invalid: '请核对完整美国仓库地址、单元与邮编。',
      reviewBook: '只添加勾选的仓库，用于分流提示。', duplicate: '已在地址簿中', replace: '替换仓库', pick: '请勾选一个或多个仓库。',
    },
    'zh-TW': {
      title: '收貨商', choose: '設定收貨商', check: '待複核', missing: '缺地址', conflict: '地址或關聯衝突', incomplete: '地址不完整',
      shared: '多平台共址', unit: '核對單元', unavailable: '規則不可用', forget: '取消關聯',
      confirm: '為這個倉庫記住以下選擇？同一瀏覽器的同址包裹會一起更新。只儲存地址摘要和選項，不報單。',
      stale: '收貨商設定已變更，請重新核對。', failed: '未能儲存，請檢查瀏覽器儲存空間。',
      reference: '核對會員標識', warehouse: '同步倉庫', local: '本機設定',
      hint: '下拉選單只改此包裹或配送組。地址標籤影響同倉包裹。報單前請核對會員和平台歷史。',
      parcel: '僅此包裹', group: '僅此組', reset: '取消指定', assigned: '已指定', fromGroup: '配送組指定',
      all: '全部平台', none: '未分配', copy: '複製該平台單號', handoff: '複製給工作台', copied: '已複製', skipped: '略過待核或同號', noCopy: '沒有可複製的單號',
      copyError: '無法複製，請檢查剪貼簿權限。', book: '倉庫地址簿', paste: '貼上街道、單元、城市、州、郵遞區號，可貼上整段 Deal。請勿填寫姓名或電話。',
      rules: '此瀏覽器僅記倉庫編號和平台。可重新貼上地址替換，留空只改平台。', select: '辨識地址', save: '儲存所選',
      edit: '修改', remove: '刪除', cancel: '取消', saved: '已儲存', invalid: '請核對完整美國倉庫地址、單元與郵遞區號。',
      reviewBook: '只新增勾選的倉庫，用於分流提示。', duplicate: '已在地址簿中', replace: '替換倉庫', pick: '請勾選一個或多個倉庫。',
    },
    en: {
      title: 'Recipient', choose: 'Set recipient', check: 'Review', missing: 'Missing address', conflict: 'Address or order conflict', incomplete: 'Incomplete address',
      shared: 'Shared address', unit: 'Check unit', unavailable: 'Rules unavailable', forget: 'Forget this choice',
      confirm: 'Remember this choice for all parcels at this warehouse in this browser? Only fingerprints and the choice are saved. Nothing will be submitted.',
      stale: 'The saved choice changed. Check again.', failed: 'Could not save. Check browser storage.',
      reference: 'Check member ID', warehouse: 'Synced warehouse', local: 'Local choice',
      hint: 'The menu assigns one parcel or group. Address labels apply to the whole warehouse. Check your member ID and reporting history.',
      parcel: 'This parcel', group: 'This group', reset: 'Clear assignment', assigned: 'Assigned', fromGroup: 'Group assignment',
      all: 'All platforms', none: 'Unassigned', copy: 'Copy platform tracking IDs', handoff: 'Copy for workbench', copied: 'Copied', skipped: 'Held or duplicate', noCopy: 'No eligible tracking IDs',
      copyError: 'Could not copy. Check clipboard access.', book: 'Warehouse addresses', paste: 'Paste a US street, unit, city, state and ZIP or a Deal block. Omit names and phone numbers.',
      rules: 'This browser saves warehouse fingerprints and platforms only. Paste an address to replace it or leave blank to change only the platform.',
      select: 'Find addresses', save: 'Save selected', edit: 'Edit', remove: 'Delete', cancel: 'Cancel', saved: 'Saved',
      invalid: 'Check the complete US warehouse address, unit and ZIP.', reviewBook: 'Save checked warehouses for suggestions only.',
      duplicate: 'Already saved', replace: 'Replace warehouse', pick: 'Choose one or more warehouses.',
    },
  };

  // A reference is optional only after the street or a complete unit. Keep
  // street numbers, street direction, suite codes, locality, state and ZIP.
  const receiverStates = new Set(('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO ' +
    'MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR').split(' '));
  const receiverSuffix = { BOULEVARD: 'BLVD', LANE: 'LN', DRIVE: 'DR', PARKWAY: 'PKWY', COURT: 'CT', HIGHWAY: 'HWY',
    PLACE: 'PL', TERRACE: 'TER', PLAZA: 'PLZ', TRAIL: 'TRL', TURNPIKE: 'TPKE' };
  function receiverAddress(value) {
    if (typeof value !== 'string' || value.length > 220) return null;
    const normalized = addressKey(value.replace(/[,，]\s*/g, ' ').replace(/[\u2010-\u2014]/g, '-'))
      .replace(/\b[A-Z]+\b/g, word => receiverSuffix[word] || word);
    const match = /^(\d{1,7}[A-Z]? [A-Z0-9][A-Z0-9 '-]*? (?:RD|CIR|ST|AVE|WAY|BLVD|DR|LN|PL|PKWY|CT|HWY|TER|PLZ|TRL|TPKE|LOOP|PIKE)(?: (?:N|NE|E|SE|S|SW|W|NW))?)(?: UNIT ([A-Z0-9-]{1,16}))?(?: ([A-Z]{1,3}-?\d{3,8}))? ([A-Z][A-Z '-]* [A-Z]{2} \d{5})$/.exec(normalized);
    if (!match) return null;
    const [, street, unit, reference, city] = match;
    if (/\bUNIT\b/.test(street + ' ' + city) || !receiverStates.has(city.slice(-8, -6)) ||
        city.endsWith(' 00000') || (unit && !/^(?:[A-Z]{1,3}|(?=.*\d)[A-Z0-9]+(?:-[A-Z0-9]+)*)$/.test(unit))) return null;
    return { full: street + (unit ? ' UNIT ' + unit : '') + ' ' + city,
      building: street + ' ' + city, unit, annotated: !!reference };
  }

  // Only accept complete street-to-ZIP candidates. The user checks the list
  // before saving. Never store the surrounding Deal, recipient or reference.
  function warehouseCandidates(raw) {
    if (typeof raw !== 'string' || raw.length > 100000 || /[\u202a-\u202e\u2066-\u2069]/.test(raw)) return [];
    const parts = raw.split(/\bSHIP TO ADDRESS(?:ES)?(?:\s*[:：]|[ \t]*\r?\n)/i);
    if (parts.length > 2) return [];
    const lines = parts.at(-1).split(/[\r\n;；]+|\bcontent_copy\b/gi).map(line => text(line)
      .replace(/^(?:[•●]\s*|\d+[.)]\s+|(?:street |shipping )?address\s*[:：]\s*)/i, '')).filter(Boolean);
    const found = new Set();
    for (let i = 0; i < lines.length; i++) {
      if (/^(?:billing|personal|return|payment|profile|account|contact|recommended|related)\b/i.test(lines[i])) break;
      if (!/^\d{1,7}[a-z]?\s/i.test(lines[i])) continue;
      let candidate = '';
      for (let j = i; j < Math.min(lines.length, i + 6); j++) {
        if (j > i && /^\d{1,7}[a-z]?\s+\w/i.test(lines[j])) break;
        candidate = text(candidate + ' ' + lines[j]);
        if (candidate.length > 220) break;
        const address = receiverAddress(candidate);
        if (address) { found.add(address.full); i = j; break; }
      }
    }
    return [...found];
  }

  const bookKey = receiverPrefix + 'book';
  const digestPattern = /^\d{1,3}(?:\.\d{1,3}){31}$/;
  function readBook() {
    const rows = JSON.parse(localStorage.getItem(bookKey) ?? '[]');
    if (!Array.isArray(rows) || rows.some(row => typeof row?.full !== 'string' || typeof row.building !== 'string' ||
        Object.keys(row).length !== 3 || !digestPattern.test(row.full) || !digestPattern.test(row.building) ||
        !receiverSites.includes(row.site))) throw Error();
    return rows;
  }
  const bookNumber = id => '#' + id.full.split('.').slice(0, 4)
    .map(byte => Number(byte).toString(16).padStart(2, '0')).join('').toUpperCase();
  function notifyReceiverChange() {
    if (window.dispatchEvent) window.dispatchEvent(new Event(receiverChanged));
    else refreshReceivers();
  }

  function receiverRules(locations) {
    const known = new Map();
    for (const row of Array.isArray(locations) ? locations : []) {
      const a = receiverAddress(row?.key);
      if (!a) continue;
      if (!known.has(a.building)) known.set(a.building, new Set());
      known.get(a.building).add(a.full);
    }
    return { warehouses: known, digests: new Map() };
  }

  async function receiverId(address) {
    const hash = value => amazonDigest([receiverPrefix, value]);
    const building = await hash(address.building);
    const full = address.unit ? await hash(address.full) : building;
    return building && full ? { key: receiverPrefix + building, full, building } : null;
  }

  function receiverState(address, id, known) {
    const mod = known.warehouses.get(address.building);
    const synced = !!mod?.has(address.full);
    try {
      if (!id) throw Error();
      const raw = localStorage.getItem(id.key);
      const choices = raw === null ? {} : JSON.parse(raw);
      if (!choices || typeof choices !== 'object' || Array.isArray(choices) ||
          Object.entries(choices).some(([k, v]) => !digestPattern.test(k) ||
            !(receiverSites.includes(v) || v === 'shared'))) throw Error();
      const manual = choices[id.full];
      const neighbors = readBook().filter(row => row.building === id.building);
      const matches = neighbors.filter(row => row.full === id.full);
      const noUnit = choices[id.building] || mod?.has(address.building) || neighbors.some(row => row.full === id.building);
      const hasUnits = Object.keys(choices).some(k => k !== id.building) ||
        neighbors.some(row => row.full !== id.building) || (mod && (mod.size > 1 || !mod.has(address.building)));
      const mixed = (noUnit && (address.unit || hasUnits)) || (!address.unit && hasUnits);
      const sites = unique([manual, synced && 'MOD', ...matches.map(row => row.site)]);
      const reason = mixed ? 'unit' : manual === 'shared' || sites.length > 1 ? 'shared' : '';
      return { raw, choices, manual, synced, reason, site: reason ? '' : sites[0],
        number: matches.length ? bookNumber(id) : '' };
    } catch (_) {
      return { reason: 'unavailable' };
    }
  }

  const receiverChanged = 'amazontrack-receiver-change';
  const receiverViews = new WeakMap();
  function refreshReceivers() {
    for (const parent of receiverPanels()) {
      for (const view of parent?.querySelectorAll('[data-receiver], [data-parcel]') || []) receiverViews.get(view)?.();
    }
  }

  function receiverBadge(destination, known, update) {
    const words = receiverWords(), address = receiverAddress(destination);
    const view = document.createElement('span');
    view.dataset.receiver = '';
    Object.assign(view.style, { display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: '5px',
      font: '500 13px/1.5 system-ui', color: '#8a4b00', verticalAlign: 'middle' });
    const review = reason => {
      view.textContent = words.title + ' · ' + (reason === 'missing' ? words.missing :
        words.check + ' (' + words[reason] + ')');
    };
    if (!address) {
      review(destination === null ? 'conflict' : destination ? 'incomplete' : 'missing');
      return view;
    }
    const button = (title, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = title;
      Object.assign(b.style, { border: '1px solid #bbd6d3', background: '#f0f9f7', color: '#075e56',
        borderRadius: '6px', padding: '3px 7px', cursor: 'pointer', font: 'inherit' });
      b.onclick = event => {
        event.preventDefault?.();
        event.stopPropagation?.();
        if (event.isTrusted) fn();
      };
      view.append(b);
      return b;
    };
    view.textContent = words.title + ' …';
    if (!known.digests.has(address.full)) known.digests.set(address.full, receiverId(address));
    known.digests.get(address.full).then(id => {
      const paint = () => {
        const state = receiverState(address, id, known);
        update?.(state);
        view.replaceChildren();
        if (state.reason === 'unavailable') { review(state.reason); return; }
        if (state.reason) review(state.reason);
        const label = state.site ? words.title + ' · ' + state.site : words.choose;
        const toggle = button(label, () => {
          if (toggle.getAttribute('aria-expanded') === 'true') { paint(); return; }
          toggle.setAttribute('aria-expanded', 'true');
          const choices = [...receiverSites, 'shared', ...(state.manual ? [''] : [])];
          for (const choice of choices) {
            const name = choice === 'shared' ? words.shared : choice || words.forget;
            button(name, () => {
              if (choice === state.manual || !window.confirm(words.confirm + '\n' + address.full + '\n→ ' + name)) {
                paint();
                return;
              }
              try {
                if (localStorage.getItem(id.key) !== state.raw) { paint(); window.alert(words.stale); return; }
                if (choice) state.choices[id.full] = choice;
                else delete state.choices[id.full];
                const updated = Object.keys(state.choices).length ? JSON.stringify(state.choices) : null;
                if (updated === null) localStorage.removeItem(id.key);
                else localStorage.setItem(id.key, updated);
                if (localStorage.getItem(id.key) !== updated) throw Error();
              } catch (_) { paint(); window.alert(words.failed); return; }
              // Storage events only fire in other tabs. No address data in this event.
              notifyReceiverChange();
            });
          }
        });
        toggle.setAttribute('aria-expanded', 'false');
        toggle.title = (state.synced ? words.warehouse : words.local) + ' · ' + words.hint;
        if (state.reason === 'unit' && !state.manual) toggle.remove();
        if (state.number) view.append(state.number);
        if (state.site && address.annotated) view.append(words.reference);
      };
      receiverViews.set(view, paint);
      paint();
    });
    return view;
  }

  function platformNode(parent, tag, label) {
    const node = document.createElement(tag);
    if (label != null) node.textContent = label;
    if (tag === 'button') node.type = 'button';
    if (tag === 'button' || tag === 'select')
      Object.assign(node.style, { font: 'inherit', cursor: 'pointer', padding: '4px 7px', color: '#075e56',
        background: 'white', border: '1px solid #afcbc8', borderRadius: '6px', margin: '2px' });
    parent.append(node);
    return node;
  }
  function platformSelect(parent, label, value) {
    const select = platformNode(parent, 'select');
    select.setAttribute('aria-label', label);
    if (value === '') platformNode(select, 'option', label).value = '';
    for (const name of receiverSites) platformNode(select, 'option', name).value = name;
    if (value) select.value = value;
    return select;
  }

  const amazonBook = {
    read: readBook,
    async entry(value, site) {
      const id = await receiverId(receiverAddress(value));
      if (!id) throw Error();
      return { building: id.building, full: id.full, site };
    },
    save(rows) {
      localStorage.setItem(bookKey, JSON.stringify(rows));
      notifyReceiverChange();
    },
  };
  function showWarehouseBook(box, message = '') {
    const store = amazonBook;
    const words = receiverWords();
    box.replaceChildren();
    let rows;
    try { rows = store.read(); } catch (_) { box.textContent = words.unavailable; return; }
    const name = bookNumber;
    const status = platformNode(box, 'div', message);
    status.setAttribute('role', 'status');
    platformNode(box, 'small', store.hint || words.rules);
    const edit = platformNode(box, 'div');
    const site = platformSelect(edit, words.title, 'MOD');
    const input = platformNode(edit, 'textarea');
    input.placeholder = words.paste;
    input.setAttribute('aria-label', words.paste);
    input.rows = 3;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.maxLength = 100000;
    Object.assign(input.style, { display: 'block', width: '100%', boxSizing: 'border-box', margin: '5px 0', font: 'inherit' });
    const options = platformNode(edit, 'div');
    let editing = null, picks = [];
    function button(parent, label, handler) {
      const b = platformNode(parent, 'button', label);
      b.onclick = async event => {
        if (!event.isTrusted || b.disabled) return;
        b.disabled = true;
        try { await handler(); }
        catch (_) { status.textContent = words.failed; }
        finally { b.disabled = false; }
      };
      return b;
    }
    const refresh = () => showWarehouseBook(box);
    function save(next) {
      // A stale editor must never overwrite another tab's results.
      if (JSON.stringify(store.read()) !== JSON.stringify(rows)) { status.textContent = words.stale; return; }
      store.save(next);
      if (JSON.stringify(store.read()) !== JSON.stringify(next)) throw Error();
      showWarehouseBook(box, words.saved);
    }
    function preview(values) {
      options.replaceChildren();
      status.textContent = values.length ? words.reviewBook : words.invalid;
      picks = values.map(value => {
        const line = platformNode(options, 'label');
        line.style.display = 'block';
        const check = platformNode(line, 'input');
        check.type = 'checkbox';
        check.checked = values.length === 1;
        line.append(' ' + value);
        return { check, value };
      });
    }
    input.oninput = () => { picks = []; options.replaceChildren(); };
    button(edit, words.select, () => preview(warehouseCandidates(input.value)));
    button(edit, words.save, async () => {
      if (input.value.trim() && !picks.length) { preview(warehouseCandidates(input.value)); return; }
      const values = picks.filter(p => p.check.checked).map(p => p.value);
      const platform = site.value;
      if (!receiverSites.includes(platform)) throw Error();
      if ((!values.length && (!editing || picks.length)) || (editing && values.length > 1)) {
        status.textContent = words.pick;
        return;
      }
      const row = editing;
      const changes = values.length ? await Promise.all(values.map(v => store.entry(v, platform))) : [{ ...row, site: platform }];
      const next = rows.filter(r => r !== row);
      const fresh = changes.filter(r => !next.some(w => w.site === r.site && w.full === r.full));
      if (!fresh.length) { status.textContent = words.duplicate; return; }
      if (!window.confirm((row ? words.replace + ' ' + name(row) : words.reviewBook) + '\n' + platform + '\n' +
          fresh.map(name).join('\n'))) return;
      save([...next, ...fresh]);
    });
    button(edit, words.cancel, refresh);
    for (const row of rows) {
      const line = platformNode(box, 'div', row.site + ' · ' + name(row) + ' ');
      button(line, words.edit, () => {
        editing = row;
        site.value = row.site;
        input.value = '';
        input.oninput();
        status.textContent = words.replace + ' ' + name(row);
        input.focus?.();
      });
      button(line, words.remove, () => {
        if (window.confirm(words.remove + ' ' + row.site + ' · ' + name(row) + '?')) save(rows.filter(r => r !== row));
      });
    }
  }

  function parcelTools(parent, known, { selected = () => true, filter = '', changed = () => {} } = {}) {
    const words = receiverWords(), entries = [];
    const owner = amazonAccount(), url = location.href;
    const current = () => owner === amazonAccount() && url === location.href && !amazonRestricted(document);
    const menu = platformSelect(parent, words.all, '');
    menu.dataset.platformFilter = '';
    platformNode(menu, 'option', words.none).value = 'none';
    if (filter) menu.value = filter;
    const feedback = platformNode(parent, 'small');
    feedback.setAttribute('aria-live', 'polite');
    let copyButton, handoff;
    const hidden = entry => !!menu.value && (entry.site || 'none') !== menu.value;
    function applyFilter() {
      const site = menu.value;
      for (const entry of entries) entry.target.hidden = hidden(entry);
      if (receiverSites.includes(site) && entries.some(entry => entry.tracking)) {
        if (!copyButton) {
          copyButton = platformNode(parent, 'button', words.copy);
          copyButton.onclick = copyPlatform;
          handoff = platformNode(parent, 'button', words.handoff);
          handoff.onclick = event => copyPlatform(event, true);
        }
        copyButton.textContent = words.copy + ' · ' + site;
      } else if (copyButton) {
        copyButton.remove();
        handoff.remove();
        copyButton = handoff = null;
      }
      changed(site);
    }
    menu.onchange = () => { feedback.textContent = ''; applyFilter(); };

    async function copyPlatform(event, workbench = false) {
      const site = menu.value;
      if (!event.isTrusted || !receiverSites.includes(site)) return;
      if (!current()) { feedback.textContent = words.stale; return; }
      const before = entries.filter(e => e.site === site && e.tracking && selected(e.tracking));
      let held;
      try { held = platformHolds(known, before); } catch (_) { /* No trustworthy history. */ }
      if (!held) { feedback.textContent = words.unavailable; return; }
      refreshReceivers();
      const ids = unique(before.filter(e => e.site === site && !e.blocked && !held.has(e.tracking)).map(e => e.tracking));
      if (!ids.length) { feedback.textContent = words.noCopy; return; }
      try {
        // Human-readable heading for desktop intake. Bare carrier numbers
        // remain a separate action for the platform's own tracking field.
        await navigator.clipboard.writeText((workbench ? site + '\n' : '') + ids.join('\n'));
        feedback.textContent = words.copied + ' ' + ids.length +
          (before.length > ids.length ? ' · ' + words.skipped + ' ' + (before.length - ids.length) : '');
      } catch (_) { feedback.textContent = words.copyError; }
    }

    function add(target, cell, row) {
      const tracking = normalizeTracking(row.tracking);
      const group = row.group || (row.order && row.items?.length && row.copy &&
        [row.order, previewGroup(row), row.copy]);
      const identity = tracking ? ['tracking', tracking, unique(row.orders || []).sort()] : group;
      const entry = { target, tracking, row };
      entries.push(entry);
      const held = row.destination === null || row.review || row.itemConflict || row.associationHold ||
        row.orderConfidence === '待复核' || row.detail?.conflict || submissionHold(row);
      let state = {}, key, groupKeys, saved;
      const label = tracking ? words.parcel : words.group;
      const selector = platformSelect(cell, label, '');
      selector.dataset.parcel = '';
      selector.disabled = true;
      const summary = platformNode(cell, 'small');
      function paint() {
        const read = k => {
          const choice = localStorage.getItem(k);
          if (choice !== null && !receiverSites.includes(choice)) throw Error();
          return choice || '';
        };
        entry.site = '';
        entry.blocked = true;
        selector.disabled = true;
        try {
          if (!key) throw Error();
          saved = read(key);
          const groups = groupKeys.map(read);
          const inherited = !saved && groups.some(Boolean) && groups.every(v => v === groups[0]) ? groups[0] : '';
          const conflict = !saved && !inherited && groups.some(Boolean);
          selector.disabled = false;
          selector.firstElementChild.textContent = saved ? words.reset : label;
          selector.value = saved;
          entry.site = saved || inherited || (!conflict && state.site) || '';
          entry.blocked = held || conflict || state.reason === 'unavailable' ||
            (!!inherited && (state.reason || (state.site && state.site !== inherited)));
          const choice = saved ? words.assigned : inherited ? words.fromGroup + ' · ' + inherited : '';
          summary.textContent = [choice, (conflict || (choice && entry.blocked)) && words.check].filter(Boolean).join(' · ');
        } catch (_) {
          if (selector.value) selector.value = '';
          summary.textContent = words.unavailable;
        }
        if (menu.value && target.hidden !== hidden(entry)) {
          target.hidden = hidden(entry);
          changed(menu.value);
        }
      }
      selector.onchange = event => {
        const site = selector.value;
        if (!event.isTrusted || selector.disabled || (site && !receiverSites.includes(site))) { paint(); return; }
        try {
          if (!current() || localStorage.getItem(key) !== (saved || null)) { paint(); window.alert(words.stale); return; }
          if (site) localStorage.setItem(key, site);
          else localStorage.removeItem(key);
          if (localStorage.getItem(key) !== (site || null)) throw Error();
        } catch (_) { paint(); window.alert(words.failed); return; }
        feedback.textContent = '';
        notifyReceiverChange();
      };
      // A delivery group is only a hint once a number is issued. Never write
      // inferred assignments back or let them affect the original package.
      const groups = tracking ? row.groupHints || [] : [];
      if (identity) Promise.all([identity, ...groups].map(id => amazonDigest([receiverPrefix, 'parcel', id])))
        .then(ids => {
          if (ids.every(Boolean)) [key, ...groupKeys] = ids.map(id => receiverPrefix + 'parcel:' + id);
          receiverViews.set(selector, paint);
          paint();
        });
      else selector.remove();
      if (!row.hideAddress) cell.append(' ', receiverBadge(row.destination, known, value => {
        state = value;
        if (key) paint();
      }));
      if (menu.value) target.hidden = true;
    }
    return { add, applyFilter, menu };
  }

  function receiverConsensus(values) {
    if (!values.length) return '';
    if (values.includes(null)) return null;
    const addresses = values.map(receiverAddress);
    if (addresses.some((a, i) => !a && values[i]) || new Set(addresses.filter(Boolean).map(a => a.full)).size > 1)
      return null;
    if (!addresses.every(Boolean)) return '';
    return values[Math.max(0, addresses.findIndex(a => a.annotated))];
  }

  // These are hints only. They never change packageAddress, eligibility or receipt evidence.
  function receiverIndex(rows) {
    const grouped = new Map();
    for (const row of rows) {
      const value = row.associationHold || (row.orderConfidence && row.orderConfidence !== '已确认')
        ? null : row.destination || '';
      for (const order of row.orders || [row.order]) {
        if (!grouped.has(order)) grouped.set(order, []);
        grouped.get(order).push(value);
      }
    }
    return new Map([...grouped].map(([order, values]) => [order, receiverConsensus(values)]));
  }

  function receiverForRow(row, index) {
    const ids = row.orders || [row.order];
    if (row.associationHold || row.orderConfidence === '待复核' || !ids.length ||
        ids.some(id => !id || index.get(id) === null)) return null;
    return row.destination || '';
  }

  function receiverDestination(results, orders, packs) {
    if (!results.length || results.some(r => !r.ids?.length)) return null;
    const ids = unique(results.flatMap(r => r.ids));
    const number = results[0].tracking;
    if (results.some(r => r.tracking !== number)) return null;
    const matches = number ? packs.filter(p => normalizeTracking(p.tracking) === number) : [];
    if (matches.length > 1 || matches.some(p => !p.orders?.length || p.orders.length !== ids.length ||
        !ids.every(id => p.orders.includes(id)) || p.associationHold || p.review ||
        p.orderConfidence === '待复核')) return null;
    const direct = results.map(r => r.direct).filter(v => v !== '');
    const stored = matches.map(p => p.destination).filter(Boolean);
    const known = ids.map(id => orders.get(id) ?? '');
    if (direct.includes(null) || ids.some(id => orders.get(id) === null)) return null;
    // One delivery address cannot supply the missing order in a consolidated parcel.
    if (ids.length > 1 && !stored.length && known.some(v => !v)) return '';
    return receiverConsensus([...known.filter(Boolean), ...direct, ...stored]);
  }

  async function receiverOrders(rows, source) {
    const cached = previewCache.get(document);
    let saved = new Map();
    if (cached && (source == null || cached.payload.source === source) && Date.now() - cached.at >= 0 &&
        Date.now() - cached.at < amazonReuseMs) {
      const current = recentOrders();
      if (current && cached.scope === await previewScope(current, cached.payload.source))
        saved = receiverIndex(cached.payload.pending);
    }
    const map = new Map();
    for (const row of rows) {
      const candidates = [row.destination];
      const perGroup = row.groups.map(g => g.destination);
      if (perGroup.some(v => v !== '')) {
        if (!row.destination && perGroup.some(v => v === '')) candidates.push(null);
        candidates.push(...perGroup);
      }
      if (saved.has(row.order)) candidates.push(saved.get(row.order));
      map.set(row.order, receiverConsensus(candidates.filter(a => a !== '')));
    }
    return map;
  }

  function previewScope(rows, source) {
    return amazonScope([], source, rows.map(row => ({
      ...row, groups: row.groups.map(g => JSON.stringify([previewGroup(g), g.destination])).sort(),
    })));
  }
  const previewGroup = group => JSON.stringify(group.items.map(
    i => JSON.stringify([i.asin, i.name, i.quantity]),
  ).sort());

  function receiverPreview(payload, rows) {
    const orders = receiverIndex(payload.pending);
    return rows.map(row => ({ line: '…' + row.order.slice(-7), destination: orders.get(row.order),
      groupChoices: row.groups.map(g => g.groupKey) }));
  }

  let latestReceiverPanel = null;
  const receiverWords = () => receiverCopy[locale()];
  const receiverPanels = () => [document.getElementById(PANEL_ID), latestReceiverPanel];
  async function receiverContext(rows) {
    const orders = await receiverOrders(rows);
    const last = amazonReads.get(document);
    const age = last && Date.now() - last.at;
    const packs = last?.key && age >= 0 && age < amazonReuseMs &&
      last.key === await amazonScope(amazonLinks()) ? last.rows : [];
    return { orders, packs, known: receiverRules() };
  }

  // Address-only preview. The order list cannot prove shipment or a carrier ID.
  // Both userscripts deliberately share this code without a runtime dependency.
  const previewCache = new WeakMap();
  function sameOrderUrl(url, order, route) {
    if (!url || url.origin !== location.origin || url.username || url.password || !route.test(url.pathname)) return false;
    const ids = [...url.searchParams].filter(([k]) => /^orderid$/i.test(k));
    return ids.length === 1 && ids[0][1] === order && orderIds(url.href).every(id => id === order);
  }
  const sameOrderDetails = (url, order) =>
    sameOrderUrl(url, order, /^\/(?:your-orders|gp\/your-account|gp\/css)\/order-details\/?$/);
  const recentTracker = (url, order) =>
    sameOrderUrl(absoluteUrl(url), order, /^\/(?:gp\/)?progress-tracker\/package\/?$/);

  // Item-based links precede shipment-based links. Neither identifies a carrier number.
  function trackerGroup(url) {
    const fields = new Map();
    for (const [name, value] of url.searchParams) {
      const key = name.toLowerCase();
      if (!['shipmentid', 'packageindex', 'itemid', 'packageid', 'pkg'].includes(key)) continue;
      if (!value.trim() || fields.has(key)) return null;
      fields.set(key, value);
    }
    // An order alone cannot identify one of its split shipments.
    return fields.size ? JSON.stringify([...fields].sort()) : '';
  }
  function trackerOrderId(url) {
    const order = url && [...url.searchParams].find(([name]) => /^orderid$/i.test(name))?.[1];
    return order && orderIds(order)[0] === order && recentTracker(url.href, order) ? order : '';
  }

  // Only the Amazon delivery group's own status can establish movement.
  // A tracking number, an arrival estimate and warehouse receipt are independent.
  function groupProgress(status) {
    if (/^Delivered\b/i.test(status)) return { order: 'shipped', move: 'delivered' };
    if (/^Out for delivery\b/i.test(status)) return { order: 'shipped', move: 'out' };
    if (/^(?:In transit|On the way)\b/i.test(status)) return { order: 'shipped', move: 'transit' };
    if (/^Shipped\b/i.test(status)) return { order: 'shipped' };
    if (/^(?:Delayed|Running late)\b/i.test(status)) return { order: 'placed', move: 'late' };
    if (/^Not yet shipped\b/i.test(status)) return { order: 'unshipped' };
    if (/^Preparing for shipment\b/i.test(status)) return { order: 'preparing' };
    if (/^Delivery date pending\b/i.test(status)) return { order: 'placed', date: 'unscheduled' };
    if (/^Arriv(?:ing|es)\b/i.test(status)) {
      const value = status.replace(/^Arriv(?:ing|es)\s*/i, '');
      const day = /^(?:today|tomorrow|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|(?:January|February|March|April|May|June|July|August|September|October|November|December) (?:[1-9]|[12]\d|3[01]))$/i;
      const parts = value.split(/\s+[-–—]\s+/);
      const estimate = parts.length <= 2 && parts.every(p => day.test(p)) ? value : '';
      return { order: 'placed', date: 'eta', estimate };
    }
    return { order: /^Ordered\b/i.test(status) ? 'placed' : 'unconfirmed' };
  }

  function estimateText(value, labels) {
    if (!value || labels.order === 'Order') return value;
    const days = ['today', 'tomorrow', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
    const months = 'january february march april may june july august september october november december'.split(' ');
    return value.toLowerCase().split(/\s+[-–—]\s+/).map(part => {
      const index = days.indexOf(part);
      if (index >= 0) return ['今天', '明天', '周一', '周二', '周三', '周四', '周五', '周六', '周日'][index];
      const [month, day] = part.split(' ');
      return (months.indexOf(month) + 1) + '月' + day + '日';
    }).join(' – ');
  }

  const beforeShipment = stage => ['placed', 'unshipped', 'preparing'].includes(stage);
  function conflictingProgress(progress, stage) {
    if (!stage || stage === 'late' || progress.move === 'late') return false;
    return (progress.move && progress.move !== stage) ||
      (progress.order === 'shipped' && beforeShipment(stage)) ||
      (['preparing', 'unshipped'].includes(progress.order) && !beforeShipment(stage));
  }

  // Use only the current status, never the list of future milestone icons or the page body.
  // Store a small vocabulary of evidence, not arbitrary event text, locations or links.
  function trackerProgress(doc) {
    const conflict = { conflict: true };
    const field = doc.querySelector('.pt-delivery-card-trackingId');
    const heading = field?.closest('.pt-delivery-card-wrapper') && field.previousElementSibling;
    const carrier = heading?.tagName === 'H3' && text(heading.textContent).match(
      /^(?:Shipped with|Delivery facilitated by) (USPS|UPS|FedEx|Amazon)$/i,
    )?.[1] || '';
    const groups = doc.querySelectorAll('.pt-status-statuses');
    const main = doc.querySelectorAll('.pt-status-main-status');
    const bars = doc.querySelectorAll('.pt-status-milestones');
    if (groups.length > 1 || main.length > 1 || bars.length > 1) return conflict;
    if (!main.length || !groups[0]?.contains(main[0])) return carrier ? { carrier } : null;
    const state = text(main[0].textContent);
    if (!/^(Ordered|Not yet shipped|Preparing for shipment|Shipped|On the way|In transit|Out for delivery|Delivered|Delayed|Running late)$/i.test(state))
      return carrier ? { carrier } : null;
    const { order, move } = groupProgress(state);
    const stage = move || order;
    const promises = doc.querySelectorAll('.pt-promise-main-slot');
    // A promise can contradict a milestone but an ETA alone never proves progress.
    if ([...promises].some(node => conflictingProgress(groupProgress(text(node.textContent)), stage))) return conflict;
    const current = text(bars[0]?.getAttribute('aria-label'));
    const match = current.match(/^Delivery status:\s*([^;]+);\s*Step ([1-9]) of ([1-9])\.?$/i);
    let step = '';
    if (match) {
      const at = Number(match[2]), total = Number(match[3]);
      if (match[1].trim().toLowerCase() !== state.toLowerCase() || at > total ||
          (stage === 'delivered' && at !== total) || (beforeShipment(stage) && at !== 1) ||
          (total === 4 && ((stage === 'shipped' && at !== 2) || (stage === 'out' && at !== 3) ||
            (stage === 'transit' && (at === 1 || at === total))))) return conflict;
      step = at + '/' + total;
    } else if (/^Delivery status:/i.test(current)) return conflict;
    const secondary = groups[0].querySelectorAll('.pt-status-secondary-status');
    const departed = secondary.length === 1 && (stage === 'shipped' || stage === 'transit') &&
      /^Package left the shipper facility\.?$/i.test(text(secondary[0].textContent));
    return { stage, carrier, step, departed };
  }

  function progressText(progress, labels, issue, detail) {
    const stage = detail?.stage;
    const beforeShipping = beforeShipment(stage);
    const conflict = detail?.conflict || conflictingProgress(progress, stage);
    const order = [labels.order, labels[conflict ? 'unconfirmed' : beforeShipping ? stage : progress.order]];
    if (progress.date) order.push([labels[progress.date], estimateText(progress.estimate, labels)].filter(Boolean).join(' '));
    const logistics = [labels.logistics, issue ? labels[issue] : labels.numbered];
    if (conflict) logistics.push(labels.conflict);
    else {
      if (detail?.carrier) logistics.push(detail.carrier);
      if (stage && !beforeShipping) logistics.push(labels[stage]);
      else if (progress.move) logistics.push(labels[progress.move]);
      else if (!issue && !stage) logistics.push(labels.unchecked);
      if (detail?.departed) logistics.push(labels.departed);
      if (detail?.step) logistics.push(labels.step.replace('{step}', detail.step));
    }
    return order.join(' · ') + '  |  ' + logistics.join(' · ');
  }

  function recentOrders(forTracking = false) {
    const orders = new Map();
    let latest = 0;
    for (const card of document.querySelectorAll('.order-card')) {
      const header = card.querySelector('.order-header');
      if (!header) continue;
      const title = text(header.innerText);
      const date = title.match(/\bOrder placed\s+([A-Za-z]{3,9} \d{1,2}, \d{4})\b/i)?.[1];
      const day = date && Date.parse(date + ' UTC');
      if (!day || day < latest) continue;
      if (day > latest) { orders.clear(); latest = day; }
      const ids = orderIds(title);
      if (ids.length !== 1) return null;
      const order = ids[0];
      const links = [...header.querySelectorAll('a[href*="order-details"]')];
      const url = links.length === 1 && absoluteUrl(links[0].href);
      if (!sameOrderDetails(url, order) || orders.has(order)) return null;
      const groups = [], seen = new Set(), occurrences = new Map();
      for (const box of card.querySelectorAll('.delivery-box')) {
        const status = text(box.querySelector('.yohtmlc-shipment-status-primaryText')?.innerText);
        const upcoming = /^(?:Arriving|Arrives|Ordered|Not yet shipped|Preparing for shipment|Delivery date pending)\b/i.test(status);
        const shipped = /^(?:Shipped|In transit|Out for delivery|Delivered|On the way|Running late|Delayed)\b/i.test(status);
        if (!upcoming && !(forTracking && shipped)) continue;
        const tracks = [...box.querySelectorAll('a[href]')].filter(isTrackingLink);
        const link = tracks.length ? sameOrigin(tracks[0].href) : '';
        if (tracks.length) {
          // The scoped check validates duplicates by group and can isolate unscoped links.
          if (!link || (!forTracking && seen.has(link)) || orderIds(link).some(id => id !== order)) return null;
          // Two controls in one box can point to the same package with different navigation tags.
          if (tracks.length > 1) {
            const group = trackerGroup(absoluteUrl(link));
            if (!group || !tracks.every(a => recentTracker(a.href, order) && trackerGroup(absoluteUrl(a.href)) === group))
              return null;
          }
          if (!forTracking) seen.add(link);
        }
        const fields = '.item-box, .yo-enhanced-item-carousel__card';
        const rows = [...box.querySelectorAll(fields)].filter(row => !row.querySelector(fields));
        const items = rows.map(row => {
          const titles = row.querySelectorAll('.yohtmlc-product-title a, .yo-enhanced-title a');
          const a = titles.length === 1 ? titles[0] : null;
          const badges = row.querySelectorAll('.product-image__qty');
          const raw = badges.length === 1 ? text(badges[0].innerText) : badges.length ? '' : '1';
          const n = /^\d+$/.test(raw) ? Number(raw) : 0;
          const name = validItemName(a?.innerText);
          return { name: name.length <= 1024 ? name : '', asin: asinFromElement(a),
            quantity: Number.isSafeInteger(n) && n > 0 ? n : null, price: null };
        });
        const groupId = link && recentTracker(link, order) && trackerGroup(absoluteUrl(link));
        const itemKey = previewGroup({ items });
        const occurrence = (occurrences.get(itemKey) || 0) + 1;
        occurrences.set(itemKey, occurrence);
        const groupKey = groupId ? [order, groupId] : [order, itemKey, occurrence];
        if (forTracking) {
          // Counts describe the order card, never the carrier's contents or the warehouse receipt.
          const total = items.length && items.every(i => i.asin && i.name && i.quantity) &&
            items.reduce((sum, item) => sum + item.quantity, 0);
          groups.push({ groupKey, trackingUrl: link, progress: groupProgress(status), destination: shippingAddress(box, null),
            units: Number.isSafeInteger(total) && total > 0 ? total : null });
          continue;
        }
        if (!items.length || items.some(i => !i.asin || !i.name)) return null;
        groups.push({ groupKey, items, destination: shippingAddress(box, null) });
      }
      if (groups.length) orders.set(order, forTracking ? { order, date, groups,
        destination: shippingAddress(groups.some(g => g.destination !== '') ? header : card, null) } :
        { order, date, url: url.href, groups, destination: shippingAddress(card, null) });
    }
    return orders.size && orders.size <= 20 ? [...orders.values()] : null;
  }

  // A scoped check never reads order details, creates packages or changes the ledger.
  const trackingChecks = new WeakMap();

  // Legacy routes have no scoped ID. An invalid scoped ID must not fall back to them.
  function packageTarget(url, fallbackOrder) {
    if (!url || url.username || url.password) return null;
    if (!/^\/(?:gp\/)?progress-tracker\/package\/?$/.test(url.pathname)) return '';
    const order = trackerOrderId(url);
    if (!order || (fallbackOrder && order !== fallbackOrder) || !trackerGroup(url)) return null;
    return order;
  }

  function verifyPackageLink(doc, link) {
    const order = packageTarget(absoluteUrl(link.url), link.fallbackOrder);
    if (order === null) return { issue: 'mismatch' };
    if (!order) return null;
    // A missing detail link can only preserve the original order card as a clue.
    if (link.fallbackOrder && !doc.querySelector('a[href*="order-details"]')) return { issue: 'unverified' };
    return checkedDelivery(doc, order);
  }

  function packageCountMatches(doc, size) {
    for (const heading of doc.querySelectorAll('h1,h2,h3,h4,h5,.a-text-bold')) {
      const count = text(heading.textContent).match(/^(\d+)\s+orders?\s+in\s+this\s+package\b/i);
      if (count && Number(count[1]) !== size) return false;
    }
    return true;
  }

  function checkedDelivery(doc, order, batch) {
    const fields = doc.querySelectorAll('.pt-delivery-card-trackingId');
    if (fields.length > 1) return { issue: 'multiple' };
    const tracking = trackingFromDeliveryCard(doc);
    if (!tracking && fields.length) return { issue: 'invalid' };
    const mismatch = { issue: tracking ? 'mismatch' : 'missing' };
    const ids = [...packageOrderLinks(doc).keys()];
    if (!ids.includes(order) || (batch && ids.some(id => !batch.has(id)))) return mismatch;
    for (const link of doc.querySelectorAll('a[href*="order-details"]')) {
      const target = absoluteUrl(link.href);
      const linked = orderIds(link.href + ' ' + link.innerText);
      if (linked.length !== 1 || !ids.includes(linked[0]) || !sameOrderDetails(target, linked[0])) return mismatch;
    }
    if (!packageCountMatches(doc, ids.length)) return mismatch;
    const detail = trackerProgress(doc);
    const direct = shippingAddress(doc, null);
    return tracking ? { tracking, detail, ids, direct } : { issue: 'missing', detail, ids, direct };
  }

  async function currentTracking(labels, localHolds) {
    if (amazonRestricted(document)) return needsVerification(document) ? labels.verification : labels.stopped;
    const url = absoluteUrl(location.href);
    const order = trackerOrderId(url);
    if (!order || !trackerGroup(url)) return [labels.receipt, labels.mismatch].join('\n');
    const guard = amazonGuard();
    const context = await receiverContext([]);
    guard();
    const result = checkedDelivery(document, order);
    const { tracking, issue, detail } = result;
    const promises = document.querySelectorAll('.pt-promise-main-slot');
    const promise = promises.length === 1 && groupProgress(text(promises[0].textContent));
    const progress = detail && promise?.date ? promise : { order: 'unconfirmed' };
    const ids = tracking ? [order, ...[...packageOrderLinks(document).keys()].filter(id => id !== order)] : [order];
    const orders = ids.map(id => '…' + id.slice(-7)).join(', ');
    const lines = [labels.receipt, orders + ' · ' + progressText(progress, labels, issue, detail)];
    if (tracking) {
      const held = localHolds();
      lines.push(tracking + ' · ' + labels.check + ' · ' +
        (!held ? labels.unknown : held.has(tracking) ? labels.held : labels.pending));
    }
    const destination = receiverDestination([result], context.orders, context.packs);
    const group = [order, trackerGroup(url)];
    lines.push({ line: lines.pop(), destination, tracking, orders: ids, group, groupHints: [group],
      review: detail?.conflict || conflictingProgress(progress, detail?.stage) });
    return { lines, known: context.known };
  }

  async function checkLatestTracking(labels, localHolds) {
    if (onTracker()) return currentTracking(labels, localHolds);
    const rows = recentOrders(true);
    if (amazonRestricted(document)) return needsVerification(document) ? labels.verification : labels.stopped;
    if (!rows) return labels.noLinks;
    const guardPage = amazonGuard(), expected = JSON.stringify(rows);
    const guard = () => {
      guardPage();
      if (JSON.stringify(recentOrders(true)) !== expected) throw new AmazonReadStop();
    };
    const jobs = rows.flatMap(row => row.groups.map((group, i) => ({
      order: row.order, group: group.groupKey, url: group.trackingUrl, progress: group.progress, units: group.units,
      label: '…' + row.order.slice(-7) + ' / ' + (i + 1),
    })));
    const seen = new Set();
    for (const job of jobs) {
      if (!job.url) { job.issue = 'noLink'; continue; }
      if (!recentTracker(job.url, job.order)) return labels.noLinks;
      const group = trackerGroup(absoluteUrl(job.url));
      if (group === '') { job.issue = 'mismatch'; continue; }
      const key = job.order + '/' + group;
      if (!group || seen.has(key)) return labels.noLinks;
      seen.add(key);
    }
    const links = jobs.filter(job => !job.issue);
    const units = n => Number.isSafeInteger(n) && n > 0 ? n + labels.units : labels.unknownUnits;
    const line = (job, issue, detail) => job.label + ' · ' + units(job.units) + ' · ' +
      progressText(job.progress, labels, issue, detail);
    const waiting = (job, result, addresses, packs) => ({
      line: line(job, result.issue, result.detail), group: job.group,
      destination: result.issue === 'noLink' ? addresses.get(job.order) :
        receiverDestination([result], addresses, packs),
    });
    if (!links.length) {
      const { orders, packs, known } = await receiverContext(rows);
      guard();
      return { lines: [labels.noLinks, labels.receipt, ...jobs.map(job => waiting(job, job, orders, packs))], known };
    }
    // Reordering unchanged groups must not cost another round of tracker reads.
    // Cache by the canonical order of links, never keep raw URLs as cache keys.
    const sorted = jobs.map((job, index) => {
      const url = job.url && absoluteUrl(job.url);
      if (url) {
        // Ignore only navigation tags. Keep unknown parameters and guard the original URL in flight.
        url.searchParams.delete('ref');
        url.searchParams.delete('ref_');
        url.searchParams.sort();
      }
      return { index, key: JSON.stringify([job.order, url?.href, job.progress]) };
    }).sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
    const scope = await amazonScope([], 'latest-tracking', [rows[0].date, sorted.map(entry => entry.key)]);
    guard();
    const cached = trackingChecks.get(document);
    const age = cached && Date.now() - cached.at;
    const reuse = scope && cached?.scope === scope && age >= 0 && age < amazonReuseMs;
    const info = rows[0].date + ' · ' + rows.length + labels.orders + links.length + labels.pages;
    let results;
    if (reuse) {
      results = [];
      sorted.forEach(({ index }, i) => { results[index] = cached.results[i]; });
    } else {
      if (!window.confirm(info + '\n' + labels.ask)) return '';
      trackingChecks.delete(document);
      results = [];
      const batch = new Set(rows.map(row => row.order));
      for (const job of jobs) {
        if (job.issue) { results.push({ issue: job.issue }); continue; }
        const doc = await fetchDocument(job.url, guard, undefined, undefined, job.order);
        results.push(checkedDelivery(doc, job.order, batch));
      }
      guard();
      if (scope) trackingChecks.set(document, {
        scope, at: Date.now(), results: sorted.map(({ index }) => results[index]),
      });
    }

    const { orders: addresses, packs, known } = await receiverContext(rows);
    guard();
    // Re-read local holds even when the page results are reused.
    const held = localHolds();
    const numbers = new Map(), lines = [];
    results.forEach(({ tracking, issue, detail }, i) => {
      if (issue) { lines.push(waiting(jobs[i], results[i], addresses, packs)); return; }
      if (!numbers.has(tracking)) numbers.set(tracking, []);
      numbers.get(tracking).push({ job: jobs[i], detail, result: results[i] });
    });
    const packages = [...numbers].map(([number, groups]) => {
      const state = !held ? labels.unknown : held.has(number) ? labels.held : labels.pending;
      // One parcel can be linked from multiple orders. Do not report conflicting snapshots as facts.
      const stages = unique(groups.map(({ job, detail }) => detail?.stage || job.progress.move));
      const carriers = unique(groups.map(({ detail }) => detail?.carrier));
      const conflict = stages.length > 1 || carriers.length > 1 || groups.some(({ job, detail }) =>
        detail?.conflict || conflictingProgress(job.progress, detail?.stage));
      const rows = groups.map(({ job, detail }) => line(job, null, conflict ? { conflict: true } : detail));
      const headline = number + ' · ' + labels.check + ' · ' + state + (groups.length > 1 ? ' · ' + labels.merged : '');
      const destination = receiverDestination(groups.map(g => g.result), addresses, packs);
      const associations = unique(groups.map(g => [...g.result.ids].sort().join(',')));
      return { line: headline, tracking: number, destination, orders: unique(groups.flatMap(g => g.result.ids)),
        groupHints: groups.map(g => g.job.group), review: conflict || associations.length > 1, details: rows };
    });
    const tally = (name, group) => {
      const count = group.every(job => job.units) && group.reduce((sum, job) => sum + job.units, 0);
      return name + ' ' + group.length + labels.group + (group.length ? ' · ' + units(count) : '');
    };
    const totals = tally(labels.numbered, jobs.filter((_, i) => !results[i].issue)) + '  |  ' +
      tally(labels.waiting, jobs.filter((_, i) => results[i].issue));
    return { lines: [info + (reuse ? labels.cached : ''), totals, labels.receipt, labels.notice,
      receiverWords().hint, ...packages, ...lines], known };
  }

  async function previewOrders(rows, source) {
    const guard = amazonGuard();
    guard();
    if (!/^[\p{L}\p{N}_.-]{1,32}$/u.test(source)) throw new AmazonPageError();
    // Amazon can reorder delivery boxes. Only identical item sets share
    // an occurrence counter, just as in the desktop's pending-row matcher.
    const scope = await previewScope(rows, source);
    const cached = previewCache.get(document);
    const age = cached && Date.now() - cached.at;
    guard();
    if (JSON.stringify(recentOrders()) !== JSON.stringify(rows)) throw new AmazonReadStop();
    if (scope && cached?.scope === scope && age >= 0 && age < amazonReuseMs) return cached.payload;
    previewCache.delete(document);
    const pending = [];
    for (const row of rows) {
      let destination = row.destination;
      if (destination === '' && !row.groups.some(group => group.destination !== '')) {
        const detail = await fetchDocument(row.url, guard, undefined, row.order);
        destination = shippingAddress(detail);
      }
      guard();
      const occurrences = new Map();
      for (const group of row.groups) {
        const key = previewGroup(group);
        const copy = (occurrences.get(key) || 0) + 1;
        occurrences.set(key, copy);
        const address = group.destination === '' ? destination : group.destination;
        pending.push({ source, order: row.order, copy, status: '待核物流', items: group.items,
          destination: (destination === null || (destination && address !== destination)) ? '' : address || '' });
      }
    }
    guard();
    if (JSON.stringify(recentOrders()) !== JSON.stringify(rows)) throw new AmazonReadStop();
    const payload = { format: 'mod-amazon-2', source, packs: [], pending };
    if (scope && pending.every(r => r.destination)) previewCache.set(document, { scope, at: Date.now(), payload });
    return payload;
  }

  // Keep a representative reference for Desktop's warehouse check. A real
  // suite, ZIP or locality cannot be replaced by an account suffix.
  function compatibleDestination(values) {
    if (!values.length || !values.every(Boolean)) return '';
    if (unique(values).length === 1) return values[0];
    const bases = values.map(value => value.replace(
      /( (?:RD|CIR|ST|AVE|WAY|BLVD|DR|LN|PL|PKWY|CT|HWY|TER|PLZ|TRL|TPKE|LOOP|PIKE)(?: (?:N|NE|E|SE|S|SW|W|NW))?(?: UNIT [A-Z0-9-]+)?) [A-Z]{1,3}-?\d{3,8}(?= [A-Z][A-Z '-]* [A-Z]{2} \d{5}$)/,
      '$1',
    ));
    return unique(bases).length === 1 ? values.find((value, i) => value !== bases[i]) || values[0] : '';
  }
  function packageAddress(doc, ids, cache) {
    // A tracking-page address is a cross-check, never a substitute for missing order evidence.
    const orders = ids.map((id) => cache.get(id)?.destination);
    const destination = compatibleDestination(orders);
    if (!destination) return '';
    // A partially loaded package list must not make one known order appear complete.
    const counts = [...doc.querySelectorAll('h1,h2,h3,h4,h5,.a-text-bold')].map(el =>
      text(el.textContent).match(/^(\d+)\s+orders?\s+in\s+this\s+package\b/i)?.[1]).filter(Boolean);
    if (counts.some(n => Number(n) !== ids.length)) return '';
    for (const link of doc.querySelectorAll('a[href*="order-details"]')) {
      const linked = orderIds([link.href, link.innerText].join(' '));
      if (linked.length !== 1 || !ids.includes(linked[0])) return '';
    }
    const direct = shippingAddress(doc, null);
    if (direct === null || (direct && !compatibleDestination([destination, direct]))) return '';
    return destination;
  }

  async function resolveAmount(doc, orderCache = new Map(), guard) {
    const packages = packageItems(doc), products = [];
    const orderDiagnostics = [];
    let failed = false;
    for (const [id, url] of packageOrderLinks(doc)) {
      try {
        if (!orderCache.has(id)) {
          const orderDoc = await fetchDocument(url, guard, undefined, id);
          const parsed = orderItems(orderDoc, id);
          const productImageLinks = [...orderDoc.querySelectorAll(PRODUCT_LINK)].filter(a => a.querySelector('img')).length;
          orderCache.set(id, { parsed, productImageLinks, destination: shippingAddress(orderDoc) });
        }
        if (orderCache.get(id).failure) throw orderCache.get(id).failure;
        const { parsed, productImageLinks } = orderCache.get(id);
        products.push(...parsed);
        orderDiagnostics.push({ itemCount: parsed.length, items: parsed.map(p => ({
          hasName: !!p.name, quantity: p.quantity, hasPrice: Number.isFinite(p.price)
        })), productImageLinks });
      } catch (error) {
        if (error instanceof AmazonReadStop) throw error;
        failed = true;
        const failure = error instanceof AmazonPageError ? error : new AmazonPageError();
        orderCache.set(id, { failure });
        orderDiagnostics.push({ failed: true, reason: failure.message });
      }
    }
    const result = reconcileItems(packages, products);
    return { ...result, ...(failed ? { amount: null, state: '待识别' } : {}), orderDiagnostics };
  }
  function mergePackageRow(old, row) {
    if (!old) return row;
    // Same tracking page reached from multiple orders: do not double count snapshots.
    const fingerprint = r => JSON.stringify((r.items || []).map(i => [i.identity, i.quantity, i.price]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
    const agrees = fingerprint(old) === fingerprint(row) && old.state === row.state && old.amount === row.amount;
    const items = (old.items || []).map(item => ({ ...item, name: item.name ||
      (row.items || []).find(other => other.identity === item.identity && other.quantity === item.quantity)?.name || '' }));
    return { ...old, items, orders: unique([...old.orders, ...row.orders]),
      orderConfidence: old.orderConfidence === '待复核' || row.orderConfidence === '待复核' ? '待复核' : '已确认',
      state: agrees ? old.state : '待识别', amount: agrees ? old.amount : null,
      progress: JSON.stringify(old.progress) === JSON.stringify(row.progress) ? old.progress : null,
      detail: JSON.stringify(old.detail) === JSON.stringify(row.detail) ? old.detail : { conflict: true },
      destination: compatibleDestination([old.destination, row.destination]),
      associationHold: old.associationHold || row.associationHold,
      itemConflict: old.itemConflict || !agrees };
  }

  // Amazon origin only. A local mark is a reason for review, never a receipt.
  function loadSubmissionState() {
    try {
      const records = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
      if (!records || typeof records !== 'object' || Array.isArray(records)) return null;
      const submitted = new Set();
      for (const [key, entry] of Object.entries(records)) {
        const status = entry?.status;
        if (['submitted', '已报单（本地）', '已報單（本機）', 'Submitted (local)'].includes(status)) {
          const id = normalizeTracking(key);
          if (!id || /\s/.test(id)) return null;
          submitted.add(id);
        } else if (!['pending', '待报单', '待報單', 'Pending submission'].includes(status)) return null;
      }
      return { records, submitted };
    } catch (_) { return null; }
  }

  function platformHolds() { return loadSubmissionState()?.submitted; }
  function amazonBookSection(parent) {
    const section = platformNode(parent, 'details');
    const summary = platformNode(section, 'summary', receiverWords().book);
    Object.assign(summary.style, { cursor: 'pointer', color: '#075e56', padding: '5px 0' });
    const box = platformNode(section, 'div');
    section.ontoggle = () => {
      if (section.open) showWarehouseBook(box);
      else box.replaceChildren();
    };
    return section;
  }
  function submissionCode(marks, tracking) {
    if (!marks) return 'unknown';
    return marks.submitted.has(normalizeTracking(tracking)) ? 'submitted' : 'pending';
  }

  function toggleSubmission(tracking, shown) {
    dismissLatest?.();
    const marks = loadSubmissionState();
    if (!marks) return window.alert(t('marksError'));
    // A second tab may have changed this row while the panel was open.
    if (submissionCode(marks, tracking) !== shown) return;
    const status = shown === 'submitted' ? 'pending' : 'submitted';
    const keys = Object.keys(marks.records).filter(key => normalizeTracking(key) === tracking);
    const updatedAt = new Date().toISOString();
    for (const key of keys.length ? keys : [tracking]) {
      marks.records[key] = { ...marks.records[key], status, updatedAt };
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(marks.records));
      if (submissionCode(loadSubmissionState(), tracking) === status) return;
    } catch (_) { /* Do not show an unverified change. */ }
    window.alert(t('marksError'));
  }

  function csvCell(value) {
    const raw = String(value ?? '');
    const safe = /^[\s]*[=+@-]/.test(raw) ? "'" + raw : raw;
    return `"${safe.replace(/"/g, '""')}"`;
  }

  function exportValues(row) {
    return [row.tracking, row.orders.join(','), itemsSummary(row.items),
      row.state === '已确认' ? row.amount.toFixed(2) : '', 'USD', stateLabel(row.state),
      stateLabel(row.orderConfidence), stateLabel(row.submissionState), row.itemConflict ? t('partial') : ''];
  }
  function csvContent(rows) {
    const header = ['tracking_number', 'order_ids', 'associated_items', 'package_item_total', 'currency', 'amount_state', 'order_state', 'submission_state', 'item_review'];
    return '\uFEFF' + header.map(csvCell).join(',') + '\r\n' + rows.map(row => exportValues(row).map(csvCell).join(',')).join('\r\n');
  }
  function tsvContent(rows) { return rows.map(row => exportValues(row).map(v => String(v).replace(/[\t\r\n]/g, ' ')).join('\t')).join('\n'); }
  function downloadCsv(rows) {
    const url = URL.createObjectURL(new Blob([csvContent(rows)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url;
    link.download = `amazon-tracking-${new Date().toISOString().slice(0, 10)}.csv`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // Reuse the reconciliation script's existing interchange format. Keep the regular
  // table, CSV, diagnostics and local reporting state free of shipping addresses.
  function routingExport(rows, source) {
    if (!rows.length) throw new Error(t('routingEmpty'));
    if (!/^[\p{L}\p{N}_.-]{1,32}$/u.test(source)) throw new Error(t('routingInvalid'));
    const packs = rows.map(row => {
      const items = (row.items || []).map(item => ({
        asin: item.asin || '', name: item.name || '', quantity: item.quantity ?? null, price: item.price ?? null
      }));
      const review = !items.length || row.orderConfidence !== '已确认' || row.state !== '已确认' ||
        !!row.itemConflict || submissionHold(row);
      // Keep unresolved tracking numbers visible for review without inventing a unit.
      if (!items.length) items.push({ asin: '', name: '', quantity: null, price: null });
      return { source, tracking: row.tracking, orders: row.orders, destination: row.destination || '',
        amount: row.amount ?? null, review, items };
    });
    return { format: 'mod-amazon-2', source, packs, pending: [] };
  }
  function downloadRouting(rows) {
    if (!rows.length) return window.alert(t('routingEmpty'));
    const input = window.prompt(t('routingAlias', { count: rows.length }));
    if (input == null) return;
    const marks = loadSubmissionState();
    if (!marks) return window.alert(t('marksError'));
    let payload;
    try {
      payload = routingExport(rows.map(row => ({
        ...row, submissionState: submissionCode(marks, row.tracking)
      })), input.trim());
    } catch (error) { return window.alert(error.message); }
    downloadRouteFile(payload, 'Amazon-Routing-');
  }
  function downloadRouteFile(payload, prefix) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = prefix + Date.now() + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // The result belongs to this tab and these visible order cards only.
  let dismissLatest = null, checkVisibleBatch = null;
  function renderTrackingLines(element, value) {
    element.textContent = '';
    const lines = typeof value === 'string' ? [value] : value.lines;
    let actions;
    if (lines.some(entry => typeof entry !== 'string')) {
      const controls = platformNode(element, 'div');
      actions = parcelTools(controls, value.known);
      actions.menu.hidden = lines.some(entry => entry.groupChoices);
      amazonBookSection(controls);
    }
    function write(target, line) {
      for (const [i, part] of line.split(/(第 [1-9]\/[1-9] 步|Step [1-9]\/[1-9])/g).entries()) {
        if (i % 2 === 0) target.append(part);
        else platformNode(target, 'span', part).style.whiteSpace = 'nowrap';
      }
    }
    for (const [index, entry] of lines.entries()) {
      if (typeof entry === 'string') {
        if (index) element.append('\n');
        write(element, entry);
        continue;
      }
      const line = platformNode(element, 'span');
      if (index) line.append('\n');
      write(line, entry.line);
      line.append(' · ');
      if (entry.groupChoices) {
        line.append(receiverBadge(entry.destination, value.known));
        entry.groupChoices.forEach((group, i) => {
          const slot = platformNode(line, 'span', ' / ' + (i + 1) + ' ');
          actions.add(slot, slot, { group, hideAddress: true });
        });
      } else actions.add(line, line, entry);
      for (const detail of entry.details || []) write(line, '\n' + detail);
    }
  }

  function watchBatch(clear) {
    const title = amazonAccount(), path = location.href, here = onTracker();
    const fields = here ? '.pt-delivery-card-trackingId, .pt-status-statuses, .pt-status-milestones, ' +
      '.pt-promise-main-slot, a[href*="order-details"]' : '.order-card .order-header, .order-card .yohtmlc-shipment-status-primaryText, ' +
      '.order-card .product-image__qty, .order-card .delivery-box';
    const nodes = [...document.querySelectorAll(fields)];
    const snapshot = () => here ? JSON.stringify([
      trackerProgress(document), trackingFromDeliveryCard(document), shippingAddress(document, null),
      packageCountMatches(document, packageOrderLinks(document).size),
      [...document.querySelectorAll('a[href*="order-details"]')].map(link => {
        const ids = orderIds(link.href + ' ' + link.innerText);
        return [ids, ids.length === 1 && sameOrderDetails(absoluteUrl(link.href), ids[0])];
      }),
      groupProgress(text(document.querySelector('.pt-promise-main-slot')?.textContent)), amazonRestricted(document),
    ]) : JSON.stringify(nodes.map(n => {
      if (n.matches('.order-header')) return [orderIds(n.innerText), shippingAddress(n.closest('.order-card'), null)];
      if (n.matches('.delivery-box')) {
        const links = [...n.querySelectorAll('a[href]')].filter(isTrackingLink);
        return [shippingAddress(n, null), links.map(a => {
          const url = absoluteUrl(a.href), order = trackerOrderId(url);
          return order && [order, trackerGroup(url)];
        })];
      }
      if (n.matches('.product-image__qty')) return Number(n.innerText);
      return groupProgress(text(n.innerText));
    }));
    const before = snapshot();
    const observer = new MutationObserver(() => checkVisibleBatch?.());
    dismissLatest = () => {
      observer.disconnect?.();
      dismissLatest = checkVisibleBatch = null;
      clear();
    };
    checkVisibleBatch = () => {
      const current = document.querySelectorAll(fields);
      const switched = path !== location.href || title !== amazonAccount();
      if (switched) trackingChecks.delete(document);
      if (switched || current.length !== nodes.length || nodes.some((n, i) => n !== current[i]) || before !== snapshot())
        dismissLatest();
    };
    const account = document.querySelector('#nav-link-accountList-nav-line-1,#nav-link-accountList .nav-line-1');
    if (here) {
      observer.observe(document.body, { subtree: true, childList: true, characterData: true,
        attributes: true, attributeFilter: ['href', 'aria-label'] });
      return;
    }
    for (const node of [account, ...document.querySelectorAll('.order-card')].filter(Boolean)) {
      observer.observe(node, { childList: true, characterData: true, subtree: true,
        attributes: true, attributeFilter: ['href'] });
      if (node.parentElement) observer.observe(node.parentElement, { childList: true });
    }
  }

  // Each script is installable on its own. Moving or folding only affects this
  // window, never the scan, its selection, or the user's stored package data.
  function floatingPanel(panel, parent, title, corner, modal = null, lang = () => 'zh-CN') {
    const win = globalThis.window;
    const bar = document.createElement('div');
    const restore = document.createElement('button');
    let folded = false, narrow = false, minimize, dock;
    const original = { left: panel.style.left || '', top: panel.style.top || '', bottom: panel.style.bottom || '',
      right: panel.style.right || '', width: panel.style.width || '', maxHeight: panel.style.maxHeight || '' };
    Object.assign(bar.style, { position: 'fixed', ...corner, zIndex: '2147483646', display: 'none',
      background: '#12504d', color: 'white', boxShadow: '0 4px 16px #102f3240', padding: '4px 8px',
      borderRadius: '10px', alignItems: 'center', maxWidth: '92vw', font: '600 13px/1.5 system-ui,sans-serif' });
    const grip = document.createElement('span');
    grip.textContent = '⠿';
    Object.assign(grip.style, { padding: '3px 8px', fontSize: '18px' });
    restore.type = 'button';
    Object.assign(restore.style, { background: 'transparent', color: 'white', padding: '6px', border: 'none',
      cursor: 'pointer', font: 'inherit', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' });
    bar.append(grip, restore);
    parent.append(bar);

    // Preserve the CSS anchor until a deliberate move. A transient resize or
    // hiding a tab must not push the window to (6,6) or lose its last position.
    const positions = new Map();
    function place(node, x, y, remember = true) {
      if (remember) positions.set(node, { x, y });
      const r = node.getBoundingClientRect();
      if (!r.width || !r.height || !win?.innerWidth || !win.innerHeight) return;
      const limit = (v, end) => Math.max(6, Math.min(Math.round(v), end - 6)) + 'px';
      Object.assign(node.style, { left: limit(x, win.innerWidth - r.width), top: limit(y, win.innerHeight - r.height),
        right: 'auto', bottom: 'auto', margin: '0' });
    }
    const target = () => modal?.open ? modal : panel;
    function clamp() {
      const node = folded ? bar : target();
      if (!node.getBoundingClientRect || (panel.hidden && !folded)) return;
      const pos = positions.get(node);
      if (pos) place(node, pos.x, pos.y, false);
    }
    function reset(node) {
      positions.delete(node);
      if (node === bar) Object.assign(bar.style, { top: '', bottom: '', right: '', left: '', ...corner });
      else if (node === modal) Object.assign(node.style, { left: '', top: '', bottom: '', right: '', margin: '' });
      else Object.assign(panel.style, { ...original, margin: '' });
    }
    const words = () => lang() === 'en'
      ? ['Minimize', 'Restore', 'Dock right', 'Full size', 'Drag to move · Arrow keys to move · Home to reset']
      : lang() === 'zh-TW' ? ['最小化', '還原', '靠邊', '展開', '拖曳移動 · 方向鍵微調 · Home 復位']
        : ['最小化', '还原', '靠边', '展开', '拖动移动 · 方向键微调 · Home 复位'];
    function move(handle, getNode) {
      handle.tabIndex = 0;
      handle.title = words()[4];
      Object.assign(handle.style, { cursor: 'grab', touchAction: 'none', userSelect: 'none' });
      let drag;
      handle.onpointerdown = e => {
        if (e.button !== 0 || e.isPrimary === false) return;
        const node = getNode(), rect = node.getBoundingClientRect();
        try { handle.setPointerCapture?.(e.pointerId); } catch (_) { return; }
        drag = { id: e.pointerId, node, x: e.clientX - rect.left, y: e.clientY - rect.top };
        handle.style.cursor = 'grabbing';
        e.preventDefault();
      };
      handle.onpointermove = e => {
        if (drag && drag.id === e.pointerId) place(drag.node, e.clientX - drag.x, e.clientY - drag.y);
      };
      handle.onpointerup = handle.onpointercancel = handle.onlostpointercapture = e => {
        if (drag && drag.id === e.pointerId) { drag = null; handle.style.cursor = 'grab'; }
      };
      handle.onkeydown = e => {
        const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (!delta && e.key !== 'Home') return;
        e.preventDefault();
        e.stopPropagation();
        const node = getNode(), r = node.getBoundingClientRect();
        if (delta) place(node, r.left + delta[0] * 24, r.top + delta[1] * 24);
        else if (node === panel && narrow) dock.click();
        else reset(node);
      };
    }
    move(grip, () => bar);
    function reopen() {
      if (modal?.showModal && !narrow && !modal.open) modal.showModal();
      clamp();
    }
    restore.onclick = () => {
      if (!folded) return;
      folded = false;
      bar.style.display = 'none';
      panel.hidden = false;
      reopen();
      minimize.focus?.({ preventScroll: true });
    };
    function bind(header, heading, close) {
      const labels = words();
      move(heading, target);
      // Empty header space also drags. Keep the buttons/selects interactive.
      header.onpointerdown = e => { if (e.target === header) heading.onpointerdown(e); };
      header.style.cursor = 'grab';
      grip.title = labels[4];
      restore.textContent = labels[1] + ' · ' + title();
      restore.title = restore.textContent;
      Object.assign(header.style, { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px',
        position: 'sticky', top: modal ? '-20px' : '-14px', left: '0', zIndex: '5', background: '#fff',
        paddingBlock: '7px', borderBottom: '1px solid #dae5e6', marginBottom: '8px' });
      Object.assign(heading.style, { marginRight: 'auto', flex: '1 1 155px', fontSize: '15px', paddingLeft: '18px',
        backgroundImage: 'radial-gradient(#719397 1px, transparent 1.5px), radial-gradient(#719397 1px, transparent 1.5px)',
        backgroundSize: '5px 5px', backgroundRepeat: 'repeat-y', backgroundPosition: 'left center, 5px center' });
      function action(label) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        header.insertBefore(b, close);
        return b;
      }
      dock = action(labels[narrow ? 3 : 2]);
      minimize = action(labels[0]);
      for (const b of [dock, minimize, close]) Object.assign(b.style, { cursor: 'pointer', borderRadius: '7px',
        font: '500 13px/1.5 system-ui,sans-serif', border: '1px solid #c5d5d7', padding: '5px 9px',
        background: '#fff', color: '#164942', whiteSpace: 'nowrap' });
      dock.onclick = () => {
        narrow = !narrow;
        panel.dataset.docked = String(narrow);
        if (narrow) {
          positions.delete(panel);
          if (modal?.open) modal.close();
          modal?.classList.add('fallback');
          Object.assign(panel.style, { left: 'auto', right: '10px', top: '10px', bottom: 'auto', margin: '0',
            width: 'min(550px,94vw)', maxHeight: '76vh' });
        } else {
          reset(panel);
          if (modal?.showModal) { modal.classList.remove('fallback'); reset(modal); }
          reopen();
        }
        dock.textContent = labels[narrow ? 3 : 2];
        dock.focus?.({ preventScroll: true });
      };
      minimize.onclick = () => {
        folded = true;
        panel.hidden = true;
        if (modal?.open) modal.close();
        bar.style.display = 'flex';
        restore.focus?.({ preventScroll: true });
      };
    }
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(clamp) : null;
    observer?.observe(panel);
    observer?.observe(bar);
    win?.addEventListener?.('resize', clamp);
    return {
      bind, restore: restore.onclick, suspended: () => folded || narrow,
      clear() {
        panel.dataset.docked = 'false';
        reset(panel);
        if (modal) { reset(modal); modal.classList.remove('fallback'); }
        if (dock) dock.textContent = words()[2];
        folded = narrow = false;
        bar.style.display = 'none';
      },
      dispose() { observer?.disconnect(); win?.removeEventListener?.('resize', clamp); bar.remove(); }
    };
  }

  let orderWindow;
  function showTrackingResult(status, caption = t(onTracker() ? 'checkCurrent' : 'checkTracking')) {
    if (amazonRestricted(document)) return window.alert(status);
    const host = document.createElement('div');
    host.id = 'amazon-tracking-assistant-latest-view';
    const root = host.attachShadow({ mode: 'closed' });
    latestReceiverPanel = root;
    const panel = document.createElement('section');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', caption);
    Object.assign(panel.style, { position: 'fixed', left: '18px', bottom: '132px', zIndex: 1000000,
      width: 'min(800px,calc(100vw - 36px))', maxHeight: 'calc(100vh - 154px)', boxSizing: 'border-box',
      border: '1px solid #c4d3df', borderRadius: '12px', background: '#fff', color: '#172f43',
      padding: '14px', boxShadow: '0 5px 24px #173d5726', font: '14px/1.6 system-ui,sans-serif', overflow: 'auto' });
    const title = document.createElement('strong'), close = document.createElement('button');
    title.textContent = caption + ' · ' + SCRIPT_VERSION;
    close.type = 'button';
    close.textContent = t('close');
    Object.assign(close.style, { float: 'right', cursor: 'pointer', color: '#125b95', background: 'white',
      border: '1px solid #c4d3df', padding: '4px 10px', borderRadius: '6px' });
    close.onclick = () => dismissLatest?.();
    panel.onkeydown = e => { if (e.key === 'Escape') close.click(); };
    const lines = document.createElement('div');
    lines.setAttribute('role', 'status');
    Object.assign(lines.style, { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text',
      marginTop: '10px', fontVariantNumeric: 'tabular-nums' });
    renderTrackingLines(lines, status);
    const header = document.createElement('div');
    header.append(title, close);
    panel.append(header, lines);
    const resultWindow = floatingPanel(panel, root, () => caption, { left: '18px', top: '72px' }, null, locale);
    resultWindow.bind(header, title, close);
    root.append(panel);
    document.body.append(host);
    watchBatch(() => { resultWindow.dispose(); latestReceiverPanel = null; lines.textContent = ''; host.remove(); });
    close.focus?.({ preventScroll: true });
  }

  async function checkTracking(event) {
    if (!event?.isTrusted || extractionState === 'extracting') return;
    dismissLatest?.();
    const labels = MESSAGES[locale()].trackingLabels;
    const before = extractionState;
    amazonStopped = false;
    extractionState = 'extracting';
    updateButton();
    try {
      const status = await checkLatestTracking(labels, () => loadSubmissionState()?.submitted);
      if (status) showTrackingResult(status);
    } catch (error) {
      window.alert(error instanceof AmazonVerification ? labels.verification : labels.stopped);
    } finally {
      extractionState = before;
      updateButton();
    }
  }

  async function checkRecent() {
    if (extractionState === 'extracting') return;
    const rows = recentOrders();
    if (!rows || amazonRestricted(document)) return window.alert(t('previewError'));
    const source = window.prompt('Amazon ' + SCRIPT_VERSION + '\n' +
      t('previewAsk', { date: rows[0].date, count: rows.length }))?.trim();
    if (source == null) return;
    if (!/^[\p{L}\p{N}_.-]{1,32}$/u.test(source)) return window.alert(t('routingInvalid'));
    const before = extractionState;
    amazonStopped = false;
    extractionState = 'extracting';
    updateButton();
    try {
      const payload = await previewOrders(rows, source);
      downloadRouteFile(payload, 'Amazon-Precheck-');
      dismissLatest?.();
      showTrackingResult({ lines: [receiverWords().hint, ...receiverPreview(payload, rows)],
        known: receiverRules() }, t('precheck'));
    } catch {
      window.alert(t('previewError'));
    } finally {
      extractionState = before;
      updateButton();
    }
  }
  async function runExtraction(force = false) {
    if (extractionState === 'extracting') return;
    dismissLatest?.();
    amazonStopped = false;
    extractionState = 'extracting';
    updateButton();
    try {
      await readPackages(force);
    } finally {
      extractionState = 'again';
      updateButton();
    }
  }

  async function readPackages(force) {
    let links = [];
    const byTracking = new Map();
    const orderCache = new Map();
    let visited = 0, attempted = 0, missingTrackingField = 0;
    const errors = [], diagnostics = [];
    let key = '', stopped = false, incomplete = false;
    try {
      const guard = amazonGuard();
      links = amazonLinks();
      guard();
      key = await amazonScope(links);
      guard();
      const recent = amazonRecent(key);
      if (force !== true && recent) {
        showPanel(recent.rows, { ...recent.summary, reused: true });
        return;
      }
      for (const link of links) {
        guard();
        try {
          const doc = link.current ? document : await fetchDocument(link.url, guard, () => { attempted++; });
          if (link.current) attempted++;
          visited++;
          diagnostics.push({ page: visited, ...itemDiagnostics(doc) });
          const tracking = trackingFromDeliveryCard(doc);
          if (!tracking) { missingTrackingField++; continue; }
          const verified = verifyPackageLink(doc, link);
          if (verified?.issue === 'mismatch') {
            incomplete = true;
            errors.push(MESSAGES[locale()].trackingLabels.mismatch);
            byTracking.set(tracking, mergePackageRow(byTracking.get(tracking), {
              tracking, orders: [], orderConfidence: '待复核', destination: '', items: [],
              state: '待识别', amount: null, progress: null, detail: null, associationHold: true
            }));
            continue;
          }
          const orderResult = packageOrders(doc, link.fallbackOrder);
          if (verified?.issue) incomplete = true;
          const value = await resolveAmount(doc, orderCache, guard);
          guard();
          diagnostics[diagnostics.length - 1].orders = value.orderDiagnostics;
          if (value.orderDiagnostics.length && (value.amount === null || value.orderDiagnostics.some(item => !item.itemCount)))
            incomplete = true;
          for (const item of value.orderDiagnostics) {
            if (item.failed) errors.push(item.reason || t('failed'));
          }
          byTracking.set(tracking, mergePackageRow(byTracking.get(tracking), {
            tracking, orders: orderResult.ids, orderConfidence: orderResult.confidence,
            associationHold: !!verified?.issue,
            progress: verified?.tracking === tracking ? link.progress : null,
            detail: verified?.tracking === tracking ? verified.detail : null,
            destination: packageAddress(doc, orderResult.ids, orderCache), ...value
          }));
        } catch (error) {
          if (error instanceof AmazonReadStop) throw error;
          errors.push(error instanceof AmazonPageError ? error.message : t('failed'));
        }
      }
    } catch (_) {
      stopped = true;
    }
    const rows = [...byTracking.values()];
    const previous = amazonRecent(key);
    const summary = {
      candidateLinks: links.length, visited, missingTrackingField, errors, diagnostics,
      orderCards: findOrderCards().length, at: Date.now(), stopped, cancelled: amazonStopped,
      remaining: links.length - attempted,
    };
    // Never combine partial results or reuse a failed read automatically.
    if (!stopped && !incomplete && key && rows.length && !errors.length && !missingTrackingField) {
      amazonReads.set(document, { key, at: summary.at, rows, summary });
    } else {
      amazonReads.delete(document);
      if (previous && key === await amazonScope(amazonLinks())) summary.previous = previous;
    }
    showPanel(rows, summary);
  }

  async function copy(value) {
    try { if (!navigator.clipboard) throw new Error(); await navigator.clipboard.writeText(value); }
    catch (_) { const area = document.createElement('textarea'); area.value = value; document.body.append(area); area.select(); document.execCommand('copy'); area.remove(); }
  }
  function showPanel(rows, summary) {
    let panel = document.getElementById(PANEL_ID);
    if (!panel) {
      orderWindow?.dispose();
      orderWindow = null;
      panel = document.createElement('div');
      panel.id = PANEL_ID;
      document.body.append(panel);
    }
    if (!orderWindow) {
      Object.assign(panel.style, { position: 'fixed', top: '60px', right: '18px', boxSizing: 'border-box', width: 'min(1160px,94vw)', maxHeight: '82vh', overflow: 'auto', zIndex: 999999, background: '#fff', color: '#111', padding: '14px', border: '1px solid #aaa', borderRadius: '8px', font: '13px Arial,sans-serif' });
      orderWindow = floatingPanel(panel, document.body, () => t('title'), { right: '18px', top: '18px' }, null, locale);
    }
    const selected = new Set(rows.map(row => row.tracking));
    const make = (tag, value) => { const e = document.createElement(tag); if (value !== undefined) e.textContent = value; return e; };
    let query = '', platform = '', book;
    const render = () => {
      if (!panel.isConnected) { refreshPanel = null; return; }
      const search = text(query).toUpperCase();
      const visible = rows.filter(row => !search || `${row.tracking} ${row.orders.join(' ')} ${itemsSummary(row.items)} ${(row.items || []).map(i => i.name).join(' ')}`.toUpperCase().includes(search));
      const saved = loadSubmissionState();
      const rowViews = new Map();
      const shown = () => visible.filter(row => !rowViews.get(row)?.hidden);
      const selectedRows = () => shown().filter(row => selected.has(row.tracking));
      const withMarks = fn => {
        const marks = loadSubmissionState();
        if (!marks) return window.alert(t('marksError'));
        return fn(selectedRows().map(row => ({ ...row, submissionState: submissionCode(marks, row.tracking) })));
      };
      const focusedFilter = !!document.activeElement && panel.querySelector('[data-role="filter"]') === document.activeElement;
      const caret = focusedFilter ? document.activeElement.selectionStart : null;
      const guideOpen = panel.querySelector('[data-guide]')?.open;
      const moreOpen = panel.querySelector('[data-tools]')?.open;
      panel.replaceChildren(); panel.lang = locale();
      const style = make('style');
      style.textContent = `
        #${PANEL_ID} {container-type:inline-size;box-shadow:0 10px 38px #123b4933;line-height:1.5}
        #${PANEL_ID}[hidden],#${PANEL_ID} [hidden] {display:none!important}
        #${PANEL_ID} summary {cursor:pointer;color:#12504d;font-weight:500}
        #${PANEL_ID} :is(input:not([type=checkbox]),button,select) {max-width:100%;border:1px solid #c5d5d7;
          padding:5px 8px;border-radius:7px;font:inherit;background:white;color:#144b48}
        #${PANEL_ID} :is(button,select) {cursor:pointer}
        #${PANEL_ID} :is(button,select):disabled {opacity:.6;cursor:default}
        #${PANEL_ID} :is(summary,button):hover {background:#edf6f5}
        #${PANEL_ID} [data-role=filter] {flex:1 1 200px;min-width:100px}
        #${PANEL_ID} :is(th,td) {padding:7px 4px;text-align:start;vertical-align:top}
        #${PANEL_ID} :is(th,td):nth-child(2) {font-variant-numeric:tabular-nums;font-weight:600}
        #${PANEL_ID} td small {display:block;line-height:1.5;margin-top:3px}
        #${PANEL_ID} [data-guide] {padding:4px 0}
        #${PANEL_ID} [data-tools] > div {display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:5px 0}
        @container (max-width:1059px) {
          #${PANEL_ID} table {display:block;min-width:0!important;width:100%}
          #${PANEL_ID} :is(thead,tbody) {display:block}
          #${PANEL_ID} tr:not([hidden]) {display:grid;grid-template-columns:24px minmax(0,1fr);padding:7px 0;
            align-items:center;row-gap:4px}
          #${PANEL_ID} th:not(:first-child):not(:nth-child(2)) {display:none}
          #${PANEL_ID} :is(th,td) {padding:2px 0;line-height:1.5;overflow-wrap:anywhere}
          #${PANEL_ID} td:nth-child(2) {color:#12504d;font-size:15px}
          #${PANEL_ID} td[data-label] {grid-column:1/-1;padding-inline-start:100px;position:relative;min-height:20px}
          #${PANEL_ID} td[data-label]::before {content:attr(data-label);position:absolute;left:0;width:92px;color:#536d70;font-size:12px}
          #${PANEL_ID} td:nth-child(6) {min-height:35px}
          #${PANEL_ID} td br {display:none}
          #${PANEL_ID} td button {margin-inline-start:5px}
          #${PANEL_ID} td small {display:inline;margin-inline-start:4px}
          #${PANEL_ID} td:nth-child(4) small {display:block;margin-inline-start:0}
        }`;
      panel.append(style);
      const header = make('div'); Object.assign(header.style, { display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' });
      const languageLabel = make('label', t('language') + ' '), languages = make('select'); languages.setAttribute('aria-label', t('language'));
      for (const [value, label] of [['system', t('system')], ['zh-CN', '简体中文'], ['zh-TW', '繁體中文'], ['en', 'English']]) {
        const option = make('option', label); option.value = value; option.selected = languagePreference === value; languages.append(option);
      }
      languages.onchange = () => setLanguage(languages.value); languageLabel.append(languages);
      const close = make('button', t('close')); close.onclick = () => {
        orderWindow.dispose(); orderWindow = refreshPanel = null; panel.remove();
      };
      const refresh = make('button', t('refresh'));
      refresh.id = 'amazon-tracking-assistant-refresh';
      refresh.disabled = extractionState === 'extracting';
      refresh.onclick = () => runExtraction(true);
      header.append(make('strong', `${t('title')} ${SCRIPT_VERSION}`));
      const extra = make('details'), extraButtons = make('div');
      extra.dataset.tools = '';
      extra.open = !!moreOpen;
      extra.append(make('summary', t('more')), extraButtons);
      extraButtons.append(languageLabel, refresh);
      if (summary.previous) {
        const previous = make('button', t('previous'));
        previous.onclick = async () => {
          if (summary.previous.key !== await amazonScope(amazonLinks())) return;
          showPanel(summary.previous.rows, { ...summary.previous.summary, reused: true });
        };
        extraButtons.append(previous);
      }
      header.append(close); panel.append(header);
      orderWindow.bind(header, header.querySelector('strong'), close);
      panel.append(make('div', t('overview', { total: summary.candidateLinks, visited: summary.visited, count: rows.length, errors: summary.errors.length })));
      if (summary.at) panel.append(make('small', t(summary.reused ? 'reused' : 'captured', {
        time: new Date(summary.at).toLocaleTimeString(locale(), { hour12: false })
      })));
      if (summary.stopped) {
        const stop = make('p', t(summary.cancelled ? 'cancelled' : 'stopped', { count: rows.length, remaining: summary.remaining }));
        stop.setAttribute('role', 'alert');
        panel.append(stop);
      }
      const labels = MESSAGES[locale()].trackingLabels;
      const guide = make('details');
      guide.dataset.guide = '';
      guide.open = !!guideOpen;
      const warning = make('p', t('warning')); warning.style.color = '#8a4b00';
      guide.append(make('summary', t('guide')), make('small', labels.receipt + ' · ' + receiverWords().hint),
        warning, make('p', t('groupingHelp')), make('p', t('amountHelp')));
      const controls = make('div'); Object.assign(controls.style, { display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' });
      const filter = make('input'); filter.dataset.role = 'filter'; filter.placeholder = t('filter'); filter.setAttribute('aria-label', t('filter')); filter.value = query;
      filter.oninput = event => {
        if (event?.isComposing) return;
        query = filter.value;
        render();
      };
      filter.oncompositionend = () => filter.oninput();
      const feedback = make('small', saved ? '' : t('marksError'));
      feedback.setAttribute('role', 'status');
      const copyNumbers = make('button', t('copyNumbers'));
      copyNumbers.onclick = () => withMarks(list => {
        const ids = list.filter(row => row.submissionState === 'pending' && !row.associationHold).map(row => row.tracking);
        const count = list.length - ids.length;
        feedback.textContent = count ? t('excluded', { count }) : '';
        if (!ids.length) return window.alert(feedback.textContent || t('routingEmpty'));
        return copy(ids.join('\n'));
      });
      const copyTable = make('button', t('copyTable')); copyTable.onclick = () => withMarks(list => copy(tsvContent(list)));
      const exportCsv = make('button', t('csv')); exportCsv.onclick = () => withMarks(downloadCsv);
      const routing = make('button', t('routing'));
      routing.onclick = event => {
        if (event.isTrusted) downloadRouting(selectedRows());
      };
      const diagnostic = make('button', t('diagnostic'));
      diagnostic.onclick = () => copy([
        `Amazon Tracking Assistant ${SCRIPT_VERSION}`,
        `${t('diagPath')}: ${location.pathname}`,
        `${t('diagCards')}: ${summary.orderCards}`, `${t('diagLinks')}: ${summary.candidateLinks}`,
        `${t('diagVisited')}: ${summary.visited}`, `${t('diagFound')}: ${rows.length}`,
        `${t('diagMissing')}: ${summary.missingTrackingField}`, `${t('diagErrors')}: ${summary.errors.length}`, t('diagPolicy'),
        'Item structure (no names, URLs, order IDs or tracking numbers):', JSON.stringify(summary.diagnostics)
      ].join('\n'));
      controls.style.marginTop = '9px';
      extraButtons.append(copyTable, exportCsv, diagnostic);
      controls.append(filter, copyNumbers, routing);
      panel.append(controls, feedback);
      const table = make('table'); Object.assign(table.style, { width: '100%', minWidth: '1060px', borderCollapse: 'collapse', textAlign: 'left' });
      const head = make('thead'), headRow = make('tr'), all = make('input'); all.type = 'checkbox'; all.setAttribute('aria-label', t('selectAll'));
      const updateSelected = () => {
        const current = shown();
        all.checked = current.length > 0 && current.every(row => selected.has(row.tracking));
        all.indeterminate = current.some(row => selected.has(row.tracking)) && !all.checked;
      };
      all.onchange = () => {
        for (const row of shown()) {
          if (all.checked) selected.add(row.tracking);
          else selected.delete(row.tracking);
          rowViews.get(row).querySelector('input').checked = all.checked;
        }
        updateSelected();
      };
      const allCell = make('th'); allCell.append(all); headRow.append(allCell);
      ['tracking', 'receiver', 'orders', 'items', 'amount', 'orderState', 'submission'].forEach(key =>
        headRow.append(make('th', key === 'receiver' ? receiverWords().title : t(key))));
      head.append(headRow); table.append(head);
      const byOrder = receiverIndex(rows), known = receiverRules();
      const actions = parcelTools(controls, known, {
        selected: number => selected.has(number), filter: platform,
        changed(value) { platform = value; copyNumbers.hidden = !!value; updateSelected(); },
      });
      const options = make('div');
      Object.assign(options.style, { display: 'flex', gap: '6px 15px', alignItems: 'baseline', flexWrap: 'wrap' });
      if (book?.open) options.append(book);
      else book = amazonBookSection(options);
      options.append(guide, extra);
      panel.append(options);
      const body = make('tbody');
      for (const row of visible) {
        const tr = make('tr'); tr.style.borderTop = '1px solid #ddd';
        const checkbox = make('input'); checkbox.type = 'checkbox'; checkbox.checked = selected.has(row.tracking); checkbox.setAttribute('aria-label', t('selectRow', { tracking: row.tracking }));
        checkbox.onchange = () => { checkbox.checked ? selected.add(row.tracking) : selected.delete(row.tracking); updateSelected(); };
        const choice = make('td'); choice.append(checkbox);
        const itemsCell = make('td', itemsSummary(row.items, 4));
        if (row.items?.length) {
          const details = make('details'); details.append(make('summary', t('details')));
          for (const item of row.items) details.append(make('div', `${item.name || t('unknown')} ×${item.quantity ?? '?'}${item.price === null ? '' : ' · ' + money(item.price)}`));
          itemsCell.append(details);
        }
        if (row.itemConflict) itemsCell.append(make('p', t('partial')));
        const orderCell = make('td', row.orders.join(', ') || t('notFound'));
        const progress = make('small');
        renderTrackingLines(progress, progressText(row.progress || { order: 'unconfirmed' }, labels, null, row.detail));
        progress.style.display = 'block';
        orderCell.append(progress);
        const recipient = make('td');
        rowViews.set(row, tr);
        actions.add(tr, recipient, { ...row, destination: receiverForRow(row, byOrder) });
        tr.append(choice, make('td', row.tracking), recipient, orderCell, itemsCell, make('td', row.state === '已确认' ? money(row.amount) : t('unknown')));
        const confidence = make('td', stateLabel(row.orderConfidence)); if (row.orderConfidence === '待复核') confidence.style.color = '#8a4b00'; tr.append(confidence);
        const status = submissionCode(saved, row.tracking), statusCell = make('td'); statusCell.append(make('span', stateLabel(status)), make('br'));
        const mark = make('button', t(status === 'submitted' ? 'markPending' : 'markSubmitted'));
        mark.disabled = !saved || !!row.associationHold;
        mark.onclick = () => { toggleSubmission(row.tracking, status); render(); };
        statusCell.append(mark); tr.append(statusCell);
        for (let column = 2; column < tr.children.length; column++)
          tr.children[column].dataset.label = headRow.children[column].textContent;
        body.append(tr);
      }
      table.append(body);
      const scroller = make('div');
      scroller.style.overflowX = 'auto';
      scroller.append(table);
      panel.append(scroller);
      actions.applyFilter();
      if (summary.errors.length) { const details = make('details'); details.append(make('summary', t('errors', { count: summary.errors.length }))); summary.errors.forEach(error => details.append(make('div', error))); panel.append(details); }
      if (focusedFilter) { filter.focus(); if (caret !== null) filter.setSelectionRange(caret, caret); }
    };
    refreshPanel = render; render();
  }
  function updateButton() {
    for (const [suffix, key] of [['', extractionState], ['-precheck', 'precheck'], ['-latest', onTracker() ? 'checkCurrent' : 'checkTracking']]) {
      const entry = document.getElementById(BUTTON_ID + suffix);
      if (entry?.dataset.amazonTrackingVersion !== SCRIPT_VERSION) continue;
      entry.textContent = t(key) + (suffix ? '' : ' · ' + SCRIPT_VERSION);
      entry.title = t(key) + ' · Amazon ' + SCRIPT_VERSION;
      entry.disabled = extractionState === 'extracting';
    }
    const refresh = document.getElementById('amazon-tracking-assistant-refresh');
    if (refresh) refresh.disabled = extractionState === 'extracting';
    const stop = document.getElementById(BUTTON_ID + '-stop');
    if (stop?.dataset.amazonTrackingVersion === SCRIPT_VERSION) {
      stop.textContent = t('cancelRead');
      stop.hidden = extractionState !== 'extracting';
      stop.disabled = amazonStopped;
    }
  }
  function addButton() {
    if (!document.body) return;
    let mounted = false;
    function add(suffix, handler, style) {
      if (document.getElementById(BUTTON_ID + suffix)) return;
      const button = document.createElement('button');
      button.id = BUTTON_ID + suffix;
      button.type = 'button';
      button.dataset.amazonTrackingVersion = SCRIPT_VERSION;
      button.onclick = handler;
      Object.assign(button.style, { position: 'fixed', bottom: '18px', zIndex: 999999, padding: '11px 14px',
        background: '#fff', border: '1px solid #1768ac', color: '#125b95', borderRadius: '8px', cursor: 'pointer' }, style);
      document.body.append(button);
      mounted = true;
    }
    add('', () => document.getElementById(PANEL_ID)?.hidden && orderWindow?.suspended()
      ? orderWindow.restore() : runExtraction(), { right: '18px', background: '#1768ac', color: '#fff' });
    if (/\/(?:order-history|your-orders)(?:\/?$|\/orders(?:\/|$))/i.test(location.pathname)) {
      add('-precheck', checkRecent, { left: '18px' });
      add('-latest', checkTracking, { left: '18px', bottom: '74px' });
    } else if (onTracker()) add('-latest', checkTracking, { left: '18px' });
    add('-stop', () => { stopAmazon(); updateButton(); }, { left: '18px', bottom: '130px', zIndex: 1000000 });
    // Updating text also triggers the observer. Only redraw after a real mount.
    if (mounted) updateButton();
  }
  window.addEventListener('languagechange', () => { if (languagePreference === 'system') { updateButton(); if (refreshPanel) refreshPanel(); } });
  window.addEventListener(receiverChanged, refreshReceivers);
  window.addEventListener('storage', event => {
    if (event.key === null || event.key?.startsWith(receiverPrefix)) refreshReceivers();
    if (event.key === STORAGE_KEY || event.key === null) {
      dismissLatest?.();
      if (refreshPanel) refreshPanel();
    }
  });
  for (const event of ['focus', 'popstate', 'hashchange']) window.addEventListener(event, () => checkVisibleBatch?.());
  window.addEventListener('pagehide', () => {
    dismissLatest?.();
    stopAmazon(false);
    amazonReads.delete(document);
    previewCache.delete(document);
    trackingChecks.delete(document);
    amazonPageRevision++;
    orderWindow?.dispose();
    orderWindow = refreshPanel = null;
    document.getElementById(PANEL_ID)?.remove();
  });
  addButton();
  new MutationObserver(addButton).observe(document.documentElement, { childList: true, subtree: true });
})();
