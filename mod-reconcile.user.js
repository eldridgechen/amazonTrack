// ==UserScript==
// @name         MOD 对账助手 · Amazon 多账号
// @namespace    https://github.com/eldridgechen/amazonTrack/mod
// @version      1.3.0
// @description  独立采集 Amazon 包裹，离线合并隔离浏览器数据，核对 MaxOutDeals 收货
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
  function normalizeTracking(value) {
    return text(value)
      .toUpperCase()
      .replace(/^(TBA\d+)SEE$/, '$1');
  }

  // 这是参考脚本成功使用的字段。不得用页面上其他文本或链接猜测单号。
  function trackingFromDeliveryCard(doc) {
    const field = doc.querySelector('.pt-delivery-card-trackingId');
    if (!field) return '';

    const raw = text(field.textContent);
    const labelled = raw.match(/(?:tracking\s*(?:id|number|#)?|运单号|追踪号)\s*[:#-]\s*([^\s]+)/i);
    // 未带标签时仅采用该专用字段的完整文本，不能从链接、订单号或其他页面文字推测。
    return normalizeTracking(labelled ? labelled[1] : raw.replace(/^[^:：]+[:：]\s*/, ''));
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

  function findOrderCards() {
    const cards = [...document.querySelectorAll('[data-order-id], .yohtmlc-order-card, .a-box-group')];
    return cards.filter((card) => !cards.some((parent) => parent !== card && parent.contains(card)));
  }

  function packageLinks() {
    const seen = new Map();
    for (const card of findOrderCards()) {
      for (const link of card.querySelectorAll('a[href]')) {
        if (!isTrackingLink(link)) continue;
        const owner = link.closest('[data-order-id], .yohtmlc-order-card') || card;
        const ids = orderIds(owner.getAttribute('data-order-id') || owner.innerText);
        const fallbackOrder = ids.length === 1 ? ids[0] : '';
        const url = sameOrigin(link.href);
        if (!url) continue;
        if (!seen.has(url)) seen.set(url, { url, fallbackOrder });
        else if (seen.get(url).fallbackOrder !== fallbackOrder) seen.get(url).fallbackOrder = '';
      }
    }
    // Supports running directly on an individual progress-tracker page.
    if (!seen.size && /progress-tracker/i.test(location.pathname)) {
      seen.set(location.href, { url: location.href, fallbackOrder: '' });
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
      const item = { ...pkg, name: pkg.name || product?.name || '', price: null };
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
  async function fetchDocument(url) {
    const response = await fetch(url, { credentials: 'include', redirect: 'follow' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (/\/checkpoint\//i.test(response.url || '')) throw new Error('Amazon 需要人工验证');
    if (!sameOrigin(response.url || url) || /(?:signin|captcha)/i.test(response.url || ''))
      throw new Error('读取失败');
    return new DOMParser().parseFromString(await response.text(), 'text/html');
  }
  async function resolveAmount(doc, orderCache = new Map()) {
    const packages = packageItems(doc),
      products = [];
    const orderDiagnostics = [];
    let failed = false;
    for (const [id, url] of packageOrderLinks(doc)) {
      try {
        if (!orderCache.has(id)) {
          const orderDoc = await fetchDocument(url);
          const parsed = orderItems(orderDoc, id);
          const productImageLinks = [...orderDoc.querySelectorAll(PRODUCT_LINK)].filter((a) =>
            a.querySelector('img'),
          ).length;
          orderCache.set(id, { parsed, productImageLinks, destination: shippingAddress(orderDoc) });
        }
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
      } catch (_) {
        failed = true;
        orderDiagnostics.push({ failed: true });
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
      .replace(/\bROAD\b/g, 'RD')
      .replace(/\bCIRCLE\b/g, 'CIR')
      .replace(/\bSTREET\b/g, 'ST')
      .replace(/\bAVENUE\b/g, 'AVE')
      .replace(/\b(?:APT|SUITE|STE|UNIT)\b\s*#?\s*|#\s*/g, 'UNIT ')
      .replace(/\bUNIT ([A-Z])[- ](\d+)\b/g, 'UNIT $1$2');
    return /^\d+[A-Z]? [A-Z0-9 '-]+ [A-Z][A-Z '-]* [A-Z]{2} \d{5}$/.test(s) &&
      s.length <= 180 &&
      !/\d{5} .*\d{5}$/.test(s.slice(s.indexOf(' ')))
      ? s
      : '';
  }
  function shippingAddress(root) {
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
        if (!key) return '';
        addresses.push(key);
      }
    }
    return unique(addresses).length === 1 ? addresses[0] : '';
  }
  function packageAddress(doc, ids, cache) {
    const direct = shippingAddress(doc);
    const orders = ids.map((id) => cache.get(id)?.destination);
    if (orders.some((a) => a && direct && a !== direct)) return '';
    if (ids.length > 1 && (!orders.every(Boolean) || unique(orders).length !== 1)) return '';
    return direct || orders[0] || '';
  }
  function mergeAddress(a, b) {
    if (a && b && a !== b) fail('同一记录收货地址冲突，原数据保留，请核实地址');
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
  function warehouse(r, id) {
    const street = [r.ADDRESS, r.ADDRESS2, r.APT && r.APT !== 'N/A' ? 'UNIT ' + r.APT : '']
      .filter((v) => v && v !== 'N/A')
      .join(' ');
    const key = addressKey([street, r.CITY, r.STATE, r.ZIP, r.COUNTRY].join(' '));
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
  function merge(old, incoming) {
    const index = new Map(old.map((p) => [keyOf(p), p]));
    for (const p of incoming) {
      validatePack(p);
      const q = index.get(keyOf(p));
      if (q && signature(q) !== signature(p))
        fail(p.source + ' · ' + p.tracking + ' 明细冲突，保留原数据。请核实后再导入');
      index.set(
        keyOf(p),
        q
          ? {
              ...q,
              destination: mergeAddress(q.destination, p.destination),
              orders: unique([...q.orders, ...p.orders]),
              review: q.review && p.review,
            }
          : p,
      );
    }
    return [...index.values()];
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
  async function extract(source, progress) {
    if (!validAlias(source)) fail('请使用 1–32 位字母、汉字、数字、点、横线或下划线作为来源别名');
    const links = packageLinks(),
      cache = new Map(),
      incoming = [],
      errors = [];
    const { pending, cancelled } = historyRows(source, errors);
    if (!links.length && !pending.length && !cancelled && !errors.length)
      fail('未找到物流链接或历史配送记录，请等待订单加载完成');
    for (const [j, l] of links.entries()) {
      progress('读取当前页包裹 ' + (j + 1) + ' / ' + links.length);
      try {
        const doc = await fetchDocument(l.url),
          tracking = trackingFromDeliveryCard(doc);
        if (!validTrack(tracking)) fail('未显示有效物流号，请在发货后重试');
        const { items, amount } = await resolveAmount(doc, cache),
          order = packageOrders(doc, l.fallbackOrder);
        incoming.push(
          validatePack({
            source,
            tracking,
            orders: order.ids,
            destination: packageAddress(doc, order.ids, cache),
            review: order.confidence !== '已确认',
            amount,
            items: items.map(({ asin, name, quantity, price }) => ({
              asin: asin || '',
              name,
              quantity: quantity ?? null,
              price,
            })),
          }),
        );
      } catch (e) {
        errors.push('#' + (j + 1) + ' ' + e.message);
        if (e.message.includes('人工验证')) {
          errors.push('剩余未尝试 ' + (links.length - j - 1) + ' 条');
          break;
        }
      }
    }
    return { incoming: merge([], incoming), errors, pending, cancelled };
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
  async function until(fn, msg) {
    for (let i = 0; i < 80; i++) {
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
    btn.click();
    const dialog = await until(() => {
      const d = visibleDialogs().find((el) => el.innerText.includes('COMMITMENT HISTORY:'));
      return d && d.innerText.includes('COMMIT:') && d;
    }, '等待 Commitment History 超时');
    try {
      return parseHistory(dialog.innerText, upc);
    } finally {
      const ok = [...dialog.querySelectorAll('button')].find((b) => text(b.innerText) === 'OK');
      if (!ok) fail('请手动关闭履约历史');
      ok.click();
      await until(() => !dialog.isConnected || !visibleDialogs().includes(dialog), '履约历史未关闭');
      await delay(400);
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
    const wanted = historyTargets(load(), month, refresh);
    if (!wanted.size) {
      say('无需请求新历史。缺少 UPC 的行请复核收货记录。');
      return;
    }
    let saved = 0;
    await scan(
      'commits',
      (s) => say(s + ' · 已保存 ' + saved + ' 份履约历史'),
      async (row, r) => {
        if (wanted.has(r.UPC)) {
          say('读取履约历史 · ' + r.ITEM + ' · 还需 ' + wanted.size + ' 种');
          const history = await readCommitment(row, r.UPC);
          const latest = load();
          commit({ ...latest, histories: { ...latest.histories, [r.UPC]: history } });
          saved++;
          wanted.delete(r.UPC);
        }
        return !wanted.size;
      },
    );
    say('已保存 ' + saved + ' 份履约历史 · 未找到 ' + wanted.size + ' 个 UPC。未找到不等于未绑定。');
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
    const tracks = unique(raw.split(/[\s,;]+/).map(normalizeTracking));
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
    for (const table of document.querySelectorAll('table')) {
      if (!table.offsetWidth || !table.rows.length) continue;
      const headers = Array.from(table.rows[0].cells, (c) => text(c.innerText).toUpperCase());
      if (!fields.every((k) => headers.includes(k))) continue;
      const next = [...document.querySelectorAll('button[aria-label="Next"]')].find((b) => b.offsetWidth);
      const m = next?.parentElement.innerText.match(/([\d,]+)\s*-\s*([\d,]+)\s+of\s+([\d,]+)/i);
      if (!m) return;
      const [start, end, total] = m.slice(1).map((s) => Number(s.replaceAll(',', '')));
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
      return {
        start,
        end,
        total,
        rows,
        nodes,
        next,
        first: next.parentElement.querySelector('button[aria-label="First"]'),
      };
    }
  }
  async function scan(kind, progress, visit) {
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
    async function move(button, start, previous) {
      if (!button || button.disabled) fail('无法翻页');
      button.click();
      let last = '';
      for (let i = 0; i < 60; i++) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        const x = page(kind);
        if (!x || x.start !== start || x.rows[0].ID === previous) continue;
        if (x.total !== count) fail('分页总数发生变化，请重新同步');
        const hash = JSON.stringify(x.rows);
        if (last === hash) return x;
        last = hash;
      }
      fail('翻页超时，请重试');
    }
    if (p.start !== 1) p = await move(p.first, 1, p.rows[0].ID);
    while (true) {
      for (const [i, row] of p.rows.entries()) {
        const r = parseRow(row, kind);
        if (all.has(r.id)) fail('分页记录重复，请重试');
        all.set(r.id, r);
        if (visit && (await visit(p.nodes[i], row))) return [...all.values()];
      }
      progress('已读取 ' + all.size + ' / ' + count + '，请勿切换页面');
      if (all.size === count) return [...all.values()];
      p = await move(p.next, all.size + 1, p.rows[0].ID);
    }
  }
  // Offline tracking reconciliation.
  function group(rows, key) {
    const m = new Map();
    for (const r of rows) {
      const k = r[key];
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    }
    return m;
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
    const result = [];
    for (const tracking of new Set([...a.keys(), ...b.keys(), ...o.keys()])) {
      const packs = a.get(tracking) || [],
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
  const amazon = location.hostname === 'www.amazon.com';
  const KEY = 'mod-offline-v1';
  const load = () => GM_getValue(KEY, { packs: [], lines: [], orders: [], mapping: {} });
  const host = document.createElement('div');
  host.id = 'mod-local-reconciliation';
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
    #open,section{position:fixed;z-index:2147483645;box-shadow:0 10px 38px #123b4933}
    #open{bottom:82px;right:18px;padding:11px 16px}
    section{right:2vw;bottom:5vh;width:min(1050px,96vw);max-height:88vh;overflow:auto;background:#fff;border-radius:16px;border:1px solid #ccdce0;padding:20px}
    header,nav{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px}
    strong{font-size:19px;margin-right:auto}small{display:block;color:#546a75;margin:4px 0}
    p{padding:10px;background:#edf6f5;border-radius:8px;white-space:pre-wrap;overflow-wrap:anywhere}
    details{border-top:1px solid #dfe8eb;padding:10px 0;overflow-wrap:anywhere}
    summary{display:grid;grid-template-columns:2fr 2fr 1.4fr 1fr;gap:8px;cursor:pointer}
    b{color:#925016}.ok{color:#007467}select{max-width:100%} input{max-width:100%}
    article{padding:10px 12px;background:#f6f9fa;margin:6px 0;border-radius:8px}
    @media(max-width:650px){summary{grid-template-columns:1fr 1fr}}
  `,
  );
  const open = el(root, 'button', 'MOD 对账', 'primary');
  open.id = 'open';
  const panel = el(root, 'section');
  panel.hidden = true;
  const header = el(panel, 'header');
  el(header, 'strong', amazon ? 'Amazon · 包裹采集' : 'MaxOutDeals · 收货对账');
  el(header, 'small', '本地数据 · v1.3.0');
  el(header, 'button', '关闭').onclick = () => {
    panel.hidden = true;
    open.hidden = false;
  };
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
  const say = (s) => (note.textContent = s);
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
    el(tools, 'button', label, primary ? 'primary' : '').onclick = () => run(fn);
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
  const alias = el(tools, 'input');
  alias.placeholder = '此浏览器的来源别名';
  alias.value = GM_getValue('mod-source', '');
  alias.hidden = !amazon;
  if (amazon) {
    hint.textContent =
      '只读取当前已加载页面。导出含标准化收货地址，包含其他目的地。每个隔离浏览器使用唯一且固定的别名，翻页后再次采集。导出文件含订单明细，请私下保管。';
    action(
      '采集当前页',
      async () => {
        const source = alias.value.trim();
        if (load().packs.some((p) => p.source === source) && source !== GM_getValue('mod-source', ''))
          fail('别名已存在，请确认来源');
        const { incoming, errors, pending, cancelled } = await extract(source, say);
        const db = load();
        if (incoming.length || pending.length) {
          const packs = merge(db.packs, incoming);
          commit({ ...db, packs, pending: mergePending(db.pending, pending) });
          GM_setValue('mod-source', source);
        }
        say(
          '本页保存 ' +
            incoming.length +
            ' 个包裹 · 待补物流 ' +
            pendingCount(pending) +
            ' · 跳过取消 ' +
            cancelled +
            ' 单 · 未读取 ' +
            errors.length +
            ' 条 ' +
            errors.join(' / '),
        );
      },
      true,
    );
    action('导出此来源', () => {
      const source = alias.value.trim(),
        packs = load().packs.filter((p) => p.source === source);
      const pending = (load().pending || []).filter((r) => r.source === source);
      if ((!packs.length && !pending.length) || source !== GM_getValue('mod-source', ''))
        fail('请先采集该来源');
      download('Amazon-' + source + '-' + Date.now(), { format: 'mod-amazon-2', source, packs, pending });
      say('已生成 ' + packs.length + ' 个包裹，无物流原始记录 ' + pendingCount(pending));
    });
  } else {
    hint.textContent =
      '在 Deals → Locations 清除筛选并同步仓库地址。在 Receiving Analytics → Received Items 同步收货，在 Order Management → Tracking 同步报单。切到 Commit 核价选择月份，在 Commitments → View 读取实际 GROUP。';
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
      action(
        label,
        async () => {
          const rows = await scan(kind, say),
            db = load(),
            ids = new Set(rows.map((r) => r.id));
          if ((db[kind] || []).some((r) => !ids.has(r.id)))
            fail('缺少上次记录，请清除筛选并核实范围。原快照保留');
          commit({ ...db, [kind]: rows, [kind + 'At']: new Date().toLocaleString() });
          say('同步完成 · ' + rows.length + ' 条，范围为当前筛选下全部分页');
        },
        kind === 'lines',
      );
    }
    action('同步 Commit', async () => {
      if (prices.value !== 'pricing') {
        prices.value = 'pricing';
        say('请选择收货月份后再点同步 Commit');
        return;
      }
      await syncPrices(month.value, false);
    });
    action('刷新所选月历史', async () => {
      if (prices.value !== 'pricing' || !month.value) fail('请在 Commit 核价中选择具体月份');
      await syncPrices(month.value, true);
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
          ? ''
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
    if (!amazon)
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
          (amazon && !db.locations?.length ? '待 MOD 端比对' : state) +
            ' · ' +
            held.length +
            ' 条 · 未计入收货对账',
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
    el(
      list,
      'small',
      '显示 ' + visible.length + ' 组 · 点击展开商品及订单号' + (amazon ? '' : ' · 数量按 Amazon → MOD 显示'),
    );
    for (const r of visible) {
      const d = el(list, 'details'),
        s = el(d, 'summary'),
        a = r.packs[0];
      el(
        s,
        'b',
        amazon ? (a.review ? '订单待复核' : '已采集') : r.status,
        r.status === '数量与型号一致' || amazon ? 'ok' : '',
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
    open.hidden = true;
    panel.hidden = false;
    render();
  };
  say(
    amazon
      ? '同一浏览器采集后可直接在 MOD 查看。其他浏览器请导出后导入。'
      : '未导入全部来源前，未匹配不代表丢件。',
  );
})();
