// ==UserScript==
// @name         AmazonTrack Desktop · MOD 原站辅助
// @namespace    https://github.com/eldridgechen/amazonTrack/desktop
// @version      0.2.2
// @description  在 MOD 成员页面定位 Deal 及填写位置，按需复制单项内容，交由用户手工粘贴和提交。
// @match        https://www.maxoutdeals.com/p/*
// @exclude      https://www.maxoutdeals.com/p/home/*
// @exclude      https://www.maxoutdeals.com/p/simple/*
// @exclude      https://www.maxoutdeals.com/p/login/*
// @grant        none
// @noframes
// @run-at       document-idle
// ==/UserScript==

(() => {
  'use strict';

  class AssistError extends Error {}

  const origin = 'https://www.maxoutdeals.com';
  const bidi = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u206f]/;
  const normalize = value => String(value || '').replace(/\s+/g, ' ').trim();
  const active = /^\/p\/it@deals(?:\/_fast\/\d+)?(?:\/_version\/[\w.+=-]+)?\/?$/;
  const tracking = /^\/p\/it@orders-all(?:\/_fast\/\d+)?(?:\/_version\/[\w.+=-]+)?\/?$/;
  const detail = /^\/p\/it@deals\/_arg\/([a-zA-Z0-9_+-]{1,512}(?:=|%3[Dd]){0,2})(?:\/_version\/[a-zA-Z0-9_+-][\w.+=-]*)?\/?$/;
  const wizardHint = /^enter or paste tracking numbers, one per line(?:\.?(?:\s+Any invalid entry or a tracking number already in our system will simply be ignored\.*)?)$/i;

  function visible(node) {
    if (!node?.isConnected || !node.getClientRects().length) return false;
    for (let el = node; el; el = el.parentElement) {
      const style = getComputedStyle(el);
      if (el.hasAttribute('hidden') || el.hasAttribute('inert') || el.getAttribute('aria-hidden') === 'true' ||
          style.visibility === 'hidden' || style.visibility === 'collapse' ||
          style.display === 'none' || style.opacity === '0') return false;
    }
    return true;
  }

  function* markers(pattern) {
    const walker = document.createTreeWalker(document.body, 4);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent || parent.closest('script,style,template,noscript,input,textarea,select,[contenteditable]')) continue;
      if (pattern.test(normalize(node.data)) && visible(parent)) yield node;
    }
  }

  function memberPage() {
    if (location.origin !== origin || !/^\/p\/[\w@-]+(?:\/|$)/i.test(location.pathname) ||
        /\/(?:home|simple|log[-_]?in|log[-_]?out|sign[-_]?in|register|signup|password|auth|payment|checkout)(?:\/|$)/i.test(location.pathname))
      return false;
    const labels = new Set();
    for (const el of document.querySelectorAll('a,button,[role="button"],[role="menuitem"],md-menu-item')) {
      const label = normalize(el.innerText || el.getAttribute('aria-label')).toLowerCase()
        .replace(/^power_settings_new\s*/, '');
      if (/^(?:sign ?in|log ?in|log ?out|sign ?out|commitments|order management)$/.test(label) && visible(el))
        labels.add(label.replace(/\s/g, ''));
    }
    if (labels.has('signin') || labels.has('login')) return false;
    if (labels.has('logout') || labels.has('signout') ||
        (labels.has('commitments') && labels.has('ordermanagement'))) return true;
    // Fall back only to the matching member route and its specific visible controls.
    const required = active.test(location.pathname) ? ['ALL ACTIVE', 'ABOVE COST', 'BELOW COST', 'LOCATIONS']
      : tracking.test(location.pathname) ? ['TRACKING', 'PASTE', 'IMPORT', 'VERIFY']
      : detail.test(location.pathname) ? ['COMMITMENT REQUIRED', 'COMMIT', 'TITLE:', 'UPC:', 'MODEL:'] : [];
    if (!required.length) return false;
    const labelsText = [...markers(/\b(?:ACTIVE|COST|LOCATIONS|TRACKING|PASTE|IMPORT|VERIFY|COMMITMENT|COMMIT|TITLE|UPC|MODEL)\b/i)]
      .map(n => normalize(n.data).toUpperCase()).join(' ');
    return required.every(s => labelsText.includes(s)) &&
      (!detail.test(location.pathname) || /\bCOMMIT\b/.test(labelsText));
  }

  function dealLink() {
    const match = location.pathname.match(detail);
    if (!match) throw new AssistError('请打开单个 Deal 详情页。');
    return origin + '/p/it@deals/_arg/' + match[1].replace(/%3D/gi, '=');
  }

  // Only join adjacent, labelled fields inside one item. A missing model
  // must not turn a merchant heading or the first line of an address into a SKU.
  function skuRows(rows) {
    const output = [];
    const field = i => rows[i]?.line || '';
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      let line = row.line;
      if (/^\d+\.$/.test(line) && /^TITLE\s*:/i.test(field(i + 1))) line += ' ' + field(++i);
      if (/^(?:\d+\.\s*)?TITLE\s*:$/i.test(line) && /^UPC\s*:/i.test(field(i + 2)) &&
          !/^(?:\d+\.\s*)?[A-Z ]+[:=]|^https?:/i.test(field(i + 1))) line += ' ' + field(++i);
      if (!/^UPC\s*:/i.test(line)) { output.push(line === row.line ? row : { ...row, line }); continue; }
      if (/^UPC\s*:$/i.test(line) && /^\d{12,14}(?:\s+MODEL\s*:.*)?$/i.test(field(i + 1)))
        line += ' ' + field(++i);
      if (/^UPC\s*:\s*\d{12,14}$/i.test(line) && /^MODEL\s*:/i.test(field(i + 1)))
        line += ' ' + field(++i);
      if (/\bMODEL\s*:\s*$/i.test(line) && /^(?=.{1,120}$)[\w./+#()-]+(?: [\w./+#()-]+)*$/i.test(field(i + 1)) &&
          !/^(?:\d+\.$|(?:TITLE|MODEL|UPC|EXPIRE[SD]|AMAZON|ASIN|TARGET|BEST BUY|WALMART|COSTCO|BUY NOW|BUY URL|PRICE|TOTAL|COMMISSION|DELIVERY OPTIONS|SHIP TO ADDRESS|SHIP DIRECT|CONTENT_COPY|COMMIT|DROP OFF)\b)/i.test(field(i + 1)) &&
          !rows[i + 1].anchors?.length)
        line += ' ' + field(++i);
      if (/^EXPIRE[SD]\s*:/i.test(field(i + 1))) line += ' ' + field(++i);
      if (/\bEXPIRES\s*:\s*$/i.test(line) && /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(field(i + 1)))
        line += ' ' + field(++i);
      line = line.replace(/^UPC\s*:\s*(\d{12,14})\s+MODEL\s*:\s*/i, 'UPC: $1 MODEL: ')
        .replace(/\s+AMAZON PRICE CHECK:\s*\$[\d,]+\.\d{2}(?:\s*\([^()]*\))?$/i, '')
        .replace(/\s+EXPIRES\s*:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})$/i, (_, month, day, year) =>
          ' EXPIRES: ' + month.padStart(2, '0') + '/' + day.padStart(2, '0') + '/' + year);
      output.push({ ...row, line });
    }
    return output;
  }

  // Ignore form controls, hidden templates and unrelated lines. Only the product
  // block is copied. Avoid reading form values even when scanning for text markers.
  function deal() {
    dealLink();
    let first, count = 0, upcs = 0, models = 0, dates = 0;
    for (const node of markers(/\b(?:TITLE|UPC|MODEL|EXPIRE[SD])\s*:/i)) {
      const parent = node.parentElement;
      const titles = node.data.match(/\bTITLE\s*:/gi);
      if (titles) first ||= parent;
      count += titles?.length || 0;
      upcs += node.data.match(/\bUPC\s*:/gi)?.length || 0;
      models += node.data.match(/\bMODEL\s*:/gi)?.length || 0;
      dates += node.data.match(/\bEXPIRE[SD]\s*:/gi)?.length || 0;
    }
    if (!first || count > 500) throw new AssistError('请等当前 Deal 的商品加载完成，每次最多 500 项。');
    if (upcs !== count || models !== count) throw new AssistError('商品块尚不完整，请等标题、UPC 和型号全部显示。');

    // The closest visible block holding every title also has to include its UPCs.
    for (let el = first; el; el = el.parentElement) {
      if (el.matches('body,html') && el.querySelector('textarea,input[type="password"],[contenteditable]')) break;
      const raw = el.innerText;
      if (!raw || raw.match(/\bTITLE\s*:/gi)?.length !== count || raw.match(/\bUPC\s*:/gi)?.length !== count ||
          raw.match(/\bMODEL\s*:/gi)?.length !== count || (raw.match(/\bEXPIRE[SD]\s*:/gi) || []).length !== dates) continue;
      const block = skuRows(raw.split(/\r?\n/).map(normalize).filter(Boolean).map(line => ({ line })))
        .map(row => row.line).join('\n');
      const matches = [...block.matchAll(/^(?:(\d+)\.\s*)?TITLE *: *([^\n]+)\nUPC: (\d{12,14}) MODEL: ([^\n]+)/gim)];
      if (matches.length !== count) continue;
      if (matches.some((m, i) => m[1] ? Number(m[1]) !== i + 1 : count !== 1)) break;
      if (new Set(matches.map(m => m[3])).size !== count) break;
      if (matches.filter(m => /\bEXPIRES\s*:/i.test(m[4])).length !== dates)
        throw new AssistError('到期标记有误或已过期，请核对原站。');
      const lines = matches.map(([, , title, upc, model], i) => {
        title = normalize(title);
        model = normalize(model);
        let expires = '';
        if (/\bEXPIRES\s*:/i.test(model)) {
          const match = /^(.+?)\s+EXPIRES:\s*(\d{2})\/(\d{2})\/(\d{4})$/i.exec(model);
          if (!match || /\bEXPIRES\s*:/i.test(match[1])) throw new AssistError('到期日格式有误，请核对原站。');
          const [, name, month, day, year] = match;
          const iso = year + '-' + month + '-' + day;
          const date = new Date(iso + 'T00:00:00Z');
          if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== iso)
            throw new AssistError('到期日无效，请核对原站。');
          model = name;
          expires = ' EXPIRES: ' + month + '/' + day + '/' + year;
        }
        const labels = title + ' ' + model;
        if (!title || title.length > 500 || !model || model.length > 120 || bidi.test(labels) ||
            /[\x00-\x1f\x7f\ufffd]|\/\/|www\.|[?&#]\s*[\w.%~-]+\s*=|(?:%3f|%26)\S*%3d/i.test(labels) ||
            /\b(?:ref|tag|affid|session[-_]?id|token|cookie|password|authorization|utm_[a-z]+)\s*[:=]/i.test(labels) ||
            /\b(?:EXPIRE[SD]|PRICE CHECK)\b/i.test(model))
          throw new AssistError('标题或型号有误，请在原站逐项核查。');
        return (i + 1) + '. TITLE: ' + title + '\nUPC: ' + upc + ' MODEL: ' + model + expires;
      });
      const value = lines.join('\n');
      if (new TextEncoder().encode(value).length > 512 * 1024) throw new AssistError('商品文本过长，请手工分批复制。');
      return { first, value, count, lines };
    }
    throw new AssistError('检测到重复 UPC 或不完整商品，请打开单个完整 Deal。');
  }

  // Accept one exact, internally consistent quote. Never select a product comparison
  // price or guess which group belongs to a particular UPC.
  function quote() {
    const fields = new Map();
    const sections = new Set();
    for (const node of markers(/\b(?:PRICE|COMMISSION|TOTAL)\s*:/i)) {
      const section = node.parentElement.closest('p,div,li,tr,section,article,main');
      // An inline label alone might be the end of another phrase such as AMAZON PRICE.
      if (!section || section.querySelector('input,textarea,select,[contenteditable]')) return '';
      sections.add(section);
    }
    for (const section of sections) {
      for (const segment of section.innerText.split(/\r?\n/)) {
        const line = normalize(segment);
        const key = /^(PRICE|COMMISSION|TOTAL)\s*:/i.exec(line)?.[1]?.toUpperCase();
        if (!key) continue;
        if (fields.has(key)) return '';
        const match = /^(?:PRICE|COMMISSION|TOTAL)\s*:\s*(-?)\$(\d+|\d{1,3}(?:,\d{3})+)\.(\d{2})$/i.exec(line);
        if (!match || (match[1] && key !== 'COMMISSION')) return '';
        const [, sign, whole, fraction] = match;
        const cents = Number(sign + whole.replaceAll(',', '') + fraction);
        if (!Number.isSafeInteger(cents)) return '';
        fields.set(key, { cents, line: key + ': ' + sign + '$' + whole + '.' + fraction });
      }
    }
    if (fields.size !== 3 || fields.get('PRICE').cents + fields.get('COMMISSION').cents !== fields.get('TOTAL').cents)
      return '';
    return ['PRICE', 'COMMISSION', 'TOTAL'].map(key => fields.get(key).line).join('\n');
  }

  // A standalone userscript cannot load the desktop app. Keep these path rules
  // compatible with public/deals.js and round-trip both parsers in the tests.
  const stores = {
    AMAZON: ['amazon.com', /^\/(?:(?:[\w-]+\/)?dp|gp\/product)\/([a-z0-9]{10})(?:\/ref=[\w.-]+)?\/?$/i],
    'BEST BUY': ['bestbuy.com', /^\/site\/(?:[\w-]+\/)?(\d{4,14})\.p\/?$/],
    COSTCO: ['costco.com', /^\/(?:[\w-]+\.)?product\.(\d{4,14})\.html\/?$/],
    TARGET: ['target.com', /^\/p\/(?:[\w-]+\/)?-\/A-(\d{4,14})\/?$/],
    WALMART: ['walmart.com', /^\/ip\/(?:[\w-]+\/)?(\d{4,14})\/?$/],
  };

  function directLink(raw) {
    if (!raw || raw.length > 4096 || bidi.test(raw) || /[\s\x00-\x1f\x7f\\]/.test(raw)) return;
    // Reject credentials, encoded paths, explicit ports and traversal before URL parsing.
    const parts = /^https:\/\/(?:www\.)?([a-z]+\.com)(\/[^?#]*)/i.exec(raw);
    const store = parts && Object.keys(stores).find(key => stores[key][0] === parts[1].toLowerCase());
    const item = store && stores[store][1].exec(parts[2]);
    if (!item || /\/(?:redirect|checkout|cart|login|signin|payment|account|referral)\//i.test(parts[2])) return;
    const id = item[1].toUpperCase();
    for (const [key, value] of new URL(raw).searchParams) {
      if (/^(?:url|redirect.*|return.*|next|continue|dest(?:ination)?|link|to)$/i.test(key) ||
          /^(?:https?:)?\/\//i.test(value)) return;
      if (/^(?:asin|sku(?:[_-]?id)?|tcin|item[_-]?id|product[_-]?id)$/i.test(key) && value.toUpperCase() !== id) return;
    }
    const path = store === 'AMAZON' ? '/dp/' + id : parts[2].replace(/\/$/, '');
    return { store, id, url: 'https://www.' + stores[store][0] + path };
  }

  // Preserve the anchor for each rendered line. Do not look for a convenient
  // page-wide href or include text from sidebars, account forms or recommendations.
  function productRows(first, includeWarehouses) {
    const root = first.closest('main,[role="main"]') || document.body;
    const rows = [];
    let text = '', anchors = new Set(), stopped = false, container, shippingSection, shippingDone = false;
    const flush = () => {
      const line = normalize(text);
      if (line && !stopped) {
        const addressHeader = /^(?:DELIVERY OPTIONS|SHIP TO ADDRESS)\b/i.test(line);
        if (shippingDone) {
          if (addressHeader) throw new AssistError('页面含多组仓库信息，请打开单个完整 Deal。');
        } else if (!includeWarehouses && addressHeader) stopped = true;
        else {
          if (/^SHIP TO ADDRESS\b/i.test(line))
            shippingSection = container.closest('section,article,[role="region"]');
          rows.push({ line, anchors: [...anchors] });
        }
      }
      text = '';
      anchors = new Set();
      container = undefined;
    };
    function walk(el) {
      if (stopped || el.matches('script,style,template,noscript,input,textarea,select,[contenteditable],' +
          'header,footer,nav,form,aside,dialog,[role="dialog"],[role="form"],button,md-button,' +
          '[role="button"]:not(a),[role="navigation"],[role="complementary"],[hidden],[inert],[aria-hidden="true"]')) return;
      if (/\b(?:compare|comparison|recommended|recommendations?|related|see also|you may also like|profile|billing|account|personal address)\b/i
        .test([el.getAttribute('aria-label'), el.id, el.getAttribute('class')].join(' ').replace(/[_-]+/g, ' '))) return;
      const block = el.matches('br,p,div,li,tr,td,th,section,article,main,h1,h2,h3,h4,h5,h6,hr') ||
        /^(?:block|flex|grid|table-row|table-cell|list-item)$/.test(getComputedStyle(el).display);
      if (block) flush();
      for (const child of el.childNodes) {
        if (stopped) break;
        if (child.nodeType === 1) walk(child);
        else if (child.nodeType === 3 && visible(el)) {
          const pieces = child.data.split(/\r?\n/);
          for (const [i, part] of pieces.entries()) {
            if (i) flush();
            if (stopped) break;
            if (part.trim()) container ||= el;
            text += part;
            const anchor = el.closest('a[href]');
            if (part.trim() && anchor) anchors.add(anchor);
          }
        }
      }
      if (block) flush();
      // Stop collecting addresses at the section boundary. Later shipping
      // headings still invalidate a page containing more than one destination set.
      if (el === shippingSection) shippingDone = true;
    }
    walk(root);
    flush();
    return rows;
  }

  function retailRows(rows, block, next) {
    const entries = new Map();
    const conflict = '商品链接与商家或编号冲突，请回原站核对当前商品。';
    for (let i = block + 1; i < next; i++) {
      const { line, anchors } = rows[i];
      if (/^(?:AMAZON PRICE CHECK:\s*\$[\d,]+\.\d{2}(?:\s*\([^()]*\))?|content_copy)$/i.test(line)) continue;
      // Any unknown section ends the range. In particular, never resume on a
      // recommended product or an unrelated link farther down the page.
      const label = /^(AMAZON|ASIN|BEST BUY|COSTCO|TARGET|WALMART)(?:(?:\s*:\s*|\s+)([A-Z0-9]*))?$/i.exec(line);
      if (!label) break;
      const key = label[1].toUpperCase();
      const store = key === 'ASIN' ? 'AMAZON' : key;
      const valid = store === 'AMAZON' ? /^(?=[A-Z0-9]*\d)[A-Z0-9]{10}$/i : /^\d{4,14}$/;
      let id = (label[2] || '').toUpperCase();
      const sources = new Set(anchors);
      if (!id && i + 1 < next && valid.test(rows[i + 1].line)) {
        id = rows[++i].line.toUpperCase();
        for (const anchor of rows[i].anchors) sources.add(anchor);
      }
      if (id && !valid.test(id)) break;
      const buy = rows[i + 1];
      if (i + 1 < next && /^(?:buy(?: now)?|shop now)$/i.test(buy.line) && buy.anchors.length === 1) {
        sources.add(buy.anchors[0]);
        i++;
      }
      let url = '';
      for (const anchor of sources) {
        if (!visible(anchor) || /\b(?:compare|comparison|price check|recommend(?:ed|ations?)|related|see also|you may also like)\b/i.test(
          [anchor.getAttribute('aria-label'), anchor.getAttribute('title'), anchor.innerText].map(normalize).join(' '))) continue;
        const direct = directLink(anchor.getAttribute('href'));
        if (!direct) continue;
        if (direct.store !== store || (id && direct.id !== id) || (url && direct.url !== url))
          throw new AssistError(conflict);
        id = direct.id;
        url = direct.url;
      }
      if (!id) continue;
      const previous = entries.get(store);
      if (previous && (previous.id !== id || (previous.url && url && previous.url !== url)))
        throw new AssistError(conflict);
      if (!previous || url) entries.set(store, { store, id, url });
    }
    return [...entries.values()];
  }

  const states = new Set(('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO ' +
    'MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY').split(' '));
  const suffixes = new Map();
  for (const [full, short] of Object.entries({
    ROAD: 'RD', CIRCLE: 'CIR', STREET: 'ST', AVENUE: 'AVE', BOULEVARD: 'BLVD', LANE: 'LN',
    DRIVE: 'DR', PARKWAY: 'PKWY', COURT: 'CT', HIGHWAY: 'HWY', PLACE: 'PL', WAY: 'WAY',
    TERRACE: 'TER', PLAZA: 'PLZ', TRAIL: 'TRL', TURNPIKE: 'TPKE', LOOP: 'LOOP', PIKE: 'PIKE',
  })) {
    suffixes.set(full, short);
    suffixes.set(short, short);
  }
  const invalid = '仓库地址格式不完整，请核对街道、单元、城市、州及邮编。';
  const unitError = '仓库单元缺失或有歧义，请在原站核对楼号和完整单元号。';
  const unitLabel = /^(?:UNIT|STE|SUITE|APT)\b/i;

  function check(condition, message) {
    if (!condition) throw new AssistError(message);
  }

  function streetKey(street) {
    check(street.length <= 100 && /^\d{1,7}[A-Z]? [A-Z0-9][A-Z0-9 .'-]*$/i.test(street), invalid);
    const parts = street.toUpperCase().replaceAll('.', '').split(' ');
    check(!parts.some(word => unitLabel.test(word)), unitError);
    const direction = /^(?:N|NE|E|SE|S|SW|W|NW)$/.test(parts.at(-1)) ? ' ' + parts.pop() : '';
    const suffix = suffixes.get(parts.pop());
    check(suffix && parts.length >= 2 && /[A-Z0-9]/.test(parts[1]), invalid);
    return parts.join(' ') + ' ' + suffix + direction;
  }

  function warehouseKey(line) {
    check(line.length <= 220, invalid);
    const fields = line.split(',').map(s => s.trim());
    check(fields.length >= 3 && fields.length <= 5 && fields.every(Boolean), invalid);
    check(/^United States(?: of America)?$/i.test(fields.pop()), invalid);
    const street = fields.shift();
    let cityState = fields.pop();
    if (/^[A-Z]{2} \d{5}(?:-\d{4})?$/i.test(cityState) && fields.length) {
      cityState = fields.pop() + ' ' + cityState;
    }
    const region = /^([A-Z][A-Z .'-]{0,59}) ([A-Z]{2}) (\d{5}(?:-\d{4})?)$/i.exec(cityState);
    check(region && states.has(region[2].toUpperCase()) && !region[3].startsWith('00000'), invalid);
    const [, city, stateCode, zip] = region;
    const state = stateCode.toUpperCase();
    check(fields.length <= 1 && !unitLabel.test(city), unitError);
    const unit = fields[0] || '';
    const code = /^(?:(?:UNIT|STE|SUITE|APT)\.? #? *|# *)([A-Z0-9]+(?:-[A-Z0-9]+)*)$/i.exec(unit)?.[1];
    // Keep common letter-only units (A, B, PH) but never absorb whole words as unit codes.
    check(!unit || (code && code.length <= 16 && !unitLabel.test(code) &&
      (/\d/.test(code) || /^[A-Z]{1,3}$/i.test(code))), unitError);

    // Normalize aliases only in the comparison key. Copy the displayed street and unit verbatim.
    const streetId = streetKey(street);
    const place = city.toUpperCase().replaceAll('.', '') + ' ' + state;
    const building = streetId + ' ' + place;
    const identity = streetId + (unit ? ' UNIT ' + code.toUpperCase() : '') + ' ' + place;
    return { unit, zip, building, identity };
  }

  function warehouseRows(rows, last) {
    const options = rows.filter(r => /^DELIVERY OPTIONS\b/i.test(r.line));
    const headings = rows.filter(r => /^SHIP TO ADDRESS\b/i.test(r.line));
    const start = rows.indexOf(headings[0]);
    check(headings.length === 1 && start > last, invalid);
    // Preserve recognized metadata for older clients. It does not identify a warehouse.
    const option = options.length === 1 && rows.indexOf(options[0]) > last ?
      rows.slice(rows.indexOf(options[0]), start).map(r => r.line).join(' ').toUpperCase()
        .replace(/^DELIVERY OPTIONS\s*:\s*/, 'DELIVERY OPTIONS: ') : '';
    const delivery = /^DELIVERY OPTIONS: (?:SHIP DIRECT(?:,\s*DROP OFF)?|DROP OFF,\s*SHIP DIRECT)$/.test(option) ? option : '';
    const header = /^SHIP TO ADDRESS\s*:\s*(.*)$/i.exec(headings[0].line);
    check(header && !headings[0].anchors.length, invalid);
    const addresses = rows.slice(start + 1);
    if (header[1]) addresses.unshift({ line: header[1], anchors: [] });
    const lines = [], buildings = new Map(), identities = new Map();
    let icon = false, partial = '';
    for (const [i, row] of addresses.entries()) {
      check(!row.anchors.length && row.line.length <= 220, invalid);
      if (/^content_copy(?=\s|\d|$)/i.test(row.line)) check(!icon && !partial, invalid);
      if (/^content_copy$/i.test(row.line)) {
        icon = true;
        continue;
      }
      // Never borrow a field from another card or consume a second street as a unit.
      const part = row.line.replace(/^content_copy\s*(?=\d)/i, '');
      const zipLine = /[ ,][A-Z]{2},?$/i.test(partial) && /^\d{5}(?:-\d{4})?(?:,|$)/.test(part);
      let line = partial ? partial.replace(/,$/, '') + (zipLine ? ' ' : ', ') + part : part;
      const region = / ([A-Z]{2}) \d{5}(?:-\d{4})?$/i.exec(line);
      if (!partial && region && states.has(region[1].toUpperCase()) &&
          !/^United States(?: of America)?$/i.test(addresses[i + 1]?.line || '')) line += ', United States';
      check(line.length <= 220 && /^\d{1,7}[A-Z]? /i.test(line), invalid);
      if (!/,\s*United States(?: of America)?$/i.test(line)) {
        check(!row.separate && !/\bUnited States\b/i.test(line), invalid);
        partial = line;
        continue;
      }
      partial = '';
      icon = false;
      const { unit, zip, building, identity } = warehouseKey(line);
      const neighbor = buildings.get(building);
      const priorZip = identities.get(identity);
      check(!neighbor || (!!neighbor.unit === !!unit && neighbor.zip.slice(0, 5) === zip.slice(0, 5)), unitError);
      check(!priorZip || priorZip === zip, invalid);
      if (priorZip) continue;
      buildings.set(building, { unit, zip });
      identities.set(identity, zip);
      lines.push(line);
    }
    if (!lines.length || icon || partial) throw new AssistError(invalid);
    return [delivery, 'SHIP TO ADDRESS:', ...lines].filter(Boolean).join('\n');
  }

  // List cards do not have a unique detail URL. Copy only validated warehouse
  // lines from the visible tab for the user's own address book.
  async function copyListWarehouses() {
    const cards = [...document.querySelectorAll('md-tab-content.md-active .pf-deal-card md-card.pf-deal-surface')]
      .filter(visible);
    check(cards.length > 0 && cards.length <= 100, '请先在 MOD 打开有商品卡片的列表。');
    const rows = [{ line: 'SHIP TO ADDRESS:', anchors: [] }];
    for (const card of cards) {
      const labels = [...card.querySelectorAll('md-card-content b,md-card-content strong')].filter(n =>
        n.closest('md-card') === card && visible(n) && /^SHIP TO ADDRESS\s*[:：]$/i.test(normalize(n.innerText)) &&
        !n.closest('form,aside,dialog,md-dialog,[role="dialog"]'));
      if (!labels.length) continue;
      const label = labels[0];
      check(labels.length === 1 && label.parentElement.matches('div'), invalid);
      let found = false;
      for (let cell = label.nextElementSibling; cell; cell = cell.nextElementSibling) {
        if (!visible(cell)) continue;
        const links = [...cell.querySelectorAll('a')].filter(visible);
        check(cell.matches('div') && links.length === 1 &&
          !cell.querySelector('iframe,form,input,textarea,select,[contenteditable],aside,md-card,dialog'), invalid);
        const line = normalize(links[0].innerText);
        check(!bidi.test(line) && normalize(cell.innerText).replace(/^content_copy\s*/i, '') === line, invalid);
        rows.push({ line, anchors: [], separate: true });
        found = true;
      }
      check(found, invalid);
    }
    const addresses = warehouseRows(rows, -1).split('\n').slice(1);
    await copy(addresses.join('\n'));
    return '已复制本页 ' + addresses.length + ' 个去重仓库。可粘贴到 MOD 仓库地址栏。';
  }

  async function copyDeal(includeWarehouses) {
    const { lines, first } = deal();
    const prices = quote();
    const rows = skuRows(productRows(first, includeWarehouses));
    const slots = rows.map(({ line }, i) => /^UPC\s*:/i.test(line) ? i : -1).filter(i => i >= 0);
    const aligned = slots.length === lines.length && lines.every((line, i) =>
      rows[slots[i]].line === line.split('\n')[1]);
    let needsReview = !aligned, asinOnly = false;
    const identifiers = new Set();
    if (aligned) {
      for (const [i, start] of slots.entries()) {
        const entries = retailRows(rows, start, slots[i + 1] ?? rows.length);
        if (!entries.length || entries.some(e => !e.url)) needsReview = true;
        for (const entry of entries) {
          const identifier = entry.store + ':' + entry.id;
          if (identifiers.has(identifier)) throw new AssistError('同一商家编号对应多款商品，请在原站复核。');
          identifiers.add(identifier);
          lines[i] += '\n' + entry.store + '\n' + entry.id;
          if (entry.url) lines[i] += '\nBUY URL: ' + entry.url;
          else if (entry.store === 'AMAZON') asinOnly = true;
        }
      }
    } else if (includeWarehouses) throw new AssistError('无法核对商品与仓库范围，请在原站检查后重试。');
    const warehouses = includeWarehouses ? warehouseRows(rows, slots.at(-1)) : '';
    const packet = ['DEAL URL: ' + dealLink(), prices, ...lines, warehouses].filter(Boolean).join('\n');
    if (new TextEncoder().encode(packet).length > 512 * 1024) throw new AssistError('请手工分批复制单个 Deal。');
    await copy(packet);
    return '已复制 ' + lines.length + ' 款商品。' + (prices ? '' : '参考报价待核对。') +
      (asinOnly ? '只有 ASIN 的商品仅提供核对页。' : '') +
      (needsReview ? '部分商品缺少可信购买链接，请回原站复核。' : '请回原站核对购买条款。') +
      (includeWarehouses ? '已包含可选仓库，请逐项核对后选择。' : '未复制仓库。');
  }

  function locateCommit() {
    dealLink();
    const buttons = [...document.querySelectorAll('button,a,[role="button"],md-button')]
      .filter(el => /^(?:recommend )?COMMIT$/i.test(normalize(el.innerText || el.getAttribute('aria-label'))) &&
        visible(el) && !el.closest('[disabled],[aria-disabled="true"]'));
    if (buttons.length !== 1) throw new AssistError('未找到唯一可用的 Commit 按钮，请在当前 Deal 手工核对。');
    buttons[0].scrollIntoView({ block: 'center' });
    return '已定位 Commit，未点击。请核对商品、期限、限额和条款。';
  }

  function locateWizard() {
    if (!tracking.test(location.pathname)) throw new AssistError('请打开 Order Management → Tracking。');
    const hints = [...markers(wizardHint)].map(n => n.parentElement);
    for (const field of document.querySelectorAll('textarea[placeholder]')) {
      if (wizardHint.test(normalize(field.getAttribute('placeholder'))) && visible(field) &&
          !field.closest('[disabled],[readonly],[aria-disabled="true"],[aria-readonly="true"]')) hints.push(field);
    }
    if (hints.length !== 1) throw new AssistError('请手动打开 Tracking 的 PASTE 步骤，检查单号格式。');
    hints[0].scrollIntoView({ block: 'center' });
    return '请按原站提示每行一个单号，核对 VERIFY 和最终记录。重复或无效单号可能被忽略。';
  }

  function locate(kind) {
    if (kind === 'search' && !active.test(location.pathname)) throw new AssistError('请先打开 Deals → ALL ACTIVE。');
    const labels = [...document.querySelectorAll('label[for]')].filter(visible);
    const targets = [];
    const selector = kind === 'search' ? 'input' : 'form input,form textarea,[role="form"] input,[role="form"] textarea';
    for (const field of document.querySelectorAll(selector)) {
      if (!visible(field) || field.closest('[disabled],[readonly],[aria-disabled="true"],[aria-readonly="true"]')) continue;
      const type = (field.getAttribute('type') || 'text').toLowerCase();
      if (type !== 'text' && !(type === 'number' && kind === 'qty') && !(type === 'search' && kind === 'search')) continue;
      const purpose = field.getAttribute('autocomplete');
      if (purpose && purpose !== 'off') continue;
      const label = field.closest('label') || (field.id && labels.find(l => l.getAttribute('for') === field.id));
      const names = [field.getAttribute('aria-label'), label?.innerText].map(normalize).filter(Boolean);
      if (kind === 'search' && !names.length && field.parentElement.matches('md-input-container') &&
          field.parentElement.querySelectorAll('input').length === 1) {
        const adjacent = [...field.parentElement.querySelectorAll('label')].filter(visible);
        if (adjacent.length === 1 && !adjacent[0].hasAttribute('for')) names.push(normalize(adjacent[0].innerText));
      }
      if (kind === 'search' && !names.length) names.push(normalize(field.getAttribute('placeholder')));
      const pattern = kind === 'search' ? /^Search\s*:?$/i : kind === 'qty'
        ? /^(?:commit(?:ment)? (?:qty|quantity)|(?:qty|quantity) to commit)\s*[:*]?$/i
        : /^tracking (?:number|id|#)\s*[:*]?$/i;
      if (names.length && names.every(name => pattern.test(name))) targets.push(field);
    }
    if (targets.length !== 1) throw new AssistError('缺少明确的唯一字段，请核对表单并手工粘贴。');
    targets[0].scrollIntoView({ block: 'center' });
    if (kind === 'search') return '已定位 Search，输入关键词前请确认筛选范围。';
    return '已滚动到对应字段。请核对商品、仓库、限额和原有内容后手工粘贴。';
  }

  function single(kind, input) {
    const value = input.trim().replace(/^(TBA\d+)SEE$/i, '$1');
    if (kind === 'qty') {
      if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) throw new AssistError('请输入一项正整数数量。');
      return value;
    }
    if (!/^[A-Z0-9][A-Z0-9-]{6,48}[A-Z0-9]$/i.test(value) || !/\d/.test(value) ||
        /^\d{3}-\d{7}-\d{7}$/.test(value)) throw new AssistError('每次只允许一个物流号，请勿粘贴订单号或整批数据。');
    return value.toUpperCase();
  }

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      throw new AssistError('浏览器未允许复制，请在原页面手工复制。');
    }
    return '已复制。请在目标页面手工粘贴并复核，尚未提交。';
  }

  // Movement stays inside this shadow root. No document-level pointer hooks
  // or storage: each member page starts in its own default corner.
  function movable(section, grip, notice) {
    let drag, moved = false;
    const place = (x, y) => {
      const { width, height } = section.getBoundingClientRect();
      section.style.left = Math.max(0, Math.min(x, innerWidth - width)) + 'px';
      section.style.top = Math.max(0, Math.min(y, innerHeight - height)) + 'px';
      section.style.bottom = 'auto';
    };
    const fit = () => {
      if (!section.style.top || !section.isConnected) return;
      const { left, top } = section.getBoundingClientRect();
      place(left, top);
    };
    const announce = () => {
      const rect = section.getBoundingClientRect();
      notice.textContent = '面板已移到' + (rect.left + rect.width / 2 < innerWidth / 2 ? '左' : '右') +
        (rect.top + rect.height / 2 < innerHeight / 2 ? '上方' : '下方');
    };
    grip.title = '拖动或用方向键移动，点击换边，Home 键复位';
    grip.setAttribute('aria-label', 'MOD 原站辅助，' + grip.title);
    grip.onpointerdown = event => {
      if (!event.isTrusted || event.button !== 0 || !event.isPrimary || drag) return;
      const { left, top } = section.getBoundingClientRect();
      grip.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left, top };
      moved = false;
    };
    grip.onpointermove = event => {
      if (!event.isTrusted || event.pointerId !== drag?.id) return;
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      place(drag.left + dx, drag.top + dy);
    };
    grip.onpointerup = grip.onpointercancel = grip.onlostpointercapture = event => {
      if (event.pointerId !== drag?.id) return;
      drag = null;
      if (moved) announce();
    };
    grip.onclick = event => {
      if (!event.isTrusted || (event.detail && moved)) return;
      const { left, top, width } = section.getBoundingClientRect();
      place(left + width / 2 < innerWidth / 2 ? innerWidth - width - 16 : 16, top);
      announce();
    };
    grip.onkeydown = event => {
      if (!event.isTrusted || event.altKey || event.ctrlKey || event.metaKey) return;
      const step = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[event.key];
      if (event.key === 'Home') {
        section.style.left = section.style.top = section.style.bottom = '';
      } else if (step) {
        const { left, top } = section.getBoundingClientRect();
        place(left + step[0], top + step[1]);
      } else return;
      event.preventDefault();
      announce();
    };
    const observer = typeof ResizeObserver === 'function' && new ResizeObserver(fit);
    if (observer) observer.observe(section);
    globalThis.addEventListener?.('resize', fit);
    return () => {
      if (observer) observer.disconnect();
      globalThis.removeEventListener?.('resize', fit);
    };
  }

  let host, current, releasePanel;
  function mount() {
    const allowed = memberPage();
    if (host && (!allowed || current !== location.pathname || !host.isConnected)) {
      releasePanel();
      host.remove();
      host = releasePanel = null;
    }
    if (!allowed || host?.isConnected) return;
    current = location.pathname;
    host = document.createElement('div');
    const root = host.attachShadow({ mode: 'closed' });
    // Keep the assistant's own controls separate from page-level keyboard shortcuts.
    for (const name of ['click', 'input', 'change', 'keydown', 'keyup', 'keypress', 'paste',
      'pointerdown', 'pointermove', 'pointerup', 'pointercancel'])
      root.addEventListener(name, event => event.stopPropagation());
    const add = (parent, tag, text) => {
      const node = document.createElement(tag);
      if (text) node.textContent = text;
      parent.append(node);
      return node;
    };
    add(root, 'style', [
      ':host{all:initial;font:14px/1.5 system-ui;color:#173346}',
      'section{position:fixed;left:16px;bottom:16px;z-index:2147483644;width:max-content;max-width:calc(100vw - 32px);border-radius:10px;background:white;box-shadow:0 6px 30px #00263925}',
      'aside{box-sizing:border-box;width:min(350px,100vw - 32px);padding:14px;max-height:min(68vh,100vh - 80px);overflow:auto;overscroll-behavior:contain}',
      'button,textarea{font:inherit;color:inherit;border:1px solid #bfcdd5;border-radius:7px;background:white;padding:5px 9px;margin:3px 3px 3px 0}',
      'button{cursor:pointer}button:hover{background:#edf6f8}header{display:flex;align-items:center;background:#16485a;color:white;border-radius:9px;padding:3px}',
      'header button{background:transparent;border:none;margin:0;min-height:32px}header button:hover{background:#2e6377}header button:focus-visible{outline:2px solid white;outline-offset:-2px}',
      '.grip{flex:1;text-align:left;cursor:grab;touch-action:none;-webkit-user-select:none;user-select:none}.grip:active{cursor:grabbing}',
      '.notice{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}',
      'textarea{display:block;width:100%;box-sizing:border-box;resize:vertical}label,p{display:block;margin:8px 0 0}p{color:#425e6d}',
    ].join(''));
    const section = add(root, 'section');
    section.lang = 'zh-CN';
    const header = add(section, 'header');
    const grip = add(header, 'button', '⠿');
    grip.type = 'button';
    grip.className = 'grip';
    const notice = add(section, 'span');
    notice.className = 'notice';
    notice.setAttribute('aria-live', 'polite');
    const box = add(section, 'aside');
    box.hidden = true;
    box.id = 'tools';
    box.setAttribute('aria-label', 'MOD 原站辅助');
    const button = (parent, label, action) => {
      const control = add(parent, 'button', label);
      control.type = 'button';
      control.onclick = async event => {
        if (!event.isTrusted || !section.isConnected || !memberPage() || current !== location.pathname) return;
        try {
          const result = await action();
          if (result) status.textContent = result;
        } catch (error) {
          status.textContent = error instanceof AssistError
            ? error.message : '操作未完成，请核对当前页面后重试。';
        }
      };
      return control;
    };
    add(box, 'strong', '当前 Deal');
    const tools = add(box, 'div');
    button(tools, '定位搜索', () => locate('search'));
    button(tools, '定位商品', () => {
      const { first, count } = deal();
      first.scrollIntoView({ block: 'center' });
      return '已找到 ' + count + ' 项商品。请确认页面已完整加载。';
    });
    if (active.test(current)) button(tools, '复制本页仓库', copyListWarehouses);
    button(tools, '复制商品', () => copy(deal().value));
    button(tools, '复制链接', () => copy(dealLink()));
    button(tools, '复制整个 Deal', () => copyDeal(false));
    button(tools, '复制含仓库的 Deal', () => copyDeal(true));
    add(box, 'p', '普通复制不带地址。仅在需要时复制当前 Deal 的可选仓库，购买前请回原站确认。');
    for (const [kind, title, name] of [['qty', 'Commit 数量', '数量'], ['tracking', '报单物流号', '单号']]) {
      const field = add(add(box, 'label', title), 'textarea');
      field.rows = 1;
      field.autocomplete = 'off';
      field.spellcheck = false;
      if (kind === 'qty') button(box, '定位 Commit', locateCommit);
      else button(box, '定位报单向导', locateWizard);
      button(box, '定位' + name, () => locate(kind));
      button(box, '复制' + name, () => copy(single(kind, field.value)));
    }
    const status = add(box, 'p', '仅定位和复制，请核对 MOD 账号、条款与报单记录后手工操作。');
    status.setAttribute('role', 'status');
    const clear = () => {
      for (const field of box.querySelectorAll('textarea')) field.value = '';
      status.textContent = '输入已清空。';
    };
    const show = state => {
      const open = state === 'open';
      if (state === 'closed') clear();
      box.hidden = minimize.hidden = close.hidden = !open;
      grip.textContent = open ? '⠿ MOD 原站辅助' : '⠿';
      toggle.hidden = open;
      toggle.textContent = state === 'minimized' ? '恢复 MOD 辅助' : 'MOD 原站辅助';
      toggle.setAttribute('aria-expanded', String(open));
      (open ? grip : toggle).focus({ preventScroll: true });
    };
    const toggle = button(header, 'MOD 原站辅助', () => show(box.hidden ? 'open' : 'closed'));
    const minimize = button(header, '最小化', () => show('minimized'));
    const close = button(header, '关闭', () => show('closed'));
    minimize.title = '保留本页输入';
    close.title = '关闭并清空输入';
    minimize.hidden = close.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-controls', box.id);
    document.body.append(host);
    const disconnect = movable(section, grip, notice);
    releasePanel = () => { clear(); disconnect(); };
  }

  // Member navigation is populated asynchronously. No product scan until a click.
  let scheduled = false;
  new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; mount(); });
  }).observe(document.body, { childList: true, subtree: true });
  mount();
})();
