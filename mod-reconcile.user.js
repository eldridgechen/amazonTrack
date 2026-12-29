// ==UserScript==
// @name         MOD 对账助手 · Amazon 多账号
// @name:zh      AmazonTrack 包裹与对账助手
// @name:zh-CN   AmazonTrack 包裹与对账助手
// @name:zh-TW   AmazonTrack 包裹與對帳助手
// @name:en      AmazonTrack Package & Reconciliation Assistant
// @namespace    https://github.com/eldridgechen/amazonTrack/mod
// @version      1.3.16
// @description  AmazonTrack 包裹与对账助手。核对 Amazon 物流，导出至本机工作台按地址分流，在 MOD 核对收货。
// @match        https://www.amazon.com/your-orders/*
// @match        https://www.amazon.com/gp/css/order-history*
// @match        https://www.amazon.com/gp/your-account/order-history*
// @match        https://www.amazon.com/progress-tracker/*
// @match        https://www.amazon.com/gp/progress-tracker/*
// @match        https://www.maxoutdeals.com/p/*
// @exclude      https://www.maxoutdeals.com/p/home/*
// @grant        GM_getValue
// @grant        GM_setValue
// @noframes
// @run-at       document-idle
// ==/UserScript==

(() => {
  'use strict';
  // Standalone Amazon parser. No shared UI, state or runtime dependency.
  const ORDER_RE = /\b\d{3}-\d{7}-\d{7}\b/g;

  const text = (value) =>
    String(value || '')
      .replace(/\s+/g, ' ')
      .trim();
  const unique = (values) => [...new Set(values.filter(Boolean))];
  const orderIds = (value) => unique(String(value || '').match(ORDER_RE) || []);
  const pendingStates = new Set([undefined, 'pending', '待报单', '待報單', 'Pending submission']);
  const submissionHold = row => !!(row.sourceSubmitted || row.submitted || !pendingStates.has(row.submissionState));

  const carrierPattern = /1Z[A-Z0-9]{16}|TBA\d{12}(?:SEE)?|\d{22}/.source;
  const carrierId = new RegExp('^(?:' + carrierPattern + ')$');
  const carrierPair = new RegExp('^(' + carrierPattern + ')(' + carrierPattern + ')$');
  function normalizeTracking(value) {
    let id = String(value || '').trim().toUpperCase();
    // The MOD table uses a standalone placeholder between independent values.
    if (/\s---\s/.test(id)) return '';
    // Only normalize a complete known carrier number. Never fuse columns or two IDs.
    if (id.length <= 54 && /^[A-Z0-9].*[A-Z0-9]$/.test(id)) {
      const compact = id.replace(/[- \u00a0\u2009\u202f\u2010-\u2014]/g, '');
      if (carrierPair.test(compact)) return '';
      if (id !== compact && carrierId.test(compact)) {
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
    try {
      return new URL(value, location.href);
    } catch (_) {
      return null;
    }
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
    return (
      /progress-tracker|track_package|\/track(?:ing)?(?:[/?_-]|$)/i.test(path) ||
      /^(?:track (?:your )?(?:package|shipment|order)|追踪包裹|追蹤包裹)$/i.test(text(label)) ||
      /^track (?:your )?(?:package|shipment|order)$/i.test(text(link.innerText))
    );
  }

  const legacyCard = '[data-order-id], .yohtmlc-order-card, .a-box-group';
  function findOrderCards() {
    const cards = [...document.querySelectorAll(legacyCard)];
    // Some lists expose only .order-card. Never broaden an existing card's scope.
    for (const card of document.querySelectorAll('.order-card')) {
      if (!card.closest(legacyCard) && !card.querySelector(legacyCard) &&
          card.querySelector('.order-header') && card.querySelector('.delivery-box')) cards.push(card);
    }
    return cards.filter((card) => !cards.some((parent) => parent !== card && parent.contains(card)));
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
        if (!seen.has(key)) seen.set(key, { url, fallbackOrder });
        else if (seen.get(key).fallbackOrder !== fallbackOrder) seen.get(key).fallbackOrder = '';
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
    return explicit.length
      ? { ids: explicit, confidence: '已确认' }
      : {
          ids: fallbackOrder ? [fallbackOrder] : [],
          confidence: '待复核',
        };
  }

  function asinFromElement(element) {
    if (!element) return '';
    const link = element.matches?.('a[href]')
      ? element
      : element.querySelector?.('a[href*="/dp/"],a[href*="/gp/product/"]');
    const direct = element.getAttribute?.('data-asin');
    if (/^[A-Z0-9]{10}$/i.test(direct || '')) return direct.toUpperCase();
    const source = `${link?.href || ''}`;
    return (
      (source.match(/(?:\/dp\/|\/gp\/product\/|data-asin[=:/]?)([A-Z0-9]{10})/i) || [])[1]?.toUpperCase() ||
      ''
    );
  }

  function imageKey(image) {
    const source = image?.currentSrc || image?.src || '';
    return (source.match(/\/images\/I\/([^._/]+)/i) || [])[1]?.toLowerCase() || '';
  }

  function validItemName(value) {
    const name = text(value);
    return name &&
      !/^\d+$/.test(name) &&
      !/^[A-Z0-9]{10}$/i.test(name) &&
      !/^(?:qty|quantity|数量|數量)\s*[:：]?\s*\d+$/i.test(name) &&
      !/^(?:Climate Pledge Friendly|product image|商品图片)$/i.test(name)
      ? name
      : '';
  }
  function itemName(image, container) {
    const link = image.closest('a[href*="/dp/"],a[href*="/gp/product/"]');
    // Image-link text can be only a quantity badge or an ASIN. Prefer descriptive attributes.
    return (
      [
        image.getAttribute('alt'),
        image.getAttribute('title'),
        link?.getAttribute('title'),
        link?.getAttribute('aria-label'),
        link?.textContent,
      ]
        .map(validItemName)
        .find(Boolean) || ''
    );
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
    const isPackageTile =
      tile?.tagName === 'LI' &&
      tile.parentElement?.tagName === 'OL' &&
      tile.querySelectorAll(PRODUCT_LINK).length === 1;
    const label = text((isPackageTile ? tile : link)?.textContent);
    if (/^[1-9]\d{0,2}$/.test(label)) return Number(label);
    if (isPackageTile && !label) return 1;
    return null;
  }
  function readItems(scope, orderId) {
    const found = [],
      seen = new Map();
    for (const image of scope.querySelectorAll('img')) {
      // Product images must be inside their own Amazon product link. This excludes badges,
      // recommendation art and other decorative images from the package card.
      const productLink = image.closest('a[href*="/dp/"],a[href*="/gp/product/"]');
      if (!productLink) continue;
      const container =
        productLink.closest('[data-asin], li, .a-box, .a-section') || productLink.parentElement;
      const key = imageKey(image),
        asin = asinFromElement(productLink);
      if (!asin && !productLink) continue;
      const identity = asin ? `asin:${asin}` : `image:${key}`;
      // Repeated thumbnails in one item container do not represent extra units.
      const containers = seen.get(identity) || new Set();
      if (containers.has(container)) continue;
      containers.add(container);
      seen.set(identity, containers);
      found.push({
        asin,
        key,
        identity,
        name: itemName(image, container),
        quantity: thumbnailQuantity(productLink, container),
        price: orderId ? amountFromItem(container) : null,
        orderId,
      });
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

  function amountFromItem(container) {
    // Explicit USD item UNIT price only. Never use tax, shipping or order totals.
    const value = text(container?.textContent);
    const match = value.match(
      /(?:^|[^a-z])(?:item\s*price|price)\s*:?\s*(?:US\$|USD\s*\$?|\$)\s*([\d,]+\.\d{2})(?!\d)/i,
    );
    if (!match || /(?:CAD|AUD|NZD|HKD|CNY|EUR|GBP)\s*\$/i.test(value)) return null;
    const cents = Number(match[1].replace(/[, .]/g, ''));
    return Number.isSafeInteger(cents) ? cents / 100 : null;
  }
  function orderItems(doc, orderId) {
    const result = [],
      seen = new Set();
    for (const link of doc.querySelectorAll(PRODUCT_LINK)) {
      const image = link.querySelector('img'),
        asin = asinFromElement(link);
      if (!image || !asin) continue;
      // Find the smallest single-product purchase row. Stop before shipment/order totals,
      // another thumbnail or recommendation blocks; title links alone are not extra items.
      for (let row = link.parentElement; row && row !== doc.body; row = row.parentElement) {
        const value = text(row.textContent);
        const imageLinks = [...row.querySelectorAll(PRODUCT_LINK)].filter((a) => a.querySelector('img'));
        if (
          imageLinks.length !== 1 ||
          /(?:subtotal|grand total|order summary|shipping\s*&\s*handling)/i.test(value)
        )
          break;
        if (!/(?:sold by|return window|退货|銷售方|销售方)/i.test(value)) continue;
        const titles = [...row.querySelectorAll(PRODUCT_LINK)]
          .filter((a) => asinFromElement(a) === asin)
          .map((a) => validItemName(a.textContent))
          .filter(Boolean);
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
        let quantity = badge
          ? Number(text(badge.textContent))
          : (itemQuantity(row) ?? thumbnailQuantity(link, link.parentElement));
        // Quantity may be beside the anchor, in the image-only column. Do not inspect
        // number spans from the text/price column or infer quantity from the order total.
        for (
          let column = link.parentElement;
          quantity === null && column && column !== row;
          column = column.parentElement
        ) {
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

  function reconcileItems(packageProductList, products) {
    let cents = 0,
      complete = packageProductList.length > 0;
    const used = new Map();
    const items = packageProductList.map((pkg) => {
      const candidates = products.filter(
        (p) => (pkg.asin && p.asin === pkg.asin) || (!pkg.asin && pkg.key && p.key === pkg.key),
      );
      // The same ASIN can occur in several constituent orders. Equal unit prices may be
      // pooled; differing prices must remain unresolved, never averaged or picked first.
      const priceSet = new Set(candidates.map((p) => p.price));
      const product = candidates.length && priceSet.size === 1 ? candidates[0] : null;
      const titles = unique(candidates.map((p) => p.name));
      const item = { ...pkg, name: pkg.name || (titles.length === 1 ? titles[0] : ''), price: null };
      const validQty = Number.isSafeInteger(pkg.quantity) && pkg.quantity > 0;
      const identity = pkg.asin ? `asin:${pkg.asin}` : `image:${pkg.key}`;
      const consumed = (used.get(identity) || 0) + (validQty ? pkg.quantity : 0);
      used.set(identity, consumed);
      const available = candidates.reduce(
        (sum, p) => sum + (Number.isSafeInteger(p.quantity) && p.quantity > 0 ? p.quantity : NaN),
        0,
      );
      if (
        !product ||
        !validQty ||
        !Number.isSafeInteger(available) ||
        consumed > available ||
        !Number.isFinite(product.price) ||
        product.price < 0
      )
        complete = false;
      else {
        item.price = product.price;
        cents += Math.round(product.price * 100) * pkg.quantity;
      }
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
      orders ? [packageCountMatches(document, orders.size), trackingFromDeliveryCard(document),
        [...orders], packageItems(document)] : null,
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
  async function resolveAmount(doc, orderCache = new Map(), guard) {
    const packages = packageItems(doc),
      products = [];
    const orderDiagnostics = [];
    let failed = false;
    for (const [id, url] of packageOrderLinks(doc)) {
      try {
        if (!orderCache.has(id)) {
          const orderDoc = await fetchDocument(url, guard, undefined, id);
          const parsed = orderItems(orderDoc, id);
          const productImageLinks = [...orderDoc.querySelectorAll(PRODUCT_LINK)].filter((a) =>
            a.querySelector('img'),
          ).length;
          orderCache.set(id, { parsed, productImageLinks, destination: shippingAddress(orderDoc) });
        }
        if (orderCache.get(id).failure) throw orderCache.get(id).failure;
        const { parsed, productImageLinks } = orderCache.get(id);
        products.push(...parsed);
        orderDiagnostics.push({
          itemCount: parsed.length,
          items: parsed.map((p) => ({
            hasName: !!p.name,
            quantity: p.quantity,
            hasPrice: Number.isFinite(p.price),
          })),
          productImageLinks,
        });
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

  // Shared validation and offline package merging. All monetary values are integer cents.
  const fail = (msg) => {
    throw new Error(msg);
  };
  const positive = (n) => Number.isSafeInteger(n) && n > 0;
  const validTrack = (s) => /^[A-Z0-9-]{8,50}$/.test(s) && /\d/.test(s);
  const fmt = (n) => (n == null ? '待识别' : '$' + (n / 100).toFixed(2));
  const sum = (rows, key) => rows.reduce((a, r) => a + r[key], 0);
  const validAlias = (s) => typeof s === 'string' && /^[\p{L}\p{N}_.-]{1,32}$/u.test(s);
  const keyOf = (p) => [p.source, p.tracking].join('/');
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

  const modBookKey = 'amazontrack-mod-warehouse-v1';
  const modBook = {
    fixed: true,
    hint: '所选地址只用于 Amazon 分流提示。不会改动 Locations 快照、收货或报单。',
    read() {
      const rows = GM_getValue(modBookKey, []) ?? [];
      if (!Array.isArray(rows) || rows.some(r => r?.site !== 'MOD' ||
          !r.address || receiverAddress(r.address)?.full !== r.address)) throw Error();
      return rows;
    },
    entry: address => ({ address, site: 'MOD' }),
    save: rows => GM_setValue(modBookKey, rows),
  };
  function modAddresses(locations) {
    const rows = Array.isArray(locations) ? locations : [];
    return unique([...rows.map(r => receiverAddress(r?.key)?.full), ...modBook.read().map(r => r.address)]);
  }
  function receiverRules(locations) {
    const known = new Map();
    let addresses;
    try { addresses = modAddresses(locations); }
    catch (_) { return { warehouses: known, digests: new Map(), unavailable: true }; }
    for (const value of addresses) {
      const a = receiverAddress(value);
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
      if (!id || known.unavailable) throw Error();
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
  function showWarehouseBook(box, store = amazonBook, source, message = '', readPage = false) {
    const words = receiverWords();
    box.replaceChildren();
    let rows;
    try { rows = store.read(); } catch (_) { box.textContent = words.unavailable; return; }
    const name = row => row.address || bookNumber(row);
    const status = platformNode(box, 'div', message);
    status.setAttribute('role', 'status');
    platformNode(box, 'small', store.hint || words.rules);
    const edit = platformNode(box, 'div');
    const site = platformSelect(edit, words.title, 'MOD');
    site.hidden = !!store.fixed;
    const input = platformNode(edit, 'textarea');
    input.placeholder = words.paste;
    input.setAttribute('aria-label', words.paste);
    input.rows = 3;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.maxLength = 100000;
    Object.assign(input.style, { display: 'block', width: '100%', boxSizing: 'border-box', margin: '5px 0', font: 'inherit' });
    const options = platformNode(edit, 'div');
    let editing = null, picks = [], snapshot;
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
    const refresh = () => showWarehouseBook(box, store, source);
    function save(next) {
      // A stale editor must never overwrite another tab's results.
      if (JSON.stringify(store.read()) !== JSON.stringify(rows)) { status.textContent = words.stale; return; }
      store.save(next);
      if (JSON.stringify(store.read()) !== JSON.stringify(next)) throw Error();
      showWarehouseBook(box, store, source, words.saved);
    }
    function preview(values, original) {
      snapshot = original;
      options.replaceChildren();
      status.textContent = values.length ? words.reviewBook : words.invalid;
      picks = values.map(value => {
        const line = platformNode(options, 'label');
        line.style.display = 'block';
        const check = platformNode(line, 'input');
        check.type = 'checkbox';
        check.checked = values.length === 1 && !original;
        line.append(' ' + value);
        return { check, value };
      });
    }
    input.oninput = () => { picks = []; snapshot = null; options.replaceChildren(); };
    function readSource() {
      try {
        const values = source.read();
        input.value = '';
        site.value = 'MOD';
        preview(values, JSON.stringify(values));
        if (!values.length) status.textContent = source.empty;
      } catch (error) { status.textContent = error.message || words.unavailable; }
    }
    button(edit, source.title, readSource);
    if (readPage) readSource();
    button(edit, words.select, () => preview(warehouseCandidates(input.value)));
    button(edit, words.save, async () => {
      if (input.value.trim() && !picks.length) { preview(warehouseCandidates(input.value)); return; }
      const values = picks.filter(p => p.check.checked).map(p => p.value);
      const platform = site.value;
      if (!receiverSites.includes(platform) || (store.fixed && platform !== 'MOD')) throw Error();
      if ((!values.length && (!editing || picks.length)) || (editing && values.length > 1)) {
        status.textContent = words.pick;
        return;
      }
      const row = editing;
      const changes = values.length ? await Promise.all(values.map(v => store.entry(v, platform))) : [{ ...row, site: platform }];
      const next = rows.filter(r => r !== row);
      const fresh = changes.filter(r => !next.some(w => w.site === r.site &&
        (w.address ? w.address === r.address : w.full === r.full)));
      if (!fresh.length) { status.textContent = words.duplicate; return; }
      if (!window.confirm((row ? words.replace + ' ' + name(row) : words.reviewBook) + '\n' + platform + '\n' +
          fresh.map(name).join('\n'))) return;
      if (snapshot && JSON.stringify(source.read()) !== snapshot) { status.textContent = words.stale; return; }
      save([...next, ...fresh]);
    });
    button(edit, words.cancel, refresh);
    for (const row of rows) {
      const line = platformNode(box, 'div', row.site + ' · ' + name(row) + ' ');
      button(line, words.edit, () => {
        editing = row;
        site.value = row.site;
        input.value = row.address || '';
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

  const receiverWords = () => receiverCopy['zh-CN'];
  const receiverPanels = () => [panel];
  async function receiverContext(rows) {
    const db = load(), source = alias.value.trim();
    const orders = await receiverOrders(rows, source);
    const packs = source && source === GM_getValue('mod-source', '') ? db.packs.map(p =>
      p.source === source ? p : { tracking: p.tracking, associationHold: true }) : [];
    if (source !== alias.value.trim()) throw new AmazonReadStop();
    return { orders, packs, known: receiverRules(db.locations) };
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

  function holdLabel(held, id, labels) {
    if (!held) return labels.unknown;
    if (held.exact.has(id)) return labels.held;
    return held.wrapped.has(id) ? labels.wrapped : labels.pending;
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
        holdLabel(held, tracking, labels));
    }
    const destination = receiverDestination([result], context.orders, context.packs);
    const group = [order, trackerGroup(url)];
    lines.push({ line: lines.pop(), destination, tracking, orders: ids, group, groupHints: [group],
      review: detail?.conflict || conflictingProgress(progress, detail?.stage) });
    return { lines, known: context.known };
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
      const state = holdLabel(held, number, labels);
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
  function mergeAddress(a, b) {
    if (a && b && a !== b) {
      const destination = compatibleDestination([a, b]);
      if (!destination) fail('同一记录收货地址冲突，原数据保留，请核实地址');
      return destination;
    }
    return a || b || '';
  }
  function route(row, locations = []) {
    const key = row.destination;
    if (!locations.length || !key || key !== addressKey(key)) return '地址待确认';
    if (locations.some((w) => w.key === key)) return '寄往 MOD';
    const stripUnit = (k) => k.replace(/ UNIT [A-Z0-9-]+ /, ' ');
    if (
      key.includes(' UNIT ') &&
      locations.some((w) => w.key.includes(' UNIT ') && stripUnit(w.key) === stripUnit(key))
    )
      return '与仓库不符';
    // Same building or postal area may use a unit, alias or a recipient-specific code.
    if (locations.some((w) => w.key.slice(-5) === key.slice(-5) || w.key.split(' ')[0] === key.split(' ')[0]))
      return '地址待确认';
    return '与仓库不符';
  }
  function locationHeader(raw) {
    const title = text(raw).toUpperCase();
    if (/^(?:STREET(?: ADDRESS)?|ADDRESS(?: LINE)? ?1)$/.test(title)) return 'ADDRESS';
    if (/^ADDRESS(?: LINE)? ?2$/.test(title)) return 'ADDRESS2';
    if (/^(?:APT\.?|SUITE|STE|UNIT)(?:\s*\/\s*(?:SUITE|UNIT|APT\.?))?$/.test(title)) return 'APT';
    if (/^(?:ZIP\s*CODE|POSTAL CODE)$/.test(title)) return 'ZIP';
    return title;
  }
  function locationAddress(r) {
    const apt = text(r.APT);
    const unit = !apt || /^N\/A$/i.test(apt) ? '' : /^(?:(?:APT|SUITE|STE|UNIT)\b|#)/i.test(apt) ? apt : 'UNIT ' + apt;
    return [r.ADDRESS, r.ADDRESS2, unit, r.CITY, r.STATE, r.ZIP, r.COUNTRY]
      .filter(v => v && !/^N\/A$/i.test(v)).join(' ');
  }
  function warehouse(r, id) {
    const key = addressKey(locationAddress(r));
    if (
      !key ||
      !r.CITY ||
      !r.ADDRESS ||
      !r.STATE ||
      !r.ZIP ||
      !/^(?:United States(?: of America)?|USA|US)$/i.test(r.COUNTRY)
    )
      fail('仓库地址不完整，请核对 Locations');
    return { id, key };
  }
  // A Deal or a partial Locations view can supply suggestions, never a
  // replacement for the complete, paginated Locations snapshot.
  function visibleModNode(node) {
    // Angular Material keeps inactive tabs laid out off screen.
    if (!node?.closest) return true;
    if (node.closest('md-tab-content:not(.md-active),[hidden],[inert],[aria-hidden="true"],.ng-hide') ||
        (node.getClientRects && !node.getClientRects().length)) return false;
    const style = getComputedStyle(node);
    return style.display !== 'none' && style.opacity !== '0' && !/^(?:hidden|collapse)$/.test(style.visibility);
  }
  function locationSuggestions() {
    const found = new Set();
    for (const table of document.querySelectorAll('table')) {
      if (!table.offsetWidth || !table.rows?.length || !visibleModNode(table)) continue;
      const titles = Array.from(table.rows[0].cells, c => locationHeader(c.innerText));
      const fields = ['ADDRESS', 'ADDRESS2', 'APT', 'CITY', 'STATE', 'ZIP', 'COUNTRY'];
      if (!titles.includes('ADDRESS') || fields.some(k => titles.indexOf(k) !== titles.lastIndexOf(k)) ||
          titles.some(k => /ADDRESS|SUITE|APT|UNIT|BLDG|BUILDING|FLOOR|ROOM/.test(k) && !fields.includes(k))) continue;
      for (const row of Array.from(table.rows).slice(1)) {
        if (row.cells.length !== titles.length || row.offsetWidth === 0) continue;
        const values = Object.fromEntries(fields.filter(k => titles.includes(k))
          .map(k => [k, text(row.cells[titles.indexOf(k)].innerText)]));
        if (values.COUNTRY && !/^(?:United States(?: of America)?|USA|US)$/i.test(values.COUNTRY)) continue;
        const address = receiverAddress(locationAddress(values));
        if (address) found.add(address.full);
      }
    }
    return [...found];
  }

  function cardWarehouses(card) {
    const contents = [...card.querySelectorAll('md-card-content')].filter(node =>
      node.closest('md-card') === card && visibleModNode(node));
    if (contents.length !== 1) return [];
    const content = contents[0];
    const headings = [...content.querySelectorAll('b,strong')].filter(node =>
      node.closest('md-card') === card && !node.closest('form,aside,dialog,md-dialog,[role="dialog"]') &&
      visibleModNode(node) && /^SHIP TO ADDRESS(?:ES)?\s*[:：]?$/i.test(text(node.innerText)));
    if (headings.length !== 1 || !headings[0].parentElement.matches('div')) return [];
    const result = [];
    for (let row = headings[0].nextElementSibling; row; row = row.nextElementSibling) {
      if (!visibleModNode(row)) continue;
      if (!row.matches('div') || row.querySelector('b,strong,form,input,textarea,select,md-card,aside,dialog')) break;
      const links = [...row.querySelectorAll('a')].filter(visibleModNode);
      const raw = links.length === 1 ? links[0].innerText : !row.childElementCount ? row.innerText : '';
      const address = receiverAddress(text(raw));
      if (!address) break;
      result.push(address.full);
    }
    return result;
  }

  function dealWarehouses(root) {
    const skip = 'script,style,template,noscript,input,textarea,select,[contenteditable],header,footer,nav,form,' +
      'aside,dialog,[role="dialog"],[role="form"],button,md-button,[role="navigation"],[role="complementary"],' +
      'md-tab-content:not(.md-active),[hidden],[inert],[aria-hidden="true"],.ng-hide';
    let content = '', section, finished = false;
    function visit(node) {
      if (finished || content.length > 100000) return;
      if (node.nodeType === 3) {
        content += node.data;
        return;
      }
      if (node.nodeType !== 1 || node.matches(skip) || /\b(?:recommendations?|related|profile|billing|account|personal address)\b/i
          .test([node.id, node.className, node.getAttribute('aria-label')].join(' ').replace(/[_-]/g, ' '))) return;
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.opacity === '0' || /^(?:hidden|collapse)$/.test(style.visibility)) return;
      const block = node.matches('br,p,div,li,tr,td,th,section,article,main,h1,h2,h3,h4,h5,h6,hr') ||
        /^(?:block|flex|grid|table-row|table-cell|list-item)$/.test(style.display);
      if (block) content += '\n';
      const start = content.length;
      for (const child of node.childNodes) visit(child);
      if (block) content += '\n';
      if (!section && /\bSHIP TO ADDRESS(?:ES)?(?:\s*[:：]|[ \t]*\r?\n)/i.test(content.slice(start)))
        section = node.closest('section,article,[role="region"]');
      if (section === node) finished = true;
    }
    visit(root);
    if (!/\bSHIP TO ADDRESS(?:ES)?(?:\s*[:：]|[ \t]*\r?\n)/i.test(content)) return [];
    return warehouseCandidates(content);
  }
  function currentWarehouses() {
    checkModRead();
    const detail = /^\/p\/it@deals\/_arg\/[^/]+(?:\/_version\/[\w.+=-]+)?\/?$/.test(location.pathname);
    if (detail || /^\/p\/it@deals(?:\/_fast\/\d+)?(?:\/_version\/[\w.+=-]+)?\/?$/.test(location.pathname)) {
      const selector = '.pf-deal-card md-card.pf-deal-surface';
      const cards = [...document.querySelectorAll((detail ? '' : 'md-tab-content.md-active ') + selector)]
        .filter(visibleModNode);
      if (cards.length) return unique(cards.flatMap(cardWarehouses));
      if (detail) {
        if (document.querySelector(selector)) return [];
        return dealWarehouses(document.querySelector('main,[role="main"]') || document.body);
      }
    }
    if (/^\/p\/it@(?:deals|locations|deals-locations)(?:\/|$)/.test(location.pathname))
      return locationSuggestions();
    return [];
  }

  function validatePack(p, pending = false) {
    if (
      !validAlias(p.source) ||
      (p.destination != null &&
        (typeof p.destination !== 'string' || addressKey(p.destination) !== p.destination)) ||
      (!pending && (!validTrack(p.tracking) || typeof p.tracking !== 'string')) ||
      !Array.isArray(p.orders) ||
      !p.orders.every((x) => typeof x === 'string' && /^\d{3}-\d{7}-\d{7}$/.test(x)) ||
      !Array.isArray(p.items) ||
      !p.items.length ||
      !p.items.every(
        (i) =>
          typeof i.name === 'string' &&
          typeof i.asin === 'string' &&
          /^(?:[A-Z0-9]{10})?$/.test(i.asin) &&
          (i.quantity === null || positive(i.quantity)) &&
          (i.price === null || (Number.isFinite(i.price) && i.price >= 0)),
      ) ||
      !(p.amount === null || (Number.isFinite(p.amount) && p.amount >= 0)) ||
      typeof p.review !== 'boolean'
    )
      fail('Amazon 文件字段无效，未合并');
    return p;
  }
  function signature(p) {
    return JSON.stringify(p.items.map((i) => [i.asin || i.name, i.quantity, i.price]).sort());
  }
  // Re-reading the same package may resolve previously ambiguous prices. Never
  // infer a price by order, position, title, or a partial sum of its products.
  function completePrices(partial, full) {
    if (partial.amount !== null || full.amount === null || full.review || !partial.orders.length ||
        unique(partial.orders).length !== partial.orders.length ||
        JSON.stringify([...partial.orders].sort()) !== JSON.stringify([...full.orders].sort()) ||
        partial.items.length !== full.items.length) return;
    const byAsin = new Map();
    let cents = 0;
    for (const item of full.items) {
      const price = Math.round(item.price * 100);
      if (!item.asin || !positive(item.quantity) || !Number.isSafeInteger(price) || price / 100 !== item.price ||
          (byAsin.has(item.asin) && byAsin.get(item.asin) !== item.price)) return;
      byAsin.set(item.asin, item.price);
      cents += price * item.quantity;
    }
    if (!Number.isSafeInteger(cents) || cents / 100 !== full.amount) return;
    const items = partial.items.map(item => ({ ...item, price: item.price ?? byAsin.get(item.asin) }));
    if (items.some(item => !item.asin || !positive(item.quantity)) || signature({ items }) !== signature(full)) return;
    return items;
  }
  function merge(old, incoming) {
    // Compare canonical IDs without rewriting saved identifiers or the address editor's keys.
    const result = old.slice(), slots = new Map();
    const identity = p => p.source + '/' + normalizeTracking(p.tracking);
    old.forEach((p, i) => {
      const id = identity(p);
      slots.set(id, slots.has(id) ? -1 : i);
    });
    for (const input of incoming) {
      const p = typeof input?.tracking === 'string'
        ? { ...input, tracking: normalizeTracking(input.tracking) } : input;
      validatePack(p);
      const id = identity(p), slot = slots.get(id) ?? result.length;
      if (slot < 0) fail('旧记录中存在同来源重复单号，已保留原数据，请核对');
      slots.set(id, slot);
      const q = result[slot];
      const hold = submissionHold(p) || (q && submissionHold(q));
      if (q && signature(q) !== signature(p)) {
        const destination = mergeAddress(q.destination, p.destination);
        const items = completePrices(q, p);
        if (items) result[slot] = { ...q, items, amount: p.amount, review: hold || p.review, destination };
        else if (!completePrices(p, q))
          fail(p.source + ' · ' + p.tracking + ' 明细冲突，保留原数据。请核实后再导入');
        else if (hold) result[slot] = { ...q, review: true };
        continue;
      }
      const uncovered = q && (
        (!q.destination && q.orders.some(id => !p.orders.includes(id))) ||
        (!p.destination && p.orders.some(id => !q.orders.includes(id)))
      );
      result[slot] = q
        ? {
            ...q,
            destination: uncovered ? '' : mergeAddress(q.destination, p.destination),
            orders: unique([...q.orders, ...p.orders]),
            // A repeated snapshot cannot disprove a previous submission hold.
            review: q.review || p.review || hold,
          }
        : hold ? { ...p, review: true } : p;
    }
    return result;
  }
  // Delivery groups on older order cards can outlive the Track package button.
  // Never synthesize a tracking number or add these rows to the warehouse ledger.
  function historyRows(source, errors) {
    const pending = [],
      cancelled = new Set(),
      occurrences = new Map();
    for (const box of document.querySelectorAll('.delivery-box')) {
      const status = text(box.querySelector('.yohtmlc-shipment-status-primaryText')?.innerText);
      const ids = orderIds(box.closest('.a-box-group')?.innerText);
      if (/^Cancel(?:l)?ed|已取消/i.test(status)) {
        if (ids.length === 1) cancelled.add(ids[0]);
        continue;
      }
      if (
        !/^(Delivered\b|已送达|已送達)/i.test(status) ||
        [...box.querySelectorAll('a[href]')].some(isTrackingLink)
      )
        continue;
      const titles = [...box.querySelectorAll('.yohtmlc-product-title a')];
      const items = [...box.querySelectorAll('.product-image')].map((img) => {
        const asin = asinFromElement(img);
        const title = titles.find((a) => asin && asinFromElement(a) === asin);
        const badge = img.querySelector('.product-image__qty');
        const n = badge ? Number(text(badge.innerText)) : 1;
        return { asin, name: text(title?.innerText), quantity: positive(n) ? n : null, price: null };
      });
      if (
        ids.length !== 1 ||
        !items.length ||
        items.length !== titles.length ||
        items.some((i) => !i.asin || !i.name)
      ) {
        errors.push('历史配送组信息不全，请复核 ' + (ids[0] || '订单号待识别'));
        continue;
      }
      const card = box.closest('.a-box-group');
      const row = {
        source,
        order: ids[0],
        status,
        items,
        destination:
          shippingAddress(box) ||
          (!card?.querySelector('.delivery-box .shipping-address,.delivery-box .ship-to-address')
            ? shippingAddress(card)
            : ''),
      };
      const key = pendingKey(row);
      row.copy = (occurrences.get(key) || 0) + 1;
      occurrences.set(key, row.copy);
      pending.push(row);
    }
    return { pending, cancelled: cancelled.size };
  }
  function pendingKey(r) {
    return JSON.stringify([r.source, r.order, r.status, signature(r)]);
  }
  function mergePending(old = [], incoming = []) {
    const index = new Map();
    for (const r of [...old, ...incoming]) {
      if (typeof r.status !== 'string' || !positive(r.copy) || !Array.isArray(r.items))
        fail('待补物流数据无效');
      validatePack(
        {
          source: r.source,
          destination: r.destination,
          orders: [r.order],
          items: r.items,
          amount: null,
          review: true,
        },
        true,
      );
      const key = pendingKey(r) + '/' + r.copy;
      index.set(key, { ...r, destination: mergeAddress(index.get(key)?.destination, r.destination) });
    }
    return [...index.values()];
  }
  function pendingCount(rows) {
    const items = rows.flatMap((r) => r.items);
    return (
      new Set(rows.map((r) => r.source + '/' + r.order)).size +
      ' 单 / ' +
      rows.length +
      ' 组 / ' +
      (items.every((i) => positive(i.quantity)) ? sum(items, 'quantity') + ' 件' : '件数待识别')
    );
  }
  function amazonPlan(source) {
    if (!validAlias(source)) fail('请使用 1–32 位字母、汉字、数字、点、横线或下划线作为来源别名');
    const guard = amazonGuard();
    const links = amazonLinks(), errors = [];
    if (amazonRestricted(document)) return { guard, links, pending: [], cancelled: 0, errors, restricted: true };
    if (links[0]?.current) return { guard, links, pending: [], cancelled: 0, errors };
    const { pending, cancelled } = historyRows(source, errors);
    if (!links.length && !pending.length && !cancelled && !errors.length)
      fail('未找到物流链接或历史配送记录，请等待订单加载完成');
    return { guard, links, pending, cancelled, errors };
  }

  async function extract(source, progress, plan = amazonPlan(source)) {
    const { links, pending, cancelled, errors, guard } = plan;
    const cache = new Map(), incoming = [];
    let stopped = !!plan.restricted, attempted = 0;
    for (const [j, link] of links.entries()) {
      if (stopped) break;
      try {
        guard();
        progress('读取当前页包裹 ' + (j + 1) + ' / ' + links.length);
        const doc = link.current ? document : await fetchDocument(link.url, guard, () => { attempted++; });
        if (link.current) attempted++;
        const tracking = trackingFromDeliveryCard(doc);
        if (!validTrack(tracking)) throw new AmazonPageError('未显示有效物流号，请在发货后重试');
        if (verifyPackageLink(doc, link)?.issue === 'mismatch')
          throw new AmazonPageError('订单关联待复核，已跳过此包裹，未读取订单详情。');
        const { items, amount, orderDiagnostics } = await resolveAmount(doc, cache, guard);
        guard();
        const order = packageOrders(doc, link.fallbackOrder);
        if (orderDiagnostics.some(item => !item.itemCount)) {
          const reason = orderDiagnostics.find(item => item.failed)?.reason || '缺少可读商品行';
          errors.push('#' + (j + 1) + ' 订单详情待核对 ' + reason + '，本次未保存，原记录保留。');
          continue;
        }
        const uncertain = orderDiagnostics.length > 0 && amount === null;
        if (uncertain) errors.push('#' + (j + 1) + ' 本次金额待识别，请核对商品、件数和单价。');
        incoming.push(
          validatePack({
            source,
            tracking,
            orders: order.ids,
            destination: packageAddress(doc, order.ids, cache),
            review: order.confidence !== '已确认' || uncertain,
            amount,
            items: items.map(({ asin, name, quantity, price }) => ({
              asin: asin || '',
              name,
              quantity: quantity ?? null,
              price,
            })),
          }),
        );
      } catch (error) {
        if (error instanceof AmazonReadStop) {
          stopped = true;
          break;
        }
        errors.push('#' + (j + 1) + ' ' + (error instanceof AmazonPageError ? error.message : '包裹读取或解析失败'));
      }
    }
    const remaining = links.length - attempted;
    if (stopped) errors.push(amazonStopped ? '已手动中止，未尝试 ' + remaining + ' 个物流页。' :
      '登录、人工验证、访问限制、读取中断或页面变化，已停止。未尝试 ' +
      remaining + ' 个物流页。请先到 Amazon 核查，再手动采集。');
    return { incoming: merge([], incoming), errors, pending, cancelled, stopped, remaining };
  }

  // Bind fields by rendered headers. Never consume a partial/changed page as an empty receipt.
  function cents(s) {
    if (!/^-?\$?(?:\d+|\d{1,3}(?:,\d{3})+)\.\d\d$/.test(s)) fail('金额待识别 ' + s);
    return Number(s.replace(/[$,.]/g, ''));
  }
  // Calendar days as printed by MOD. Do not shift them into the browser time zone.
  function modDay(value) {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/.exec(value);
    if (!m) return '';
    const iso = [m[3].length === 2 ? '20' + m[3] : m[3], m[1].padStart(2, '0'), m[2].padStart(2, '0')].join(
      '-',
    );
    const d = new Date(iso + 'T00:00:00Z');
    return Number.isFinite(+d) && d.toISOString().startsWith(iso) ? iso : '';
  }
  function parseHistory(raw, upc) {
    const name = text(raw.match(/\bITEM:\s*([^\r\n]+)/)?.[1]);
    const expected = raw.match(/\bRECEIPTS:\s*([\d,]+)/);
    if (!name || !expected || !/#\s+TYPE\s+DATE\s+COUNT\s+GROUP\s+EXPECT\s+AMOUNT/.test(raw))
      fail('履约历史表头不完整');
    const rows = [];
    for (const line of raw.split(/\r?\n/)) {
      if (!/^\s*\d+\s+(COMMIT|RECEIPT):/i.test(line)) continue;
      const cells = line.trim().split(/\t+/).map(text);
      if (cells.length !== 7) fail('履约历史列数变化');
      const [, type, period, count, groupId, , money] = cells;
      const commit = type.startsWith('COMMIT:');
      const days = period.match(/\d{1,2}\/\d{1,2}\/\d{4}/g)?.map(modDay) || [];
      const qty = Number(count.replaceAll(',', ''));
      if (
        !positive(qty) ||
        !days[0] ||
        days.some((d) => !d) ||
        days.length > 2 ||
        days[0] > days.at(-1) ||
        !/^(?:\d+|N\/A)$/.test(groupId)
      )
        fail('履约日期、数量或 GROUP 无法确认');
      const amount = cents(money);
      const components = commit && type.match(/@([\d,.]+)\+(-?[\d,.]+)$/);
      const price = components ? cents(components[1]) : null;
      const commission = components ? cents(components[2]) : null;
      rows.push({ commit, groupId, qty, amount, price, commission, from: days[0], to: days.at(-1) });
    }
    if (
      !rows.length ||
      sum(
        rows.filter((r) => !r.commit),
        'qty',
      ) !== Number(expected[1].replaceAll(',', ''))
    )
      fail('履约历史行数或收货数量不完整');
    return { name, upc, rows, readAt: new Date().toISOString() };
  }
  function lineKey(l) {
    return l.upc + '|' + l.name;
  }
  // Public product membership observed on the MOD Deal page, never a price override.
  const airDeal = {
    id: 'eyJ2cSI6IlpPIE5WRSAxM1ZBIFo1IDE2VE8gNTEyVE8gRlZZSVJFIn0=',
    upcs: ['195950687385', '195950691610', '195950688795', '195950690200'],
    readAt: '2026-12-19',
  };
  const suspectLabel = '疑似扣减 1%';
  function parseDeal(path, raw) {
    const id = path.match(/^\/p\/it@deals\/_arg\/([^/]+)/)?.[1];
    const items = [...raw.matchAll(/(?:^|\n)\s*\d+\.\s*TITLE:[^\n]+\n\s*UPC:\s*(\d{12,14})\s+MODEL:/gi)];
    const upcs = unique(items.map((m) => m[1]));
    if (
      !id ||
      upcs.length < 2 ||
      upcs.length !== raw.match(/\bUPC:/gi)?.length ||
      upcs.length !== raw.match(/\bTITLE:/gi)?.length
    )
      fail('请打开单个多商品 Deal 详情，等所有 UPC 加载完成');
    return { id, upcs, readAt: new Date().toISOString() };
  }
  function referencePrice(l, histories, deals) {
    const matches = deals.filter((d) => d.upcs.includes(l.upc));
    if (matches.length !== 1)
      return { referenceNote: matches.length ? '多个 Deal 包含该 UPC' : '缺少同 Deal 清单' };
    const deal = matches[0];
    if (l.referenceNote) return { referenceNote: l.referenceNote };
    if (
      !l.day ||
      l.verified !== true ||
      l.error ||
      l.tax !== 0 ||
      !positive(l.unit) ||
      l.total !== l.unit * l.qty ||
      l.price + l.commission !== l.unit ||
      (l.historyUnit != null && l.historyUnit !== l.unit)
    )
      return { referenceNote: '收货日期、核验或金额待确认' };
    const sources = [];
    for (const upc of deal.upcs) {
      const h = histories[upc];
      if (h?.upc !== upc) continue;
      for (const c of h.rows) {
        if (!c.commit || c.groupId === 'N/A' || !(c.from <= l.day && l.day <= c.to)) continue;
        if (!positive(c.amount) || (c.price != null && c.price + c.commission !== c.amount))
          return { referenceNote: '同期承诺金额异常' };
        sources.push({ upc, name: h.name, groupId: c.groupId, from: c.from, to: c.to, unit: c.amount });
      }
    }
    const units = unique(sources.map((c) => c.unit));
    const basis = { dealId: deal.id, dealReadAt: deal.readAt, referenceSources: sources };
    if (units.length !== 1)
      return { ...basis, referenceNote: units.length ? '同 Deal 同期存在多价' : '没有覆盖收货日的有效承诺' };
    const unit = units[0],
      referenceDelta = unit * l.qty - l.total;
    return {
      ...basis,
      referenceUnit: unit,
      referenceDelta,
      suspectedOnePercent: referenceDelta > 0 && Math.round((unit * 99) / 100) === l.unit,
    };
  }
  function knownDeals(saved = []) {
    return saved.some((d) => d.id === airDeal.id) ? saved : [airDeal, ...saved];
  }
  // Compare only against the group MOD actually allocated. Reference prices never affect expected or delta.
  function auditAllocation(l, entries, history, rows, receipts) {
    const covers = (r, l) => r.from <= l.day && r.to >= l.day;
    const info = { ...l, state: '待核价', reason: '缺少履约历史', expected: null, delta: null };

    const matches = receipts.filter((r) => covers(r, l));
    if (matches.length > 1) {
      info.reason = '同一日期存在多笔分配';
      return info;
    }
    const receipt = matches[0];
    if (!receipt) {
      if (l.committed === false) {
        info.state = '未绑定 Commit';
        info.reason = '收货行未勾选 COMMITTED';
      } else if (!l.day || !l.upc) info.reason = '需要重新同步收货日期和 UPC';
      else if (rows.length) info.reason = '历史中未找到收货日';
      return info;
    }
    Object.assign(info, { groupId: receipt.groupId, historyUnit: receipt.amount, historyAt: history.readAt });
    if (
      (receipt.groupId === 'N/A' && l.committed === true) ||
      (receipt.groupId !== 'N/A' && l.committed === false)
    ) {
      info.reason = 'COMMITTED 与 GROUP 冲突';
      return info;
    }
    const covered = entries.filter((x) => covers(receipt, x));
    const ambiguous =
      sum(covered, 'qty') !== receipt.qty ||
      covered.some((x) => receipts.filter((r) => covers(r, x)).length !== 1);
    if (receipt.groupId === 'N/A') {
      info.state = '未绑定 Commit';
      info.reason = '履约历史 GROUP N/A';
      if (ambiguous) info.referenceNote = '收货区间数量不符或重叠';
      return info;
    }
    if (ambiguous) {
      info.reason = '收货区间数量不符或重叠';
      return info;
    }
    const commitments = rows.filter((r) => r.commit && r.groupId === receipt.groupId);
    if (commitments.length !== 1) {
      info.reason = 'GROUP 无唯一承诺';
      return info;
    }
    const c = commitments[0];
    info.period = c.from + ' 至 ' + c.to;
    if (receipt.from < c.from || receipt.to > c.to) {
      info.reason = '不在承诺有效期';
      return info;
    }
    if (
      sum(
        receipts.filter((r) => r.groupId === c.groupId),
        'qty',
      ) > c.qty
    ) {
      info.reason = '分配超过承诺数量';
      return info;
    }
    if (
      l.verified !== true ||
      l.error ||
      l.tax !== 0 ||
      receipt.amount !== l.unit ||
      (c.price != null && c.price + c.commission !== c.amount)
    ) {
      info.reason = '核验、税费或金额来源不一致';
      return info;
    }
    info.expected = c.amount * l.qty;
    info.delta = info.expected - l.total;
    info.commitUnit = c.amount;
    info.commitPrice = c.price;
    info.commitCommission = c.commission;
    const split = c.price != null && (l.price !== c.price || l.commission !== c.commission);
    info.state = info.delta || split ? '承诺价差' : '核价一致';
    info.reason = info.delta
      ? '应收减入账 ' + fmt(info.delta)
      : split
        ? '商品价与佣金构成不一致'
        : '同组单价与入账相符';

    return info;
  }

  function auditMonth(db, month) {
    return priceAudit(db.lines, db.histories, db.deals).filter((r) => !month || r.day?.startsWith(month));
  }

  function priceAudit(lines, histories = {}, savedDeals = []) {
    const deals = knownDeals(savedDeals);
    const byItem = group(
      lines.filter((l) => l.void === false).map((l) => ({ ...l, itemKey: lineKey(l) })),
      'itemKey',
    );
    const result = [];
    for (const entries of byItem.values()) {
      const first = entries[0],
        history = histories[first.upc];
      const rows = history?.name === first.name && history.upc === first.upc ? history.rows : [];
      const receipts = rows.filter((r) => !r.commit);
      for (const line of entries) result.push(auditAllocation(line, entries, history, rows, receipts));
    }
    for (const r of result)
      if (r.state === '未绑定 Commit') {
        Object.assign(r, referencePrice(r, histories, deals));
      }
    return result;
  }

  // MOD page adapter. Only explicit user actions initiate a scan.
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // A local convenience window, not a site rate limit. Never persist the page or its URL.
  const modReuseMs = 2 * 60 * 1000;
  let recentMod = new WeakMap();
  let modRead = null;
  function modScope() {
    const path = typeof location === 'undefined' ? '' : location.pathname || '';
    const route = path.match(/^\/p\/[\w@-]+(?:\/_fast\/\d+)?/)?.[0] || '';
    return route + '/' + (globalThis.navigation?.currentEntry?.key || '');
  }
  function stopModRead(reason = '用户已中止') {
    recentMod = new WeakMap();
    if (modRead) modRead.stop ||= reason;
  }
  const modAccessPage = /\/(?:log[-_]?in|sign[-_]?in|log[-_]?out|home|auth|captcha|challenge|checkpoint)(?:\/|$)/i;
  function checkModRead() {
    if (modRead?.stop) fail(modRead.stop);
    const path = typeof location === 'undefined' ? '' : location.pathname || '';
    if (document.hidden) fail('页面已转入后台，已停止读取');
    if (modAccessPage.test(path))
      fail('登录状态已变或需要人工验证，请先回原站处理');
    if (modRead && modRead.scope !== modScope()) fail('页面已切换，请重新核实同步范围');
    // A receipt price or a GROUP number can be 403, 429 or 503. Look for actual error headings.
    const restricted = /captcha|verify (?:that )?you are human|human verification|security check|too many requests|rate limit|access denied|session (?:has )?expired|\b(?:sign[- ]?in|log[- ]?in)\b|^(?:(?:http|error)\s*)?(?:403|429|503)(?:\s|$)|人工验证|验证码|访问受限|登录已过期/i;
    if (restricted.test(document.title || '')) fail('原站限制访问或要求登录、人工验证');
    const warnings = document.body?.querySelectorAll?.(
      'h1,h2,[role="alert"],[role="alertdialog"],md-dialog,input[type="password"],' +
      'iframe[src*="captcha" i],iframe[src*="challenge" i],.g-recaptcha,.h-captcha,#captcha',
    ) || [];
    for (const node of warnings) {
      if (!node.offsetWidth || node.closest('[hidden],[aria-hidden="true"]') ||
          getComputedStyle(node).visibility !== 'visible') continue;
      if (node.matches('input,iframe,.g-recaptcha,.h-captcha,#captcha') || restricted.test(text(node.innerText)))
        fail('原站限制访问或要求登录、人工验证');
    }
  }
  async function withModRead(work) {
    if (modRead) fail('已有读取任务，请等待或中止');
    const job = { total: 0, attempted: 0, done: 0, unit: '条', scope: modScope() };
    modRead = job;
    try {
      checkModRead();
      await work(job);
    } catch (error) {
      stopModRead();
      const count = job.total
        ? ' · 已核实 ' + job.done + ' ' + job.unit + '，未尝试 ' + (job.total - job.attempted) + ' ' + job.unit
        : ' · 未完成本次读取';
      fail(error.message + count + '。本次未写入，保留原快照。');
    } finally {
      modRead = null;
    }
  }
  function samePage(p, stamp) {
    return p && stamp && stamp.scope === modScope() && Date.now() >= stamp.at && Date.now() - stamp.at < modReuseMs &&
      p.start === stamp.start && p.end === stamp.end && p.total === stamp.total &&
      JSON.stringify(p.rows) === stamp.visible;
  }
  function rememberPage(p, details) {
    recentMod.set(p.table, {
      ...details, scope: modScope(), at: Date.now(), start: p.start, end: p.end, total: p.total,
      visible: JSON.stringify(p.rows),
    });
  }
  async function until(fn, msg) {
    for (let i = 0; i < 80; i++) {
      checkModRead();
      const value = fn();
      if (value) return value;
      await delay(250);
    }
    fail(msg);
  }
  // MOD's hidden dialog template still has a nonzero layout width.
  function visibleDialogs() {
    return [...document.querySelectorAll('md-dialog')].filter(
      (d) => d.offsetWidth > 0 && getComputedStyle(d).visibility === 'visible',
    );
  }
  async function readCommitment(row, upc) {
    checkModRead();
    if (
      !row.isConnected ||
      text(
        row.cells[
          Array.from(row.closest('table').rows[0].cells).findIndex((c) => text(c.innerText) === 'UPC')
        ]?.innerText,
      ) !== upc
    )
      fail('承诺列表发生变化，请重试');
    if (visibleDialogs().length) fail('请关闭已有弹窗后重试');
    const btn = row.querySelector('button[aria-label="View commitment history"]');
    if (!btn || btn.disabled) fail('未找到只读履约历史按钮');
    if (modRead) modRead.attempted++;
    btn.click();
    const dialog = await until(() => {
      const d = visibleDialogs().find((el) => el.innerText.includes('COMMITMENT HISTORY:'));
      return d && d.innerText.includes('COMMIT:') && d;
    }, '等待 Commitment History 超时');
    try {
      checkModRead();
      const history = parseHistory(dialog.innerText, upc);
      const count = /\bCOMMITMENTS:\s*([\d,]+)/i.exec(dialog.innerText);
      if (count && sum(history.rows.filter((r) => r.commit), 'qty') !== Number(count[1].replaceAll(',', '')))
        fail('履约历史承诺数量不完整');
      return history;
    } finally {
      checkModRead();
      const ok = [...dialog.querySelectorAll('button')].find((b) => text(b.innerText) === 'OK');
      if (!ok) fail('请手动关闭履约历史');
      ok.click();
      await until(() => !dialog.isConnected || !visibleDialogs().includes(dialog), '履约历史未关闭');
      await delay(400);
      checkModRead();
    }
  }
  function historyTargets(db, month, refresh) {
    const targets = db.lines.filter((l) => l.void === false && (!month || l.day?.startsWith(month)));
    if (!targets.length || targets.some((l) => !l.day))
      fail('请先在 Receiving Analytics 同步一次新版收货明细');
    const wanted = new Set(
      targets
        .filter(
          (l) =>
            l.upc &&
            (refresh ||
              !db.histories?.[l.upc]?.rows.some((r) => !r.commit && r.from <= l.day && r.to >= l.day)),
        )
        .map((l) => l.upc),
    );
    // Reuse the same MOD scan for missing peer histories, even without a receipt this month.
    const unbound = new Set(
      targets
        .filter(
          (l) =>
            l.committed === false ||
            db.histories?.[l.upc]?.rows.some(
              (r) => !r.commit && r.groupId === 'N/A' && r.from <= l.day && r.to >= l.day,
            ),
        )
        .map((l) => l.upc),
    );
    for (const d of knownDeals(db.deals)) {
      if (!d.upcs.some((u) => unbound.has(u))) continue;
      for (const u of d.upcs) if (refresh || !db.histories?.[u]) wanted.add(u);
    }
    return wanted;
  }
  async function syncPrices(month, refresh) {
    return withModRead(async (job) => {
      const before = load();
      const wanted = historyTargets(before, month, refresh);
      const evidence = (db) => JSON.stringify([db.linesAt, db.lines, db.deals, db.histories]);
      if (!wanted.size) {
        const times = unique(before.lines.filter((l) => l.void === false && (!month || l.day?.startsWith(month)))
          .map((l) => before.histories?.[l.upc]?.readAt)).sort();
        const range = times.length ? times[0] + (times.length > 1 ? ' 至 ' + times.at(-1) : '') : '未知';
        say('仅查看本机历史，浏览器采集时间 ' + range + '，未重新访问。缺少 UPC 的行请复核。');
        return;
      }
      const p = page('commits'), stamp = p && recentMod.get(p.table);
      if (!refresh && samePage(p, stamp) && stamp.kind === 'commits' && stamp.month === month &&
          stamp.remaining === JSON.stringify([...wanted].sort()) && stamp.evidence === evidence(before)) {
        say('复用本页上次查询（' + stamp.time + '），未重新翻页或打开历史。' + stamp.summary +
          ' 如需重查，请刷新所选月历史。');
        return;
      }
      job.total = wanted.size;
      job.unit = '个 UPC';
      const requested = new Set(wanted);
      const pending = {};
      await scan(
        'commits',
        (s) => say(s + ' · 待保存 ' + job.done + ' 份履约历史'),
        async (row, r) => {
          if (wanted.has(r.UPC)) {
            say('读取履约历史 · ' + r.ITEM + ' · 还需 ' + wanted.size + ' 种');
            const history = await readCommitment(row, r.UPC);
            if (history.name !== r.ITEM) fail('履约历史与当前商品名称不符');
            pending[r.UPC] = history;
            job.done++;
            wanted.delete(r.UPC);
          }
          return !wanted.size;
        },
      );
      checkModRead();
      const latest = load();
      if (evidence(latest) !== evidence(before)) fail('收货或履约记录已变更，请重新核查');
      if (job.done) latest.histories = { ...latest.histories, ...pending };
      // A valid history can still lack the receipt day. Do not open it again on
      // a double-click, but allow newly discovered peer UPCs in the next query.
      const remaining = [...historyTargets(latest, month, false)].filter((code) => requested.has(code)).sort();
      const gaps = remaining.filter((code) => !wanted.has(code)).length;
      if (job.done) commit(latest);
      const time = new Date().toLocaleString();
      const summary = '本机保存 ' + job.done + ' 份履约历史。' +
        (wanted.size ? '未找到 ' + wanted.size + ' 个 UPC，保留原记录。未找到不等于未绑定。' : '') +
        (gaps ? '仍有 ' + gaps + ' 个 UPC 未覆盖收货日，请复核。' : '');
      rememberPage(job.lastPage, {
        kind: 'commits', month, evidence: evidence(latest), remaining: JSON.stringify(remaining), time, summary,
      });
      say('原站查询于 ' + time + ' · ' + summary);
    });
  }
  function parseRow(r, kind) {
    const id = r.ID;
    if (!/^\d+$/.test(id)) fail('记录编号缺失');
    if (kind === 'locations') return warehouse(r, id);
    if (kind === 'commits') return { id };
    if (kind === 'orders') {
      const tracking = normalizeTracking(r.TRACKING);
      if (!validTrack(tracking)) fail('报单物流号待识别');
      return { id, tracking, status: r.STATUS, receipt: r.RECEIPT };
    }
    const qty = Number(r.QTY),
      receipt = r['RECEIPT ID'];
    if (!positive(qty) || !/^\d+$/.test(receipt) || !r.ITEM) fail('收货商品或数量不完整 ' + id);
    const raw = r['TRACKING NUMBERS'];
    const whole = normalizeTracking(raw);
    const tracks = validTrack(whole) ? [whole] : unique(raw.split(/[\s,;]+/).map(normalizeTracking));
    const flag = (k) => ({ radio_button_checked: true, radio_button_unchecked: false })[r[k]] ?? null;
    const price = cents(r.PRICE),
      commission = cents(r.COMMISSION),
      tax = cents(r.TAX),
      unit = cents(r['TOTAL PRICE']),
      total = cents(r['EXT TOTAL']);
    return {
      id,
      receipt,
      qty,
      day: modDay(r['CREATED DATE']),
      committed: flag('COMMITTED'),
      upc: r.UPC || '',
      name: r.ITEM,
      raw,
      tracking: tracks.length === 1 && validTrack(tracks[0]) ? tracks[0] : '',
      price,
      commission,
      tax,
      unit,
      total,
      void: flag('VOID'),
      verified: flag('VERIFIED'),
      error: unit * qty !== total || (!tax && price + commission !== unit),
    };
  }
  function page(kind) {
    const fields =
      kind === 'locations'
        ? ['ID', 'ADDRESS', 'ADDRESS2', 'APT', 'CITY', 'STATE', 'ZIP', 'COUNTRY']
        : kind === 'commits'
          ? ['ID', 'ITEM', 'UPC', 'BATCH', 'EXPIRES']
          : kind === 'orders'
            ? ['ID', 'TRACKING', 'STATUS', 'RECEIPT']
            : [
                'ID',
                'RECEIPT ID',
                'TRACKING NUMBERS',
                'ITEM',
                'QTY',
                'VOID',
                'VERIFIED',
                'COMMITTED',
                'CREATED DATE',
                'PRICE',
                'COMMISSION',
                'TAX',
                'TOTAL PRICE',
                'EXT TOTAL',
              ];
    let result;
    for (const table of document.querySelectorAll('table')) {
      if (!table.offsetWidth || !table.rows.length || (kind === 'locations' && !visibleModNode(table))) continue;
      const headers = Array.from(table.rows[0].cells, (c) => kind === 'locations' ?
        locationHeader(c.innerText) : text(c.innerText).toUpperCase());
      if (!fields.every((k) => headers.includes(k))) continue;
      if (result || fields.some((k) => headers.indexOf(k) !== headers.lastIndexOf(k)))
        fail('当前有多个候选表格或重复列，无法确认读取范围');
      const pagers = [...document.querySelectorAll('button[aria-label="Next"]')].filter(b =>
        b.offsetWidth && (kind !== 'locations' || visibleModNode(b)));
      if (pagers.length > 1) fail('当前有多个分页控件，无法确认读取范围');
      const next = pagers[0];
      const m = next?.parentElement.innerText.match(/([\d,]+)\s*-\s*([\d,]+)\s+of\s+([\d,]+)/i);
      if (!m) return;
      const [start, end, total] = m.slice(1).map((s) => Number(s.replaceAll(',', '')));
      if (![start, end, total].every(positive) || start > end || end > total) return;
      const nodes = Array.from(table.rows)
        .slice(1)
        .filter((row) => row.cells.length === headers.length);
      const rows = nodes.map((row) => {
        const values = Object.fromEntries(
          fields.map((k) => [k, text(row.cells[headers.indexOf(k)].innerText)]),
        );
        if (kind === 'lines') {
          const link = row.querySelector?.('a[href*="upcitemdb.com/upc/"]');
          values.UPC = link?.href.match(/\/upc\/(\d{8,14})(?:[/?#]|$)/)?.[1] || '';
        }
        return values;
      });
      if (rows.length !== end - start + 1 || !total) return;
      result = {
        table,
        start,
        end,
        total,
        rows,
        nodes,
        next,
        first: next.parentElement.querySelector('button[aria-label="First"]'),
      };
    }
    return result;
  }
  async function scan(kind, progress, visit) {
    checkModRead();
    let p = page(kind);
    if (!p)
      fail(
        '请先打开 ' +
          (kind === 'locations'
            ? 'Deals → Locations'
            : kind === 'commits'
              ? 'Commitments → View'
              : kind === 'orders'
                ? 'Order Management → Tracking'
                : 'Receiving Analytics → Received Items') +
          '，清除筛选并等待加载完成',
      );
    const all = new Map(),
      count = p.total;
    if (modRead && !visit) modRead.total = count;
    async function move(button, start, previous) {
      checkModRead();
      if (!button || button.disabled || button.isConnected === false) fail('无法翻页');
      button.click();
      let last = '';
      for (let i = 0; i < 60; i++) {
        checkModRead();
        await delay(250);
        checkModRead();
        const x = page(kind);
        if (x && x.total !== count) fail('分页总数发生变化，请重新同步');
        if (!x || x.start !== start || x.rows[0].ID === previous) {
          last = '';
          continue;
        }
        const hash = JSON.stringify(x.rows);
        if (last === hash) return x;
        last = hash;
      }
      fail('翻页超时，请重试');
    }
    if (p.start !== 1) p = await move(p.first, 1, p.rows[0].ID);
    while (true) {
      checkModRead();
      if (modRead) modRead.lastPage = p;
      for (const [i, row] of p.rows.entries()) {
        if (modRead && !visit) modRead.attempted++;
        const r = parseRow(row, kind);
        if (all.has(r.id)) fail('分页记录重复，请重试');
        all.set(r.id, r);
        if (modRead && !visit) modRead.done++;
        if (visit && (await visit(p.nodes[i], row))) return [...all.values()];
      }
      progress('已读取 ' + all.size + ' / ' + count + '，请勿切换页面');
      if (all.size === count) return [...all.values()];
      p = await move(p.next, all.size + 1, p.rows[0].ID);
    }
  }
  async function syncModTable(kind, refresh) {
    return withModRead(async (job) => {
      const before = load(), when = kind + 'At';
      const p = page(kind), stamp = p && recentMod.get(p.table);
      if (!refresh && samePage(p, stamp) && stamp.kind === kind && stamp.time === before[when] &&
          stamp.evidence === JSON.stringify(before[kind])) {
        say('复用本机完整快照 · ' + before[kind].length + ' 条 · 原采集时间 ' + stamp.time +
          '。本次未翻页，不代表实时结果。需要更新时请勾选「本次重新读取」。');
        return;
      }
      const rows = await scan(kind, say);
      checkModRead();
      const db = load(), ids = new Set(rows.map((r) => r.id));
      if (db[when] !== before[when] || JSON.stringify(db[kind]) !== JSON.stringify(before[kind]))
        fail('本机记录已在其他窗口变更，请核对后再同步');
      if ((db[kind] || []).some((r) => !ids.has(r.id)))
        fail('缺少上次记录，请清除筛选并核实范围');
      const time = new Date().toLocaleString();
      commit({ ...db, [kind]: rows, [when]: time });
      rememberPage(job.lastPage, { kind, time, evidence: JSON.stringify(rows) });
      say('原站读取 ' + rows.length + ' 条 · 浏览器采集于 ' + time + ' · 当前范围全部分页已保存。');
    });
  }
  // Offline tracking reconciliation.
  function group(rows, key) {
    const m = new Map();
    for (const r of rows) {
      const k = key === 'tracking' ? normalizeTracking(r[key]) : r[key];
      if (!m.has(k)) m.set(k, []);
      // A legacy row can still store the formatted number. The desktop importer
      // checks every child against its group. Keep the raw field and cache intact.
      m.get(k).push(key === 'tracking' && k && k !== r.tracking ? { ...r, tracking: k } : r);
    }
    return m;
  }
  // MOD table text may flatten a hard wrap into a space. Two short values
  // are not evidence of a single receipt. Flag only the matching candidate.
  function suspectWrap(raw, wrapped) {
    // A glued pair is not an exact match. Only hold it when both whole IDs fit.
    const value = String(raw || '').trim().toUpperCase();
    if (value.length >= 30 && !/\s---\s/.test(value)) {
      const pair = value.replace(/[-\s\u2010-\u2014]/g, '').match(carrierPair);
      if (pair) {
        wrapped.add(normalizeTracking(pair[1]));
        wrapped.add(normalizeTracking(pair[2]));
      }
    }
    if (!/\s/.test(value)) return;
    // A wrap may leave fragments shorter than a valid standalone ID.
    // Retain only bounded suffixes of a single field. Never promote a join to a receipt.
    let tails = [];
    for (const part of value.split(/\s+/)) {
      // A spaced dash can be its own token. Keep the '---' placeholder as a boundary.
      if (/^[-\u2010-\u2014]{1,2}$/.test(part)) continue;
      const token = part.replace(/[-\u2010-\u2014]/g, '');
      if (!/^[A-Z0-9]{1,22}$/.test(token)) { tails = []; continue; }
      const next = [];
      for (const tail of tails) {
        const joined = tail + token;
        if (carrierId.test(joined))
          wrapped.add(normalizeTracking(joined));
        if (joined.length < 22) next.push(joined);
      }
      next.push(token);
      tails = next;
    }
  }

  function receiptHolds(lines, exact = new Set()) {
    const wrapped = new Set();
    for (const line of lines) {
      if (line.void === true) continue;
      if (line.tracking) {
        exact.add(normalizeTracking(line.tracking));
        suspectWrap(line.tracking, wrapped);
      }
      // Only the TRACKING NUMBERS cell. Keep dashes and line wraps inside a field.
      // Like Desktop, treat punctuation as boundaries. Keep adjacent words attached
      // in any language so a number embedded in prose cannot become an exact match.
      for (const field of String(line.raw || '').split(/[^\p{L}\p{N}\s\u2010-\u2014-]+/u)) {
        suspectWrap(field, wrapped);
        for (const group of field.split(/[\r\n]+/)) {
          for (const part of [group, ...group.split(/\s+/)]) {
            const id = normalizeTracking(part);
            if (validTrack(id)) exact.add(id);
          }
        }
      }
    }
    return { exact, wrapped };
  }

  function reconcile(db) {
    const eligible = db.packs.filter((p) => route(p, db.locations) === '寄往 MOD');
    const excluded = group(
      db.packs.filter((p) => route(p, db.locations) !== '寄往 MOD'),
      'tracking',
    );
    const a = group(eligible, 'tracking'),
      b = group(
        db.lines.filter((r) => r.void !== true),
        'tracking',
      ),
      o = group(db.orders, 'tracking');
    // A multi-number receipt stays in its own group. Protect older desktop clients
    // that cannot recognize spaced identifiers in the raw unassigned line.
    const unassigned = receiptHolds(b.get('') || []);
    const result = [];
    for (const tracking of new Set([...a.keys(), ...b.keys(), ...o.keys()])) {
      const related = a.get(tracking) || [];
      const review = unassigned.exact.has(tracking) || unassigned.wrapped.has(tracking);
      const packs = review ? related.map(p => ({ ...p, review: true })) : related,
        lines = b.get(tracking) || [],
        orders = o.get(tracking) || [];
      const items = packs.flatMap((p) => p.items),
        shipped = items.length && items.every((i) => positive(i.quantity)) ? sum(items, 'quantity') : null;
      const received = lines.length ? sum(lines, 'qty') : null;
      const labels = [];
      const conflict = excluded.has(tracking);
      if (conflict) labels.push('同号存在未确认或不同地址，待复核');
      else if (!tracking) labels.push('物流号待拆分');
      else if (packs.length > 1) labels.push('跨账号同号待复核');
      else if (!packs.length) labels.push('待导入 Amazon');
      else if (!lines.length)
        labels.push(
          !db.linesAt
            ? '未同步收货'
            : orders.some((r) => r.status === 'RECEIVED')
              ? '已收无明细'
              : orders.length
                ? '已报待收'
                : db.ordersAt
                  ? '未见报单或收货'
                  : '未见收货',
        );
      else if (!shipped) labels.push('发货数量待识别');
      else {
        if (received !== shipped)
          labels.push((received < shipped ? '少收 ' : '多收 ') + Math.abs(received - shipped) + ' 件');
        const diffs = new Map();
        const add = (k, n) => diffs.set(k, (diffs.get(k) || 0) + n);
        for (const i of items) add(i.asin, -i.quantity);
        for (const r of lines)
          add(db.mapping[r.name] || (/^B[A-Z0-9]{9}$/.test(r.name) ? r.name : ''), r.qty);
        if (diffs.has('')) labels.push('型号待确认');
        else if ([...diffs.values()].some((n) => n)) labels.push('商品数量不符');
        if (packs[0].review) labels.push('订单待复核');
      }
      if (lines.some((r) => r.committed === false)) labels.push('未绑定 Commit');
      if (lines.some((r) => r.error)) labels.push('金额算术异常');
      if (lines.some((r) => r.verified !== true || r.void === null)) labels.push('核验状态待查');
      if (
        lines.length &&
        orders.some((r) => /^\d+$/.test(r.receipt) && !lines.some((l) => l.receipt === r.receipt))
      )
        labels.push('收货单号不符');
      result.push({
        tracking,
        packs,
        lines,
        orders,
        shipped: !conflict && packs.length === 1 ? shipped : null,
        received,
        status: labels.join(' · ') || '数量与型号一致',
        total: lines.length ? sum(lines, 'total') : null,
      });
    }
    return result;
  }

  // Browser UI and userscript storage
  const VERSION = '1.3.16';
  // Keep the original @name, @namespace and storage keys for in-place updates.
  const assistantName = 'AmazonTrack 包裹与对账助手';
  const launcherName = assistantName + ' ' + VERSION;
  const legacyId = 'mod-local-reconciliation';
  if (document.querySelector('[data-mod-reconcile-version="' + VERSION + '"]')) return;
  const amazon = location.hostname === 'www.amazon.com';
  const STORAGE_KEY = 'amazon-tracking-assistant-submissions-v1';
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
  const KEY = 'mod-offline-v1';
  function heldTracking(db) {
    const marks = loadSubmissionState();
    if (!marks) return null;
    // Compare only tracking numbers already in this script's snapshot.
    // A match blocks a candidate without exporting any MOD receipt fields.
    const { exact: held, wrapped } = receiptHolds(db.lines || [], marks.submitted);
    for (const pack of db.packs || []) {
      if (submissionHold(pack)) {
        held.add(normalizeTracking(pack.tracking));
        suspectWrap(pack.tracking, wrapped);
      }
    }
    for (const order of db.orders || []) {
      held.add(normalizeTracking(order.tracking));
      suspectWrap(order.tracking, wrapped);
    }
    return { exact: held, wrapped };
  }
  function platformHolds(known, entries) {
    const db = load(), marks = heldTracking(db), latest = receiverRules(db.locations);
    if (!marks || latest.unavailable) return null;
    known.warehouses = latest.warehouses;
    const held = new Set([...marks.exact, ...marks.wrapped]), saved = new Map();
    for (const row of db.packs) {
      const id = normalizeTracking(row.tracking);
      if (row.review || saved.has(id)) held.add(id);
      saved.set(id, row);
    }
    for (const { tracking, row } of entries) {
      const current = saved.get(tracking);
      if (row.source && (!current || row.source !== current.source || row.destination !== current.destination))
        held.add(tracking);
      if (current && (JSON.stringify([...(current.orders || [])].sort()) !== JSON.stringify([...(row.orders || [])].sort()) ||
          (current.destination && row.destination && !compatibleDestination([current.destination, row.destination]))))
        held.add(tracking);
    }
    return held;
  }
  const load = () => GM_getValue(KEY, { packs: [], lines: [], orders: [], mapping: {} });
  const host = document.createElement('div');
  host.setAttribute('data-mod-reconcile-version', VERSION);
  host.id = document.getElementById(legacyId) ? legacyId + '-current' : legacyId;
  const root = host.attachShadow({ mode: 'closed' });
  document.body.append(host);
  function el(parent, tag, value, cls) {
    const e = document.createElement(tag);
    if (value != null) e.textContent = value;
    if (cls) e.className = cls;
    parent.append(e);
    return e;
  }
  el(
    root,
    'style',
    `
    :host{all:initial;font:14px/1.5 system-ui;color:#192f3d}
    *{box-sizing:border-box}button,input,select{font:inherit;border:1px solid #c7d7dc;border-radius:8px;padding:7px 11px;background:white;color:#184251}
    button{cursor:pointer;font-weight:600}button:hover{border-color:#008277}button:disabled{opacity:.55}
    .primary{background:#006b61;border-color:#006b61;color:white}
    ::slotted(button[hidden]){display:none!important}
    ::slotted(button){font:600 14px/1.5 system-ui;border:1px solid #006b61;border-radius:8px;background:#006b61;color:white;cursor:pointer}
    ::slotted(button),section{position:fixed;z-index:2147483645;box-shadow:0 10px 38px #123b4933}
    ::slotted(button){bottom:82px;right:18px;padding:11px 16px;max-width:calc(100vw - 36px)}
    dialog{margin:auto;padding:0;border:0;border-radius:16px;width:min(1050px,96vw);max-width:96vw;max-height:90vh;color:inherit;font:inherit;background:white}
    dialog:modal{overscroll-behavior:contain;box-shadow:0 12px 46px #09243342}
    dialog::backdrop{background:#122b3c4d;overflow:hidden;overscroll-behavior:contain}
    dialog[open] section{position:static;width:100%;box-shadow:none;overscroll-behavior:contain}
    dialog:not([open]):not(.fallback){display:none}
    dialog.fallback{display:contents}
    section[hidden]{display:none!important}
    header{position:sticky;top:-20px;z-index:1;padding:12px 0;background:#fff}
    dialog nav input{min-width:0}
    button:focus-visible,::slotted(button:focus-visible){outline:3px solid #1677bd;outline-offset:3px}
    section{right:2vw;bottom:5vh;width:min(1050px,96vw);max-height:88vh;overflow:auto;background:#fff;border-radius:16px;border:1px solid #ccdce0;padding:20px}
    header,nav{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px}
    strong{font-size:19px;margin-right:auto}small{display:block;color:#546a75;margin:4px 0}
    p{padding:10px;background:#edf6f5;border-radius:8px;white-space:pre-wrap;overflow-wrap:anywhere}
    details{border-top:1px solid #dfe8eb;padding:10px 0;overflow-wrap:anywhere}
    summary{display:grid;grid-template-columns:2fr 2fr 1.4fr 1fr;gap:8px;cursor:pointer}
    b{color:#925016}.ok{color:#007467}select{max-width:100%} input{max-width:100%}
    article{padding:10px 12px;background:#f6f9fa;margin:6px 0;border-radius:8px}
    section[data-docked=true]{padding:14px}
    section[data-docked=true] header{top:-14px!important}
    section[data-docked=true] header small{display:none}
    section[data-docked=true] summary{grid-template-columns:1fr 1fr}
    section[data-docked=true] nav{gap:6px}
    section[data-docked=true] nav :is(button,input,select){padding:5px 8px;font-size:13px}
    section[data-docked=true] p{margin:6px 0}
    @media(max-width:650px){summary{grid-template-columns:1fr 1fr}}
  `,
  );
  // Expose only the launcher on both sites. The ledger stays in the closed shadow root.
  const open = el(host, 'button', amazon ? launcherName : 'MOD 对账', 'primary');
  open.type = 'button';
  el(root, 'slot').name = 'launcher';
  open.setAttribute('slot', 'launcher');
  open.title = launcherName;
  // An old copy can be installed under another userscript entry. Never
  // detach that panel or touch its storage. Keep the current entry reachable.
  function separateLegacyPanel() {
    if (![...document.querySelectorAll('#' + legacyId)].some(node => node !== host)) return false;
    host.id = legacyId + '-current';
    open.style.bottom = '142px';
    open.textContent = amazon ? launcherName : 'MOD 对账 ' + VERSION;
    return true;
  }
  // On Amazon, keep the other userscript's similar-looking controls behind
  // a native modal. MOD needs the underlying tables to stay interactive.
  const modal = amazon ? el(root, 'dialog') : null;
  const panel = el(modal || root, 'section');
  panel.hidden = true;
  const header = el(panel, 'header');
  const heading = el(header, 'strong', amazon ? assistantName : 'MaxOutDeals · 收货对账');
  el(header, 'small', '本地数据 · v' + VERSION);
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

  const closePanel = el(header, 'button', '关闭');
  const windowControls = floatingPanel(panel, root, () => heading.textContent,
    { right: '18px', top: amazon ? '72px' : '18px' }, modal);
  windowControls.bind(header, heading, closePanel);
  function endPanel() {
    if (modRead) stopModRead('已关闭面板，中止读取');
    dismissLatest?.();
    if (amazon && busy) stopAmazon();
    panel.hidden = true;
    windowControls.clear();
    open.hidden = false;
    if (modal?.open) modal.close();
  }
  if (modal) {
    heading.id = 'package-assistant-title';
    modal.setAttribute('aria-labelledby', heading.id);
    modal.onclose = () => { if (!modal.open && !panel.hidden && !windowControls.suspended()) endPanel(); };
    open.setAttribute('aria-haspopup', 'dialog');
  }
  closePanel.onclick = endPanel;
  separateLegacyPanel();
  function ensureLauncher(records = []) {
    if (!document.body) return;
    // A removed dialog can keep its open attribute after losing modal isolation.
    if (amazon && (!panel.hidden || windowControls.suspended()) && (!host.isConnected ||
        records.some(record => [...record.removedNodes].includes(host)))) endPanel();
    if (!amazon && modAccessPage.test(location.pathname)) {
      if (!panel.hidden || windowControls.suspended()) endPanel();
      open.hidden = true;
      return;
    }
    if (!amazon && panel.hidden && !windowControls.suspended()) open.hidden = false;
    if (!host.isConnected) document.body.append(host);
    if (open.parentNode !== host) host.append(open);
    if (host.id === legacyId && records.some(record => record.target === document.body)) separateLegacyPanel();
  }
  if (!amazon) {
    ensureLauncher();
    for (const event of ['pageshow', 'popstate', 'hashchange'])
      globalThis.addEventListener?.(event, () => ensureLauncher());
  }
  if (typeof MutationObserver !== 'undefined') {
    const observer = new MutationObserver(ensureLauncher);
    observer.observe(amazon ? document.body : document.documentElement, { childList: true, subtree: !amazon });
    if (amazon) observer.observe(host, { childList: true });
  }
  const tools = el(panel, 'nav'),
    hint = el(panel, 'small'),
    note = el(panel, 'p'),
    stats = el(panel, 'div'),
    filters = el(panel, 'nav');
  const search = el(filters, 'input');
  search.placeholder = '账号 / 物流 / 商品 / 收货单';
  const scope = el(filters, 'select'),
    mode = el(filters, 'select'),
    list = el(panel, 'div');
  const prices = el(filters, 'select'),
    month = el(filters, 'select'),
    priceState = el(filters, 'select');
  option(prices, 'orders', '物流对账');
  option(prices, 'pricing', 'Commit 核价');
  option(priceState, '', '全部核价状态');
  for (const state of ['未绑定 Commit', suspectLabel, '承诺价差', '待核价', '核价一致'])
    option(priceState, state, state);
  prices.hidden = month.hidden = priceState.hidden = amazon;
  prices.onchange = month.onchange = priceState.onchange = render;
  const say = (s) => {
    dismissLatest?.();
    note.textContent = s;
  };
  let busy = false;
  async function run(fn) {
    if (busy) return;
    busy = true;
    try {
      await fn();
      render();
    } catch (e) {
      say('未完成 · ' + e.message);
      render();
    } finally {
      busy = false;
    }
  }
  function action(label, fn, primary = false) {
    const button = el(tools, 'button', label, primary ? 'primary' : '');
    button.onclick = () => run(fn);
    return button;
  }
  function commit(data) {
    GM_setValue(KEY, data);
    if (JSON.stringify(load()) !== JSON.stringify(data)) fail('本地存储写入校验失败');
  }
  function download(name, data) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    a.download = name + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  function option(select, key, title) {
    el(select, 'option', title).value = key;
  }
  const bookBox = document.createElement('div');
  panel.insertBefore(bookBox, hint);
  const bookButton = el(tools, 'button', amazon ? '仓库地址簿' : '从 Deal / Locations 选仓库');
  bookBox.hidden = true;
  function openWarehouseBook() {
    bookBox.hidden = false;
    bookButton.setAttribute('aria-expanded', 'true');
    const path = location.pathname;
    const source = amazon ? {
      title: '选取 MOD 仓库',
      read: () => modAddresses(load().locations),
      empty: '本浏览器尚无 MOD 仓库。可在 MOD 打开 Deal 后选仓库，或在这里粘贴完整地址。',
    } : {
      title: '重新读取本页',
      read() {
        if (path !== location.pathname) fail('页面已切换，请重新打开地址簿。');
        return currentWarehouses();
      },
      empty: '未识别完整仓库。请打开 Deal 的 SHIP TO ADDRESS 或 Locations，也可以粘贴仓库地址。',
    };
    showWarehouseBook(bookBox, amazon ? amazonBook : modBook, source, '', !amazon);
  }
  bookButton.onclick = event => {
    if (!event.isTrusted) return;
    if (bookBox.hidden) openWarehouseBook();
    else {
      bookBox.hidden = true;
      bookBox.replaceChildren();
      bookButton.setAttribute('aria-expanded', 'false');
    }
  };
  const alias = el(tools, 'input');
  alias.placeholder = '此浏览器的来源别名';
  alias.setAttribute('aria-label', alias.placeholder);
  alias.value = GM_getValue('mod-source', '');
  alias.hidden = !amazon;
  if (amazon) {
    const stop = el(header, 'button', '中止读取');
    stop.hidden = true;
    stop.onclick = () => { stopAmazon(); stop.disabled = true; };
    for (const event of ['focus', 'popstate', 'hashchange'])
      globalThis.window?.addEventListener(event, () => checkVisibleBatch?.());
    alias.oninput = () => { dismissLatest?.(); };
    globalThis.window?.addEventListener(receiverChanged, refreshReceivers);
    globalThis.window?.addEventListener('storage', event => {
      if (event.key === null || event.key?.startsWith(receiverPrefix)) refreshReceivers();
      if (event.key === STORAGE_KEY || event.key === null) dismissLatest?.();
    });
    globalThis.window?.addEventListener('pagehide', () => {
      dismissLatest?.();
      stopAmazon(false);
      amazonReads.delete(document);
      previewCache.delete(document);
      trackingChecks.delete(document);
      amazonPageRevision++;
    });
    const inHistory = /\/(?:order-history|your-orders)(?:\/?$|\/orders(?:\/|$))/i.test(location.pathname);
    const currentPage = onTracker();
    note.setAttribute('role', 'status');
    hint.textContent = (currentPage ? '核对本页仅读取已打开的物流卡，不额外请求或写入。' :
      '核对最新物流前请确认范围。同一页的成功结果可复用 2 分钟。') +
      '采集和导出请使用固定来源别名。文件含订单和地址，请私下保管。';
    // Only a summary and digests live here. Reuse the existing ledger without
    // keeping a second copy of destinations or writing a new collection time.
    const savedScope = (source, db) => amazonDigest([
      db.packs.filter(p => p.source === source),
      (db.pending || []).filter(p => p.source === source),
    ]);
    async function collectAmazon(force) {
      const source = alias.value.trim();
      if (load().packs.some(p => p.source === source) && source !== GM_getValue('mod-source', ''))
        fail('别名已存在，请确认来源');
      alias.disabled = true;
      amazonStopped = false;
      stop.hidden = false;
      stop.disabled = false;
      try {
        const plan = amazonPlan(source);
        const key = plan.restricted ? '' : await amazonScope(plan.links, source, [
          plan.pending, plan.cancelled, plan.links[0]?.current ? shippingAddress(document) : '',
        ]);
        const previous = amazonRecent(key);
        if (!force && previous && !plan.errors.length && previous.saved === await savedScope(source, load())) {
          plan.guard();
          say('已复用 ' + previous.time + ' 的采集结果，未发起新请求。' + previous.summary);
          return;
        }
        amazonReads.delete(document);
        const { incoming, errors, pending, cancelled } = await extract(source, say, plan);
        const db = load();
        if (incoming.length || pending.length) {
          const packs = merge(db.packs, incoming);
          commit({ ...db, packs, pending: mergePending(db.pending, pending) });
          GM_setValue('mod-source', source);
        }
        const summary = '本页完成 ' + incoming.length + ' 个包裹 · 待补物流 ' + pendingCount(pending) +
          ' · 跳过取消 ' + cancelled + ' 单' + (errors.length ? ' · ' + errors.join(' / ') : '');
        const at = Date.now();
        const time = new Date(at).toLocaleTimeString('zh-CN', { hour12: false });
        if (key && !errors.length) {
          const saved = await savedScope(source, load());
          if (saved) amazonReads.set(document, { key, at, saved, time, summary });
        }
        say('采集时间 ' + time + ' · ' + summary);
      } catch (error) {
        amazonReads.delete(document);
        if (error instanceof AmazonReadStop) say('登录、验证、访问限制或页面发生变化，已停止，请在 Amazon 核查。');
        else throw error;
      } finally {
        alias.disabled = false;
        stop.hidden = true;
      }
    }
    action('采集当前页', () => collectAmazon(false), !currentPage && !inHistory);
    action('重新读取当前页', () => collectAmazon(true));
    action('导出此来源', () => {
      const source = alias.value.trim(), db = load();
      const held = heldTracking(db);
      if (!held) fail('无法核实本地报单记录，请先检查浏览器存储。');
      let blocked = 0, wrapped = 0;
      const packs = db.packs.filter(p => p.source === source).map(p => {
        const id = normalizeTracking(p.tracking);
        if (held.exact.has(id)) blocked++;
        else if (held.wrapped.has(id)) wrapped++;
        else return p;
        return { ...p, review: true };
      });
      const pending = (db.pending || []).filter((r) => r.source === source);
      if ((!packs.length && !pending.length) || source !== GM_getValue('mod-source', ''))
        fail('请先采集该来源');
      download('Amazon-' + source + '-' + Date.now(), { format: 'mod-amazon-2', source, packs, pending });
      const addressed = packs.filter(p => p.destination).length;
      say('已生成 ' + packs.length + ' 个包裹，无物流原始记录 ' + pendingCount(pending) +
        '。其中 ' + addressed + ' 个有收货地址。' +
        (blocked ? blocked + ' 个与本地报单标记或 MOD 记录同号，已列为待复核。' : '') +
        (wrapped ? wrapped + ' 个本地单号疑似断行或粘连，已列为待复核。' : '') +
        '请在本机工作台打开「按地址分流」核对。');
    });
    if (inHistory || currentPage) {
      const check = action(currentPage ? '核对本页物流' : '核对最新物流', checkLogistics, true);
      check.setAttribute('aria-label', '包裹助手 · ' + check.textContent);
      check.setAttribute('autofocus', '');
      tools.prepend(check);
    }
    async function checkLogistics() {
      const labels = {
        orders: ' 笔订单 · ', pages: ' 个物流页', ask: '只核对上述范围，不读取订单详情，不写入或提交。继续吗？',
        noLinks: '没有可安全读取的物流链接，请核对订单页。', noLink: '无物流链接',
        verification: '已停止。请在 Amazon 完成人机验证，再核对本页物流。未自动重试。',
        stopped: '已停止。请检查登录、人机验证、访问限制或订单页面变化。未自动重试。',
        multiple: '多条物流字段，待复核', missing: '未显示物流号', invalid: '物流号格式待复核', mismatch: '关联待复核',
        wrapped: '本地单号疑似断行或粘连，暂停报单，请复核', held: '本地同号，已拦截', unknown: '本地记录不可用，暂停报单', pending: '待核对平台历史', merged: '同号合并',
        order: '订单', logistics: '物流', unconfirmed: '进度待核', placed: '已下单', preparing: '准备发货', unshipped: '待发货', shipped: '已发货',
        eta: '预计送达', unscheduled: '日期待定', late: '延误', transit: '运输中', out: '派送中', delivered: 'Amazon 显示送达',
        group: ' 组', units: ' 件', unknownUnits: '件数待核', waiting: '待核单号',
        departed: '已离开发货方设施', step: '第 {step} 步', conflict: '进度冲突，待复核',
        numbered: '已出号', unchecked: '运输进度待核', receipt: '平台收货 · 待确认', check: '查重',
        notice: '订单尾号 / 配送组 · 平台收货以仓库回执为准。请核对对应平台的报单历史。', cached: ' · 复用本页结果',
      };
      dismissLatest?.();
      const previous = note.textContent;
      amazonStopped = false;
      stop.disabled = false;
      stop.hidden = false;
      alias.disabled = true;
      say(currentPage ? '正在核对本页物流…' : '正在核对最新物流…');
      try {
        const status = await checkLatestTracking(labels, () => heldTracking(load()));
        if (status) {
          renderTrackingLines(note, status);
          watchBatch(() => { note.textContent = ''; });
        } else say(previous);
      } catch (error) {
        say(error instanceof AmazonVerification ? labels.verification : labels.stopped);
      } finally {
        alias.disabled = false;
        stop.hidden = true;
      }
    }
    if (inHistory) action('预核最新订单', async () => {
      const source = alias.value.trim();
      if (!validAlias(source)) fail('请先填写此浏览器的来源别名');
      const rows = recentOrders();
      if (!rows || amazonRestricted(document)) fail('未找到可核对的订单，请检查下单日与登录状态。');
      if (!window.confirm('预核本页 ' + rows[0].date + ' 的 ' + rows.length +
        ' 笔订单。缺地址时每单最多读取一次详情。文件含收货地址，仅用于本机分流，请私下保管。')) return;
      alias.disabled = true;
      amazonStopped = false;
      stop.hidden = false;
      stop.disabled = false;
      try {
        const payload = await previewOrders(rows, source);
        download('Amazon-Precheck-' + Date.now(), payload);
        say('');
        renderTrackingLines(note, { known: receiverRules(load().locations), lines: [
          '预核 ' + rows.length + ' 单，' + payload.pending.length + ' 个配送组。发货后再采集物流号。',
          receiverWords().hint, ...receiverPreview(payload, rows),
        ] });
        watchBatch(() => { note.textContent = ''; });
      } catch {
        say('预核已停止，请检查订单详情、登录状态或页面是否变化。');
      } finally {
        alias.disabled = false;
        stop.hidden = true;
      }
    });
  } else {
    hint.textContent =
      '在当前 Deal 列表或详情选取 SHIP TO ADDRESS，也可粘贴整段仓库信息。完整同步仍在 Locations 操作。Received Items 同步收货，Tracking 同步报单。Commit 核价按月读取 View 历史。';
    // Invalidate transient reuse on navigation, account changes and native filter edits.
    const changedScope = (event) => {
      if (event?.target !== host && event?.target !== open) stopModRead('页面或筛选范围已改变，已停止读取');
    };
    document.addEventListener('input', changedScope, true);
    document.addEventListener('change', changedScope, true);
    document.addEventListener('click', (event) => {
      // Native selectors and account menus can change SPA scope without an input event.
      if (event.isTrusted && event.target.closest?.('a,button,md-select,[role="button"],[role="option"],[role="menuitem"]'))
        changedScope(event);
    }, true);
    document.addEventListener('visibilitychange', () => { if (document.hidden) changedScope(); });
    for (const event of ['pagehide', 'popstate', 'hashchange'])
      globalThis.addEventListener?.(event, changedScope);
    const forceLabel = el(tools, 'label'), force = el(forceLabel, 'input');
    force.type = 'checkbox';
    forceLabel.append(' 本次重新读取');
    const stop = el(header, 'button', '中止读取');
    stop.hidden = true;
    stop.onclick = () => {
      stopModRead();
      stop.disabled = true;
      say('正在中止，未完成的读取不会覆盖本机快照。');
    };
    async function readMod(fn, refresh = false) {
      stop.disabled = false;
      stop.hidden = false;
      const reload = refresh || force.checked;
      force.checked = false;
      force.disabled = true;
      try {
        await fn(reload);
      } finally {
        force.disabled = false;
        stop.hidden = true;
      }
    }
    const file = el(tools, 'input');
    file.type = 'file';
    file.multiple = true;
    file.accept = '.json';
    file.hidden = true;
    action('导入 Amazon 文件', () => file.click());
    file.onchange = () =>
      run(async () => {
        const files = [...file.files];
        file.value = '';
        const incoming = [],
          history = [];
        for (const f of files) {
          const x = JSON.parse(await f.text());
          if (
            !['mod-amazon-1', 'mod-amazon-2'].includes(x.format) ||
            !Array.isArray(x.packs) ||
            !Array.isArray(x.pending ?? []) ||
            !(x.packs.length || x.pending?.length) ||
            ![...x.packs, ...(x.pending ?? [])].every((p) => p.source === x.source)
          )
            fail('非本助手的 Amazon 文件');
          if (x.pending?.some(r => r.status === '待核物流'))
            fail('预核文件仅用于本机工作台按地址分流。发货后请导出正式来源。');
          incoming.push(...x.packs);
          history.push(...(x.pending ?? []));
        }
        const db = load(),
          packs = merge(db.packs, incoming);
        commit({ ...db, packs, pending: mergePending(db.pending, history) });
        say(
          '待补物流 ' +
            pendingCount(history) +
            ' · 读取 ' +
            incoming.length +
            ' 条 · 净新增 ' +
            (packs.length - db.packs.length) +
            ' 个包裹',
        );
      });
    for (const [kind, label] of [
      ['locations', '同步仓库地址'],
      ['lines', '同步收货'],
      ['orders', '同步报单'],
    ]) {
      action(label, () => readMod(async refresh => {
        if (kind === 'locations' && !page(kind)) {
          checkModRead();
          openWarehouseBook();
          say('本页没有完整分页仓库表。可勾选仓库用于分流，原 Locations 快照保留。');
          return;
        }
        await syncModTable(kind, refresh);
      }), kind === 'lines');
    }
    action('同步 Commit', async () => {
      if (prices.value !== 'pricing') {
        prices.value = 'pricing';
        say('请选择收货月份后再点同步 Commit');
        return;
      }
      await readMod((refresh) => syncPrices(month.value, refresh));
    });
    action('刷新所选月历史', async () => {
      if (prices.value !== 'pricing' || !month.value) fail('请在 Commit 核价中选择具体月份');
      await readMod((refresh) => syncPrices(month.value, refresh), true);
    });
    action('记录当前 Deal', () => {
      const deal = parseDeal(location.pathname, document.body.innerText),
        db = load();
      commit({ ...db, deals: [...(db.deals || []).filter((d) => d.id !== deal.id), deal] });
      prices.value = 'pricing';
      say('已保存同 Deal 的 ' + deal.upcs.length + ' 个 UPC · 仅作同期参考，不使用页面现价');
    });
    action('导出核价', () => {
      const db = load();
      download('MOD-prices-' + Date.now(), auditMonth(db, month.value));
    });
    action('导出核对明细', () => download('MOD-review-' + Date.now(), reconcile(load())));
  }
  for (const s of ['全部', '双方均有', '待核对', '少收或多收', '仅 Amazon', '仅 MOD']) option(mode, s, s);
  mode.hidden = amazon;
  function renderPrices(db) {
    const previous = month.value;
    month.replaceChildren();
    option(month, '', '全部收货月份');
    const months = unique(db.lines.map((l) => l.day?.slice(0, 7)))
      .sort()
      .reverse();
    for (const m of months) option(month, m, m);
    month.value = months.includes(previous) ? previous : '';
    const rows = auditMonth(db, month.value);
    const counts = ['核价一致', '未绑定 Commit', '承诺价差', '待核价'].map((state) => {
      const part = rows.filter((r) => r.state === state);
      return state + ' ' + sum(part, 'qty') + ' 件 ' + fmt(sum(part, 'total'));
    });
    el(
      stats,
      'p',
      '按 MOD 收货月 · ' + sum(rows, 'qty') + ' 件 ' + fmt(sum(rows, 'total')) + '\n' + counts.join('　'),
    );
    const suspects = rows.filter((r) => r.suspectedOnePercent);
    if (suspects.length)
      el(
        stats,
        'p',
        '未绑定中 ' +
          suspectLabel +
          ' · ' +
          sum(suspects, 'qty') +
          ' 件 · 参考差额 ' +
          fmt(sum(suspects, 'referenceDelta')) +
          '（待确认，不计入承诺价差）',
      );
    const visible = rows.filter(
      (r) =>
        (!priceState.value ||
          priceState.value === r.state ||
          (priceState.value === suspectLabel && r.suspectedOnePercent)) &&
        JSON.stringify(r).toLowerCase().includes(search.value.trim().toLowerCase()),
    );
    el(list, 'small', '核价明细 ' + visible.length + ' 行 · 金额含佣金 · 差额为应收减入账 · 点击展开依据');
    for (const r of visible) {
      const d = el(list, 'details'),
        s = el(d, 'summary');
      el(
        s,
        'b',
        r.state +
          (r.suspectedOnePercent ? ' · ' + suspectLabel : '') +
          (r.groupId ? ' · GROUP ' + r.groupId : ''),
        r.state === '核价一致' ? 'ok' : '',
      );
      el(s, 'span', r.name);
      el(s, 'span', r.qty + ' × ' + fmt(r.unit) + ' · #' + r.receipt);
      el(
        s,
        'span',
        r.referenceDelta != null
          ? '参考差额 ' + fmt(r.referenceDelta)
          : r.delta == null
            ? '差额待核'
            : '差额 ' + fmt(r.delta),
      );
      el(
        d,
        'div',
        r.reason +
          ' · 入账 ' +
          fmt(r.total) +
          ' · 承诺单价 ' +
          fmt(r.commitUnit) +
          ' · 应收 ' +
          fmt(r.expected),
      );
      el(
        d,
        'small',
        (r.day || '日期待同步') + ' · UPC ' + (r.upc || '待同步') + ' · ' + r.raw + ' · 明细 ' + r.id,
      );
      el(
        d,
        'small',
        '实际商品价 ' +
          fmt(r.price) +
          ' + 佣金 ' +
          fmt(r.commission) +
          ' · 履约历史收货单价 ' +
          fmt(r.historyUnit),
      );
      if (r.referenceNote) el(d, 'small', '参考待核 · ' + r.referenceNote);
      if (r.referenceUnit != null)
        el(
          d,
          'div',
          '同 Deal 参考单价 ' +
            fmt(r.referenceUnit) +
            ' · 参考差额 ' +
            fmt(r.referenceDelta) +
            ' · 仅作参考，历史报价及扣款规则待确认',
        );
      if (r.dealReadAt) el(d, 'small', 'Deal 清单记录于 ' + r.dealReadAt);
      for (const c of r.referenceSources || [])
        el(
          d,
          'small',
          c.name +
            ' · UPC ' +
            c.upc +
            ' · GROUP ' +
            c.groupId +
            ' · ' +
            c.from +
            ' 至 ' +
            c.to +
            ' · ' +
            fmt(c.unit),
        );
      if (r.period)
        el(
          d,
          'small',
          '承诺 ' + r.period + ' · 商品价 ' + fmt(r.commitPrice) + ' + 佣金 ' + fmt(r.commitCommission),
        );
      if (r.historyAt) el(d, 'small', '历史读取时间 ' + new Date(r.historyAt).toLocaleString());
    }
  }
  function editDestination(box, row) {
    el(box, 'button', '核对收货地址').onclick = () =>
      run(() => {
        const input = prompt(
          '仅输入该包裹的收货街道、单元、城市、州缩写、邮编。请勿填写姓名或电话。留空可撤销地址。',
          row.destination || '',
        );
        if (input === null) return;
        const destination = addressKey(input);
        if (input.trim() && !destination) fail('地址不完整，请按街道、单元、城市、州缩写、邮编填写');
        const db = load(),
          kind = row.tracking ? 'packs' : 'pending';
        const identity = (r) => (kind === 'packs' ? keyOf(r) : pendingKey(r) + '/' + r.copy);
        const target = db[kind].find((r) => identity(r) === identity(row));
        if (!target || target.destination !== row.destination) fail('记录已更新，请重新打开面板');
        target.destination = destination;
        commit(db);
        say('已更新本条收货地址，按当前仓库清单重新比对');
      });
  }
  let platformFilter = '';
  function render() {
    const db = load(),
      pending = db.pending || [],
      sources = unique([...db.packs, ...pending].map((p) => p.source)),
      old = scope.value;
    scope.replaceChildren();
    option(scope, '', '全部来源');
    for (const s of sources) option(scope, s, s + ' · ' + db.packs.filter((p) => p.source === s).length);
    if (sources.includes(old)) scope.value = old;
    const valid = db.lines.filter((l) => l.void === false);
    stats.replaceChildren();
    el(
      stats,
      'p',
      'Amazon 已采集（含待确认及其他地址）  ' +
        sources.length +
        ' 个来源 / ' +
        db.packs.length +
        ' 个包裹' +
        (amazon
          ? ' · 待补物流 ' + pending.length + ' 组'
          : '　 MOD  ' +
            new Set(valid.map((l) => l.receipt)).size +
            ' 张收货单 / ' +
            valid.length +
            ' 行 / ' +
            sum(valid, 'qty') +
            ' 件 / ' +
            fmt(sum(valid, 'total')) +
            '\n收货 ' +
            (db.linesAt || '未同步') +
            '　报单 ' +
            db.orders.length +
            ' 条 ' +
            (db.ordersAt || '未同步') +
            '　作废或状态未知 ' +
            (db.lines.length - valid.length) +
            ' 行'),
    );
    list.replaceChildren();
    const pricing = !amazon && prices.value === 'pricing';
    month.hidden = priceState.hidden = !pricing;
    mode.hidden = amazon || pricing;
    scope.hidden = pricing;
    if (pricing) {
      renderPrices(db);
      return;
    }
    if (!amazon && !month.options?.length) {
      option(month, '', '全部收货月份');
    }
    const inScope = (r) =>
      (!scope.value || r.source === scope.value) &&
      JSON.stringify(r).toLowerCase().includes(search.value.trim().toLowerCase());
    if (amazon) {
      const records = [...db.packs, ...pending];
      const visible = records.filter(inScope);
      if (visible.length) {
        const known = receiverRules(db.locations);
        const bySource = new Map(), byNumber = new Map();
        for (const row of records) {
          if (!bySource.has(row.source)) bySource.set(row.source, []);
          bySource.get(row.source).push(row);
          if (row.tracking) {
            const key = normalizeTracking(row.tracking);
            byNumber.set(key, (byNumber.get(key) || 0) + 1);
          }
        }
        for (const [source, rows] of bySource) bySource.set(source, receiverIndex(rows));
        el(stats, 'small', '本机记录 · ' + receiverWords().hint);
        const actions = parcelTools(el(stats, 'div'), known, { filter: platformFilter,
          changed(value) { platformFilter = value; list.hidden = !!value; },
        });
        const overview = el(stats, 'div');
        Object.assign(overview.style, { maxHeight: '220px', overflowY: 'auto' });
        for (const row of visible) {
          const line = el(overview, 'div', row.source + ' · ' + (row.tracking ||
            '…' + (row.order || '').slice(-7) + ' · 待补物流') + ' · ');
          line.style.padding = '3px 0';
          const conflict = row.tracking && byNumber.get(normalizeTracking(row.tracking)) > 1;
          actions.add(line, line, { ...row, destination: conflict ? null : receiverForRow(row, bySource.get(row.source)) });
        }
        actions.applyFilter();
      } else list.hidden = false;
    } else
      el(
        stats,
        'p',
        '仓库 ' +
          (db.locations?.length || 0) +
          ' 个 · ' +
          (db.locationsAt || '请先同步仓库地址') +
          ' · 寄往 MOD ' +
          db.packs.filter((p) => route(p, db.locations) === '寄往 MOD').length +
          ' 个有单号包裹',
      );
    if (amazon || [0, 2].includes(mode.selectedIndex)) {
      for (const state of ['地址待确认', '与仓库不符']) {
        const held = [...db.packs, ...pending].filter((r) => inScope(r) && route(r, db.locations) === state);
        if (!held.length) continue;
        const block = el(list, 'details');
        el(
          block,
          'summary',
          (amazon ? (!db.locations?.length ? '待分流' :
            state === '与仓库不符' ? '未匹配 MOD 仓库' : state) : state) +
            ' · ' + held.length + (amazon ? ' 条 · 未计入 MOD 对账，按地址分流请在工作台复核' : ' 条 · 未计入收货对账'),
        ).style.display = 'list-item';
        for (const r of held) {
          const box = el(block, 'article');
          el(
            box,
            'div',
            [r.source, r.tracking, r.order || r.orders?.join(' / '), r.status, r.destination || '缺收货地址']
              .filter(Boolean)
              .join(' · '),
          );
          for (const i of r.items) el(box, 'div', (i.quantity ?? '?') + ' × ' + i.name + ' · ' + i.asin);
          editDestination(box, r);
        }
      }
    }
    const waiting = pending.filter((r) => inScope(r) && route(r, db.locations) === '寄往 MOD');
    if (waiting.length && (amazon || [0, 2, 4].includes(mode.selectedIndex))) {
      const block = el(list, 'details');
      el(block, 'summary', '待补物流 · ' + pendingCount(waiting)).style.display = 'list-item';
      el(block, 'small', '仅记录 Amazon 已送达商品。无物流依据，不计入已匹配或少收。');
      for (const r of waiting) {
        const box = el(block, 'article');
        el(box, 'div', r.source + ' · ' + r.order + ' · ' + r.status + ' · ' + r.destination);
        editDestination(box, r);
        for (const i of r.items) el(box, 'div', (i.quantity ?? '?') + ' × ' + i.name + ' · ' + i.asin);
      }
    }
    const rows = reconcile(amazon ? { ...db, orders: [], lines: [] } : db);
    const visible = rows.filter((r) => {
      if (scope.value && !r.packs.some((p) => p.source === scope.value)) return false;
      if (amazon && !r.packs.length) return false;
      if (
        !amazon &&
        ![
          true,
          r.packs.length && r.lines.length,
          r.status !== '数量与型号一致',
          /少收|多收/.test(r.status),
          r.packs.length && !r.lines.length,
          !r.packs.length,
        ][mode.selectedIndex]
      )
        return false;
      return JSON.stringify(r).toLowerCase().includes(search.value.trim().toLowerCase());
    });
    if (!amazon || visible.length) {
      el(list, 'small', (amazon ? '匹配 MOD 仓库 ' : '显示 ') + visible.length +
        ' 组 · 点击展开商品及订单号' + (amazon ? '' : ' · 数量按 Amazon → MOD 显示'));
    } else if (!list.children.length) {
      el(list, 'small', db.packs.length || pending.length ? '当前筛选没有匹配的记录' : '暂无本地包裹记录');
    }
    for (const r of visible) {
      const d = el(list, 'details'),
        s = el(d, 'summary'),
        a = r.packs[0];
      const status = a?.review && /^未见(报单或)?收货$/.test(r.status) ? '订单待复核' : r.status;
      el(
        s,
        'b',
        amazon ? (a.review ? '订单待复核' : '已采集') : status,
        (amazon ? !a.review : r.status === '数量与型号一致') ? 'ok' : '',
      );
      el(s, 'span', r.tracking || '待拆分');
      el(
        s,
        'span',
        r.packs.map((p) => p.source).join(', ') +
          ' ' +
          (r.shipped ?? '—') +
          (amazon ? ' 件' : ' → ' + (r.received ?? '—')),
      );
      el(s, 'span', fmt(amazon ? (a.amount == null ? null : Math.round(a.amount * 100)) : r.total));
      for (const p of r.packs) {
        const box = el(d, 'article');
        el(box, 'small', '寄往 MOD · ' + p.destination);
        editDestination(box, p);
        el(
          box,
          'div',
          p.source +
            ' · ' +
            (p.orders.join(' / ') || '订单待识别') +
            ' · 商品小计 ' +
            fmt(p.amount == null ? null : Math.round(p.amount * 100)),
        );
        for (const i of p.items) el(box, 'div', (i.quantity ?? '?') + ' × ' + i.name + ' · ' + i.asin);
      }
      for (const o of r.orders) el(d, 'small', '报单 ' + o.id + ' · ' + o.status + ' · Receipt ' + o.receipt);
      for (const l of r.lines) {
        const box = el(d, 'article');
        el(box, 'div', l.qty + ' × ' + l.name + ' · ' + fmt(l.total) + (l.error ? ' 金额异常' : ''));
        el(
          box,
          'small',
          'Receipt ' +
            l.receipt +
            ' / ' +
            l.id +
            ' · ' +
            l.raw +
            ' · 价格 ' +
            fmt(l.price) +
            '　佣金 ' +
            fmt(l.commission) +
            '　税 ' +
            fmt(l.tax) +
            '　单件 ' +
            fmt(l.unit),
        );
        if (r.packs.length === 1) {
          const pick = el(box, 'select');
          option(pick, '', '确认对应 ASIN（同名 MOD 商品共用）');
          const current = Object.hasOwn(db.mapping, l.name) ? db.mapping[l.name] : '';
          for (const asin of unique([current, ...a.items.map((i) => i.asin)]))
            option(pick, asin, asin + ' ' + (a.items.find((i) => i.asin === asin)?.name || ''));
          pick.value = current;
          pick.onchange = () =>
            run(() => {
              const data = load();
              data.mapping = { ...data.mapping, [l.name]: pick.value };
              commit(data);
              say('已更新同名商品映射 · ' + l.name + ' ' + pick.value);
            });
        }
      }
    }
  }
  search.oninput = scope.onchange = mode.onchange = render;
  open.onclick = () => {
    if (!amazon && modAccessPage.test(location.pathname)) return;
    if (windowControls.suspended() && panel.hidden) return windowControls.restore();
    if (!panel.hidden) return;
    panel.hidden = false;
    if (modal && typeof modal.showModal === 'function') {
      // Keep the invoker focusable for the browser's native return focus.
      modal.showModal();
    } else {
      modal?.classList.add('fallback');
      open.hidden = true;
    }
    render();
  };
  say(
    amazon
      ? '导出此来源 → 本机工作台「按地址分流」。Buying Group 查重请追加 Carrier 历史，MOD 收货请在 MOD 页面核对。'
      : '未导入全部来源前，未匹配不代表丢件。',
  );
})();
