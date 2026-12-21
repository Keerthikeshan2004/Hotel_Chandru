/* Food Hotel Chandru — Pure Vanilla JS Storefront & Admin Console (Zero Node/TS) */
(function () {
  'use strict';

  var I18N = window.CHANDRU_I18N;
  var HERO_IMAGE = '/static/orders/images/hero_chandru_bistro_1797598133567.jpg';
  var MADURAI_FAVS = [
    'Chicken Biryani',
    'Mutton Kothu Parotta',
    'Mutton Chukka',
    'Ghee Roast',
    'Chicken Kari Dosai',
    'Chicken 65',
    'Chinthamani Chicken',
  ];
  var IMAGE_PRESETS = [
    { label: 'Minimalist Culinary Plate (Default SVG)', value: '' },
    { label: 'Ghee Masala Dosa Photo', value: '/static/orders/images/dish_ghee_masala_dosa_1797598134828.jpg' },
    { label: 'South Indian Veg Meals Photo', value: '/static/orders/images/dish_south_indian_meals_1797598134901.jpg' },
    { label: 'Madurai Chicken Biryani Photo', value: '/static/orders/images/dish_madurai_chicken_biryani_1797598134694.jpg' },
    { label: 'Chettinad Mutton Chukka Photo', value: '/static/orders/images/dish_chettinad_mutton_chukka_1797598136006.jpg' },
    { label: 'Medu Vada & Filter Coffee Photo', value: '/static/orders/images/dish_medu_vada_coffee_1797598136930.jpg' },
  ];
  var ORDER_STATUSES = ['Pending', 'Preparing', 'Ready', 'Delivered', 'Cancelled'];
  var MODIFY_WINDOW_MS = 2 * 60 * 1000;

  var state = {
    lang: readStorage('chandru_lang') === 'ta' ? 'ta' : 'en',
    favorites: readJsonStorage('chandru_favorites', []),
    view: 'welcome',
    dishes: [],
    combos: [],
    kitchenOpen: true,
    user: null,
    cart: [],
    cartOpen: false,
    lastConfirmedOrder: null,
    orderType: 'delivery',
    paymentMethod: 'cod',
    menuCategory: 'all',
    menuSection: 'all',
    menuSearch: '',
    menuSort: 'default',
    dishQtyDrafts: {},
    myOrders: [],
    popupOrder: null,
    toastTimer: null,
    // Admin state
    adminTab: 'overview',
    adminSummary: null,
    adminOrders: [],
    adminDishes: [],
    adminCombos: [],
    adminCustomers: [],
    adminOrderFilter: 'all',
    adminMenuFilter: '',
    adminAutoPoll: true,
    adminSound: false,
    adminKnownOrderCount: 0,
    adminPollTimer: null,
    adminDishImageUrl: '',
    countdownTimer: null,
    // Active modal info
    modal: null,
  };

  function readStorage(key) {
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  }
  function writeStorage(key, val) {
    try { window.localStorage.setItem(key, val); } catch (e) {}
  }
  function readJsonStorage(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      var parsed = raw ? JSON.parse(raw) : fallback;
      return Array.isArray(parsed) ? parsed : fallback;
    } catch (e) { return fallback; }
  }

  function esc(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeImgSrc(url) {
    if (!url || typeof url !== 'string') return '';
    var u = url.trim();
    if (u.indexOf('/static/orders/images/') === 0 || /^\/uploads\/[a-f0-9]{32}\.(jpg|png|webp|gif)$/.test(u)) {
      return u;
    }
    if (/^https?:\/\//i.test(u)) return u;
    return '';
  }

  function getCookie(name) {
    var m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : '';
  }

  function t() { return I18N[state.lang] || I18N.en; }

  function formatCountdown(ms) {
    var totalSec = Math.max(0, Math.ceil(ms / 1000));
    var m = Math.floor(totalSec / 60);
    var s = totalSec % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function showToast(msg) {
    var root = document.getElementById('toast-root');
    if (!root) return;
    root.innerHTML = '<div class="toast" role="status">' + esc(msg) + '</div>';
    if (state.toastTimer) window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(function () { root.innerHTML = ''; }, 2800);
  }

  function playAlertBeep() {
    if (!state.adminSound) return;
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      var ctx = new Ctx();
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 660;
      gain.gain.value = 0.08;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      window.setTimeout(function () { osc.stop(); ctx.close(); }, 260);
    } catch (e) {}
  }

  function api(path, options) {
    options = options || {};
    var headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
    var method = (options.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      var csrf = getCookie('csrftoken');
      if (csrf) headers['X-CSRFToken'] = csrf;
    }
    return fetch(path, Object.assign({}, options, {
      credentials: 'same-origin',
      headers: headers,
    })).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          throw new Error(data.error || 'Request failed. Please try again.');
        }
        return data;
      });
    });
  }

  function renderDishVisual(dish, labelOverride) {
    var text = I18N.getDishText(dish, state.lang);
    var label = labelOverride || text.name;
    var src = safeImgSrc(dish.imageUrl);
    if (src) {
      return '<img class="dish-visual" src="' + esc(src) + '" alt="' + esc(label) + '" loading="lazy" />';
    }
    var accent = dish.category === 'veg' ? '#6F4E37' : dish.category === 'non-veg' ? '#7F1D1D' : '#9A6324';
    return (
      '<div class="dish-svg-fallback ' + esc(dish.category) + '">' +
      '<svg viewBox="0 0 160 110" width="96" height="66" fill="none" aria-hidden="true">' +
      '<circle cx="80" cy="55" r="40" fill="#FFFDF9" stroke="#E3D5C6" stroke-width="2"/>' +
      '<circle cx="80" cy="55" r="29" stroke="#D4A373" stroke-width="1" stroke-dasharray="3 3"/>' +
      '<ellipse cx="80" cy="58" rx="22" ry="12" fill="#EFE4D4" stroke="' + accent + '" stroke-width="1.6"/>' +
      '<path d="M64 56 C72 46, 88 46, 96 56" stroke="' + accent + '" stroke-width="1.6" stroke-linecap="round"/>' +
      '</svg>' +
      '<span>' + esc(label) + '</span>' +
      '</div>'
    );
  }

  function cartCount() {
    return state.cart.reduce(function (s, i) { return s + i.quantity; }, 0);
  }
  function cartTotal() {
    return state.cart.reduce(function (s, i) { return s + (i.dish.price + i.addonTotal) * i.quantity; }, 0);
  }
  function addToCart(dish, qty, opts) {
    opts = opts || {};
    var spice = opts.spiceLevel || '';
    var addonIds = Array.isArray(opts.addonIds) ? opts.addonIds.slice().sort() : [];
    var addonTotal = 0;
    var addonLabels = [];
    addonIds.forEach(function (aid) {
      var found = I18N.addons.find(function (a) { return a.id === aid; });
      if (found) {
        addonTotal += found.price;
        addonLabels.push(state.lang === 'ta' ? found.labelTa : found.label);
      }
    });
    var key = dish.id + '|' + spice + '|' + addonIds.join(',');
    var existing = state.cart.find(function (c) { return c.key === key; });
    if (existing) {
      existing.quantity = Math.min(50, existing.quantity + qty);
    } else {
      state.cart.push({
        key: key,
        dish: dish,
        quantity: Math.min(50, qty),
        spiceLevel: spice,
        addonIds: addonIds,
        addonLabels: addonLabels,
        addonTotal: addonTotal,
      });
    }
    renderHeader();
  }

  function renderHeader() {
    var tr = t();
    var isOwner = state.user && state.user.role === 'owner';
    var navItems = [
      { id: 'welcome', label: tr.navWelcome },
      { id: 'menu', label: tr.navMenu },
      { id: 'combos', label: tr.navCombos },
      { id: 'specials', label: tr.navSpecials },
    ];
    if (isOwner) navItems.push({ id: 'admin', label: tr.navAdmin, admin: true });

    var navHtml = navItems.map(function (it) {
      var cls = 'nav-link' + (state.view === it.id ? ' active' : '') + (it.admin ? ' admin-link' : '');
      return '<button type="button" class="' + cls + '" data-nav="' + it.id + '">' + esc(it.label) + '</button>';
    }).join('');
    document.getElementById('desktop-nav').innerHTML = navHtml;
    document.getElementById('mobile-nav').innerHTML = navHtml;

    document.querySelectorAll('.lang-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-lang') === state.lang);
    });

    var userBtn = document.getElementById('auth-header-btn');
    userBtn.classList.toggle('active', state.view === 'profile');
    if (state.user) {
      var first = (state.user.name || '').split(' ')[0];
      userBtn.setAttribute('aria-label', tr.navProfile);
      userBtn.innerHTML =
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#D4A373" stroke-width="2"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7"/></svg>' +
        '<span class="header-user-label">' + esc(first) + '</span>';
    } else {
      userBtn.setAttribute('aria-label', tr.navLoginSignup);
      userBtn.innerHTML =
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#D4A373" stroke-width="2"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg>' +
        '<span class="header-user-label">' + esc(tr.navLoginSignup) + '</span>';
    }

    document.getElementById('cart-btn-label').textContent = tr.navCart;
    document.getElementById('cart-btn-count').textContent = String(cartCount());

    // Footer
    document.getElementById('footer-inner').innerHTML =
      '<div style="display:flex;flex-direction:column;gap:0.25rem">' +
      '<p style="font-weight:700;color:#2C1A12">' + esc(tr.brandFull) + '</p>' +
      '<p><strong>' + esc(tr.addressFooterLabel) + ':</strong> ' + esc(tr.addressLine) + '</p>' +
      '<p style="display:flex;flex-wrap:wrap;align-items:center;gap:0.75rem">' +
      '<span><strong>' + esc(tr.phoneFooterLabel) + ':</strong> <a href="tel:09698125969" class="font-mono">' + esc(tr.phoneDisplay) + '</a></span>' +
      '<a href="https://wa.me/919698125969?text=Hello%20Hotel%20Chandru%2C%20I%20would%20like%20to%20place%20an%20order." target="_blank" rel="noopener noreferrer" class="pill-tag" style="text-decoration:none">' + esc(tr.whatsappChatBtn) + '</a>' +
      '</p></div>' +
      '<div class="footer-links">' +
      '<button type="button" data-explore="veg">' + esc(tr.tabVeg) + '</button>' +
      '<button type="button" data-explore="non-veg">' + esc(tr.tabNonVeg) + '</button>' +
      '<button type="button" data-explore="snacks">' + esc(tr.tabSnacks) + '</button>' +
      '<span>' + esc(tr.openDailyFooter) + '</span>' +
      '</div>';
  }

  function renderWelcome() {
    var tr = t();
    var favs = MADURAI_FAVS.map(function (name) {
      return state.dishes.find(function (d) { return d.name === name; });
    }).filter(Boolean);
    if (!favs.length) favs = state.dishes.slice(0, 6);

    var favHtml = favs.map(function (d) {
      var tx = I18N.getDishText(d, state.lang);
      return (
        '<div class="fav-item">' +
        '<button type="button" class="fav-circle" data-order-now="' + d.id + '" aria-label="' + esc(tr.orderNowBtn + ' ' + tx.name) + '">' +
        renderDishVisual(d, tx.name) +
        '</button>' +
        '<p class="fav-name">' + esc(tx.name) + '</p>' +
        '<p class="fav-price">₹' + Number(d.price).toFixed(0) + '</p>' +
        '<button type="button" class="btn-soft" style="margin-top:0.5rem" data-order-now="' + d.id + '">' + esc(tr.orderNowBtn) + '</button>' +
        '</div>'
      );
    }).join('');

    return (
      '<main>' +
      '<section class="container hero-section"><div class="hero-grid">' +
      '<div class="hero-copy"><div>' +
      '<div class="hero-kicker">' + esc(state.lang === 'ta' ? 'பாரம்பரிய மதுரை சமையலறை' : 'Heritage Madurai Kitchen') + '</div>' +
      '<h1 class="hero-title">' + esc(tr.heroTitle) + '</h1>' +
      '<p class="hero-body">' + esc(tr.heroBody) + '</p>' +
      '<div class="hero-cta"><button type="button" class="btn-primary" data-explore="all">' + esc(tr.exploreMenu) + ' →</button></div>' +
      '</div>' +
      '<div class="hero-stats">' +
      '<div><p class="hero-stat-val">30 min</p><p class="hero-stat-lbl">' + esc(state.lang === 'ta' ? 'உள்ளூர் டெலிவரி' : 'Local Delivery') + '</p></div>' +
      '<div><p class="hero-stat-val">3</p><p class="hero-stat-lbl">' + esc(state.lang === 'ta' ? 'உணவு பிரிவுகள்' : 'Veg · Non-Veg · Snacks') + '</p></div>' +
      '<div><p class="hero-stat-val">' + esc(state.lang === 'ta' ? 'புதிது' : 'Fresh') + '</p><p class="hero-stat-lbl">' + esc(state.lang === 'ta' ? 'தினமும் மசாலா' : 'Hand-Ground') + '</p></div>' +
      '</div></div>' +
      '<div class="hero-image-box"><img src="' + HERO_IMAGE + '" alt="Hotel Chandru signature South Indian dining table" /></div>' +
      '</div></section>' +
      '<div class="container"><div class="divider"></div></div>' +
      '<section class="container fav-section">' +
      '<div class="section-head"><div><h2>' + esc(tr.maduraiFavsTitle) + '</h2><p>' + esc(tr.maduraiFavsSub) + '</p></div>' +
      '<button type="button" class="btn-outline" data-explore="all">' + esc(tr.viewFullMenu) + ' →</button></div>' +
      '<div class="fav-strip">' + favHtml + '</div>' +
      '</section></main>'
    );
  }

  function renderDishCard(d) {
    var tr = t();
    var tx = I18N.getDishText(d, state.lang);
    var qty = state.dishQtyDrafts[d.id] || 1;
    var isFav = state.favorites.indexOf(d.id) !== -1;
    var ratingText = d.reviewCount > 0 ? '★ ' + d.avgRating.toFixed(1) + ' (' + d.reviewCount + ')' : tr.newDishLabel;
    return (
      '<article class="dish-card">' +
      '<div class="dish-media">' +
      renderDishVisual(d, tx.name) +
      '<div class="dish-media-badges">' +
      '<span class="pill-tag ' + (d.category === 'non-veg' ? 'nonveg' : '') + '">' + esc(I18N.getCategoryLabel(d.category, state.lang)) + '</span>' +
      (d.isSpecial ? '<span class="pill-tag special">' + esc(tr.specialTag) + '</span>' : '') +
      '</div>' +
      '<button type="button" class="fav-heart-btn ' + (isFav ? 'active' : '') + '" data-toggle-fav="' + d.id + '" aria-label="Favorite">' + (isFav ? '♥' : '♡') + '</button>' +
      '</div>' +
      '<div class="dish-body">' +
      '<div class="dish-head"><h3 class="dish-title">' + esc(tx.name) + '</h3><span class="dish-price">₹' + Number(d.price).toFixed(0) + '</span></div>' +
      '<p class="dish-desc">' + esc(tx.description) + '</p>' +
      '<div class="dish-meta-row">' +
      '<span>' + esc(I18N.getSectionLabel(d.menuSection, state.lang)) + '</span>' +
      '<button type="button" class="rating-link" data-open-reviews="' + d.id + '">' + esc(ratingText) + '</button>' +
      '</div>' +
      '<div class="dish-actions">' +
      '<div class="qty-stepper">' +
      '<button type="button" data-qty-dec="' + d.id + '">−</button>' +
      '<span>' + qty + '</span>' +
      '<button type="button" data-qty-inc="' + d.id + '">+</button>' +
      '</div>' +
      '<div style="display:flex;gap:0.35rem;flex-wrap:wrap;justify-content:flex-end">' +
      '<button type="button" class="btn-outline btn-sm" data-customize="' + d.id + '">' + esc(tr.customizeBtn) + '</button>' +
      '<button type="button" class="btn-soft btn-sm" data-add-dish="' + d.id + '"' + (!state.kitchenOpen ? ' disabled' : '') + '>' + esc(tr.addBtn) + '</button>' +
      '<button type="button" class="btn-primary btn-sm" data-order-now="' + d.id + '"' + (!state.kitchenOpen ? ' disabled' : '') + '>' + esc(tr.orderNowBtn) + '</button>' +
      '</div></div></div></article>'
    );
  }

  function renderMenu() {
    var tr = t();
    var sectionCounts = {};
    state.dishes.forEach(function (d) {
      var s = d.menuSection || 'House Specials';
      sectionCounts[s] = (sectionCounts[s] || 0) + 1;
    });
    var sections = Object.keys(sectionCounts);
    var chipsHtml =
      '<button type="button" class="chip ' + (state.menuSection === 'all' ? 'active' : '') + '" data-section="all">' +
      esc(tr.allSectionsOpt) + ' (' + state.dishes.length + ')</button>' +
      sections.map(function (s) {
        return '<button type="button" class="chip ' + (state.menuSection === s ? 'active' : '') + '" data-section="' + esc(s) + '">' +
          esc(I18N.getSectionLabel(s, state.lang)) + ' (' + sectionCounts[s] + ')</button>';
      }).join('');

    var q = state.menuSearch.trim().toLowerCase();
    var filtered = state.dishes.filter(function (d) {
      if (state.menuCategory === 'favorites' && state.favorites.indexOf(d.id) === -1) return false;
      if (state.menuCategory !== 'all' && state.menuCategory !== 'favorites' && d.category !== state.menuCategory) return false;
      if (state.menuSection !== 'all' && d.menuSection !== state.menuSection) return false;
      if (q) {
        var tx = I18N.getDishText(d, 'ta');
        var hay = (d.name + ' ' + d.description + ' ' + d.menuSection + ' ' + tx.name).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    if (state.menuSort === 'price-asc') filtered.sort(function (a, b) { return a.price - b.price; });
    if (state.menuSort === 'price-desc') filtered.sort(function (a, b) { return b.price - a.price; });

    var count = cartCount();
    var floatBar = count > 0
      ? '<div class="floating-cart-bar"><span style="font-size:0.82rem;font-weight:600">' + count + ' ' + esc(tr.quickCheckoutLabel) + ' · ₹' + cartTotal().toFixed(0) + '</span>' +
        '<button type="button" class="btn-soft" id="float-open-cart">' + esc(tr.viewCartBtn) + '</button></div>'
      : '';

    return (
      '<section class="container page-section">' +
      '<p class="page-kicker">' + esc(tr.menuKicker) + '</p>' +
      '<h1 class="page-title">' + esc(tr.menuTitle) + '</h1>' +
      (!state.kitchenOpen ? '<div class="error-box" style="margin-top:0.85rem">' + esc(tr.kitchenClosedBanner) + '</div>' : '') +
      '<div class="sticky-chips">' + chipsHtml + '</div>' +
      '<div class="filter-bar">' +
      '<div class="filter-tabs">' +
      ['all', 'veg', 'non-veg', 'snacks', 'favorites'].map(function (c) {
        var lbl = c === 'all' ? tr.tabAll : c === 'veg' ? tr.tabVeg : c === 'non-veg' ? tr.tabNonVeg : c === 'snacks' ? tr.tabSnacks : tr.tabFavorites;
        return '<button type="button" class="chip ' + (state.menuCategory === c ? 'active' : '') + '" data-cat="' + c + '">' + esc(lbl) + '</button>';
      }).join('') +
      '</div>' +
      '<div class="filter-controls">' +
      '<input class="input" id="menu-search-input" style="width:12.5rem" placeholder="' + esc(tr.searchPlaceholder) + '" value="' + esc(state.menuSearch) + '" />' +
      '<select class="select" id="menu-sort-select" style="width:11rem">' +
      '<option value="default"' + (state.menuSort === 'default' ? ' selected' : '') + '>' + esc(tr.sortDefault) + '</option>' +
      '<option value="price-asc"' + (state.menuSort === 'price-asc' ? ' selected' : '') + '>' + esc(tr.sortPriceAsc) + '</option>' +
      '<option value="price-desc"' + (state.menuSort === 'price-desc' ? ' selected' : '') + '>' + esc(tr.sortPriceDesc) + '</option>' +
      '</select></div></div>' +
      (filtered.length
        ? '<div class="dish-grid">' + filtered.map(renderDishCard).join('') + '</div>'
        : '<div class="card" style="padding:2.5rem;text-align:center"><h3 style="margin-bottom:0.4rem">' + esc(tr.noDishesTitle) + '</h3><p style="font-size:0.85rem;color:#6D4C41;margin-bottom:1rem">' + esc(tr.noDishesBody) + '</p><button type="button" class="btn-outline" id="reset-filters-btn">' + esc(tr.resetFilters) + '</button></div>') +
      floatBar +
      '</section>'
    );
  }

  function renderCombos() {
    var tr = t();
    var cards = state.combos.map(function (c) {
      var listHtml = c.items.map(function (it) {
        var tx = I18N.getDishText(it.dish, state.lang);
        return '<li>' + it.quantity + '× ' + esc(tx.name) + '</li>';
      }).join('');
      var imgHtml = c.coverImageUrl
        ? '<img class="dish-visual" src="' + esc(safeImgSrc(c.coverImageUrl)) + '" alt="' + esc(c.title) + '" />'
        : (c.items[0] ? renderDishVisual(c.items[0].dish, c.title) : '');
      return (
        '<article class="dish-card">' +
        '<div class="dish-media">' + imgHtml +
        (c.discountAmount > 0 ? '<div class="dish-media-badges"><span class="pill-tag special">' + esc(tr.comboSavingsTag) + ' ₹' + Number(c.discountAmount).toFixed(0) + '</span></div>' : '') +
        '</div>' +
        '<div class="dish-body">' +
        '<div class="dish-head"><h3 class="dish-title">' + esc(c.title) + '</h3>' +
        '<div style="text-align:right">' +
        (c.discountAmount > 0 ? '<span style="font-size:0.72rem;text-decoration:line-through;color:#6D4C41;margin-right:0.35rem">₹' + Number(c.originalTotal).toFixed(0) + '</span>' : '') +
        '<span class="dish-price">₹' + Number(c.finalPrice).toFixed(0) + '</span>' +
        '</div></div>' +
        '<p class="dish-desc">' + esc(c.description) + '</p>' +
        '<ul style="margin:0;padding-left:1.1rem;font-size:0.78rem;color:#5C3D2E">' + listHtml + '</ul>' +
        '<div class="dish-actions" style="justify-content:flex-end">' +
        '<button type="button" class="btn-soft btn-sm" data-add-combo="' + c.id + '">' + esc(tr.addComboBtn) + '</button>' +
        '<button type="button" class="btn-primary btn-sm" data-order-combo="' + c.id + '">' + esc(tr.orderComboBtn) + '</button>' +
        '</div></div></article>'
      );
    }).join('');
    return (
      '<section class="container page-section">' +
      '<p class="page-kicker">' + esc(tr.navCombos) + '</p>' +
      '<h1 class="page-title">' + esc(tr.combosTitle) + '</h1>' +
      '<p class="page-sub" style="margin-bottom:1.5rem">' + esc(tr.combosSub) + '</p>' +
      (cards ? '<div class="dish-grid">' + cards + '</div>' : '<div class="card" style="padding:2rem;text-align:center"><p>' + esc(tr.noCombosAdmin) + '</p></div>') +
      '</section>'
    );
  }

  function renderSpecials() {
    var tr = t();
    var specials = state.dishes.filter(function (d) { return d.isSpecial; });
    return (
      '<section class="container page-section">' +
      '<p class="page-kicker">' + esc(tr.specialsKicker) + '</p>' +
      '<h1 class="page-title">' + esc(tr.specialsTitle) + '</h1>' +
      '<p class="page-sub" style="margin-bottom:1.5rem">' + esc(tr.specialsSub) + '</p>' +
      (specials.length
        ? '<div class="dish-grid">' + specials.map(renderDishCard).join('') + '</div>'
        : '<div class="card" style="padding:2rem;text-align:center"><h3>' + esc(tr.noSpecialsTitle) + '</h3><p style="margin-top:0.35rem;color:#6D4C41">' + esc(tr.noSpecialsBody) + '</p></div>') +
      '</section>'
    );
  }

  function renderProfile() {
    var tr = t();
    var u = state.user;
    if (!u) return '';
    var now = Date.now();
    var ordersHtml = state.myOrders.map(function (o) {
      var remaining = MODIFY_WINDOW_MS - (now - new Date(o.createdAt).getTime());
      var canModify = o.status === 'Pending' && remaining > 0;
      var itemsHtml = o.items.map(function (it) {
        var rev = it.userReview;
        var rateBtn = o.status === 'Delivered' && it.dishId
          ? '<button type="button" class="btn-outline btn-sm" data-rate-dish="' + o.id + ':' + it.dishId + '">' + esc(rev ? ('★ ' + rev.rating + ' · ' + tr.updateReviewBtn) : tr.rateDishTitle) + '</button>'
          : '';
        return (
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;font-size:0.82rem;padding:0.25rem 0">' +
          '<span>' + esc(it.dishName) + ' × ' + it.quantity + (it.optionsText ? ' <small style="color:#6D4C41">(' + esc(it.optionsText) + ')</small>' : '') + '</span>' +
          '<div style="display:flex;align-items:center;gap:0.5rem">' + rateBtn + '<span class="font-mono">₹' + Number(it.lineTotal).toFixed(0) + '</span></div></div>'
        );
      }).join('');
      return (
        '<div class="order-card">' +
        '<div class="order-row">' +
        '<div style="font-size:0.8rem"><strong>#' + o.id + '</strong> · ' + esc(new Date(o.createdAt).toLocaleString()) + ' · ' + esc(I18N.getPaymentLabel(o.paymentMethod, state.lang)) + '</div>' +
        '<span class="pill-tag ' + (o.status === 'Cancelled' ? 'nonveg' : '') + '">' + esc(I18N.getStatusLabel(o.status, state.lang)) + '</span>' +
        '</div>' +
        '<div style="border-top:1px solid #EFE5D8;border-bottom:1px solid #EFE5D8;padding:0.4rem 0">' + itemsHtml + '</div>' +
        (o.cancelReason ? '<p class="error-box">' + esc(tr.cancelReasonLabel) + ': ' + esc(o.cancelReason) + '</p>' : '') +
        '<div class="order-row">' +
        '<span style="font-size:0.75rem;color:#6D4C41">' + esc(tr.deliverTo) + ': ' + esc(o.deliveryAddress) + '</span>' +
        '<div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap">' +
        (canModify
          ? '<span class="pill-tag font-mono" data-countdown="' + esc(o.createdAt) + '">' + esc(tr.timeLeftLabel) + ' ' + formatCountdown(remaining) + '</span>' +
            '<button type="button" class="btn-soft btn-sm" data-open-edit-order="' + o.id + '">' + esc(tr.editOrderBtn) + '</button>' +
            '<button type="button" class="btn-danger btn-sm" data-open-cancel-order="' + o.id + '">' + esc(tr.cancelOrderBtn) + '</button>'
          : '') +
        '<strong class="font-mono">' + esc(tr.totalLabel) + ': ₹' + Number(o.totalAmount).toFixed(0) + '</strong>' +
        '</div></div></div>'
      );
    }).join('');

    return (
      '<section class="container page-section">' +
      '<div class="card" style="padding:1.25rem;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:1rem">' +
      '<div><p class="page-kicker">' + esc(u.role === 'owner' ? tr.profileOwnerLabel : tr.profileCustomerLabel) + '</p>' +
      '<h1 class="page-title">' + esc(u.name) + '</h1>' +
      '<p class="page-sub font-mono">' + esc(u.mobile) + ' · ' + esc(u.address) + ' - ' + esc(u.pincode) + '</p></div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:0.5rem">' +
      (u.role === 'owner' ? '<button type="button" class="btn-primary btn-sm" data-nav="admin">' + esc(tr.openOwnerPanel) + '</button>' : '') +
      '<button type="button" class="btn-soft btn-sm" id="edit-profile-btn">' + esc(tr.editDetails) + '</button>' +
      '<button type="button" class="btn-danger btn-sm" id="signout-btn">' + esc(tr.signOut) + '</button>' +
      '</div></div>' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin:1.75rem 0 0.85rem">' +
      '<div><h2 style="font-size:1.4rem">' + esc(tr.orderHistoryTitle) + '</h2><p class="page-sub">' + esc(tr.orderHistorySub) + '</p></div>' +
      '<button type="button" class="btn-outline btn-sm" id="refresh-orders-btn">' + esc(tr.refresh) + '</button></div>' +
      '<div style="display:flex;flex-direction:column;gap:0.85rem">' +
      (ordersHtml || '<div class="card" style="padding:2rem;text-align:center"><h3>' + esc(tr.noOrdersTitle) + '</h3><p style="margin:0.4rem 0 1rem;color:#6D4C41">' + esc(tr.noOrdersBody) + '</p><button type="button" class="btn-primary btn-sm" data-explore="all">' + esc(tr.browseMenuBtn) + '</button></div>') +
      '</div></section>'
    );
  }

  function renderAdmin() {
    var tr = t();
    var sum = state.adminSummary || { totalRevenue: 0, todayRevenue: 0, activeOrders: 0, totalCustomers: 0, totalDishes: 0, topDishes: [], paymentBreakdown: { today: {}, allTime: {} } };
    var bodyHtml = '';

    if (state.adminTab === 'overview') {
      var pbT = sum.paymentBreakdown.today || {};
      var pbA = sum.paymentBreakdown.allTime || {};
      bodyHtml =
        '<div class="stats-grid">' +
        '<div class="stat-card"><p class="lbl">' + esc(tr.kpiTotalRevenue) + '</p><p class="val">₹' + Number(sum.totalRevenue || 0).toFixed(0) + '</p></div>' +
        '<div class="stat-card"><p class="lbl">' + esc(tr.kpiTodaySales) + '</p><p class="val">₹' + Number(sum.todayRevenue || 0).toFixed(0) + '</p></div>' +
        '<div class="stat-card"><p class="lbl">' + esc(tr.kpiActiveOrders) + '</p><p class="val">' + (sum.activeOrders || 0) + '</p></div>' +
        '<div class="stat-card"><p class="lbl">' + esc(tr.kpiMenuCustomers) + '</p><p class="val">' + (sum.totalDishes || 0) + ' / ' + (sum.totalCustomers || 0) + '</p></div>' +
        '</div>' +
        '<div class="card" style="padding:1.1rem;margin-bottom:1.25rem">' +
        '<div class="order-row" style="margin-bottom:0.75rem"><h3 style="font-size:1rem">' + esc(tr.paymentBreakdownTitle) + '</h3>' +
        '<button type="button" class="btn-soft btn-sm" id="export-csv-btn">' + esc(tr.exportCsvBtn) + '</button></div>' +
        '<div class="table-wrap"><table><thead><tr><th>' + esc(tr.paymentMethodLabel) + '</th><th>' + esc(tr.todayCol) + '</th><th>' + esc(tr.allTimeCol) + '</th></tr></thead><tbody>' +
        '<tr><td>' + esc(tr.payCod) + '</td><td class="font-mono">₹' + Number(pbT.cod || 0).toFixed(0) + '</td><td class="font-mono">₹' + Number(pbA.cod || 0).toFixed(0) + '</td></tr>' +
        '<tr><td>' + esc(tr.payUpi) + '</td><td class="font-mono">₹' + Number(pbT.upi || 0).toFixed(0) + '</td><td class="font-mono">₹' + Number(pbA.upi || 0).toFixed(0) + '</td></tr>' +
        '<tr><td>' + esc(tr.payCounter) + '</td><td class="font-mono">₹' + Number(pbT.counter || 0).toFixed(0) + '</td><td class="font-mono">₹' + Number(pbA.counter || 0).toFixed(0) + '</td></tr>' +
        '<tr><td><strong>' + esc(tr.paidVsUnpaidLabel) + '</strong></td><td class="font-mono">₹' + Number(pbT.paid || 0).toFixed(0) + ' / ₹' + Number(pbT.unpaid || 0).toFixed(0) + '</td><td class="font-mono">₹' + Number(pbA.paid || 0).toFixed(0) + ' / ₹' + Number(pbA.unpaid || 0).toFixed(0) + '</td></tr>' +
        '</tbody></table></div></div>' +
        '<div class="card" style="padding:1.1rem"><h3 style="font-size:1rem;margin-bottom:0.6rem">' + esc(tr.topDishesTitle) + '</h3>' +
        '<div class="table-wrap"><table><thead><tr><th>' + esc(tr.colDishName) + '</th><th>' + esc(tr.colPortions) + '</th><th>' + esc(tr.colTotalSales) + '</th></tr></thead><tbody>' +
        ((sum.topDishes || []).map(function (r) {
          return '<tr><td>' + esc(r.dishName) + '</td><td class="font-mono">' + r.portions + '</td><td class="font-mono">₹' + Number(r.revenue).toFixed(0) + '</td></tr>';
        }).join('') || '<tr><td colspan="3">' + esc(tr.noSalesYet) + '</td></tr>') +
        '</tbody></table></div></div>';
    } else if (state.adminTab === 'orders') {
      var list = state.adminOrders.filter(function (o) {
        return state.adminOrderFilter === 'all' || o.status === state.adminOrderFilter;
      });
      bodyHtml =
        '<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:0.75rem;margin-bottom:1rem">' +
        '<div class="filter-tabs">' +
        ['all'].concat(ORDER_STATUSES).map(function (s) {
          return '<button type="button" class="chip ' + (state.adminOrderFilter === s ? 'active' : '') + '" data-admin-ord-filter="' + s + '">' + esc(s === 'all' ? tr.allFilter : I18N.getStatusLabel(s, state.lang)) + '</button>';
        }).join('') +
        '</div>' +
        '<div style="display:flex;gap:0.6rem;font-size:0.75rem">' +
        '<label style="display:inline-flex;align-items:center;gap:0.35rem;cursor:pointer"><input type="checkbox" id="admin-autopoll-cb"' + (state.adminAutoPoll ? ' checked' : '') + ' />' + esc(tr.liveAlertLabel) + '</label>' +
        '<label style="display:inline-flex;align-items:center;gap:0.35rem;cursor:pointer"><input type="checkbox" id="admin-sound-cb"' + (state.adminSound ? ' checked' : '') + ' />' + esc(tr.soundAlertLabel) + '</label>' +
        '</div></div>' +
        '<div style="display:flex;flex-direction:column;gap:0.85rem">' +
        (list.map(function (o) {
          var nextPay = o.paymentStatus === 'Paid' ? 'Unpaid' : 'Paid';
          return (
            '<div class="order-card">' +
            '<div class="order-row">' +
            '<div><strong>#' + o.id + '</strong> · ' + esc(o.customerName) + ' (<span class="font-mono">' + esc(o.customerMobile) + '</span>)</div>' +
            '<div style="display:flex;gap:0.45rem;align-items:center">' +
            '<button type="button" class="' + (o.paymentStatus === 'Paid' ? 'btn-soft' : 'btn-outline') + ' btn-sm" data-toggle-pay="' + o.id + ':' + nextPay + '">' + esc(o.paymentStatus === 'Paid' ? tr.paidLabel : tr.unpaidLabel) + '</button>' +
            '<select class="select" style="width:8.5rem;padding:0.3rem 0.45rem;font-size:0.75rem" data-order-status="' + o.id + '">' +
            ORDER_STATUSES.map(function (s) { return '<option value="' + s + '"' + (o.status === s ? ' selected' : '') + '>' + esc(I18N.getStatusLabel(s, state.lang)) + '</option>'; }).join('') +
            '</select></div></div>' +
            '<div style="font-size:0.8rem;color:#4E342E">' + o.items.map(function (it) { return it.quantity + '× ' + esc(it.dishName); }).join(', ') + '</div>' +
            (o.cancelReason ? '<p class="error-box">' + esc(tr.cancelReasonLabel) + ': ' + esc(o.cancelReason) + '</p>' : '') +
            '<div class="order-row" style="font-size:0.75rem;color:#6D4C41">' +
            '<span>' + esc(o.deliveryAddress) + ' · ' + esc(I18N.getPaymentLabel(o.paymentMethod, state.lang)) + '</span>' +
            '<strong class="font-mono">₹' + Number(o.totalAmount).toFixed(0) + '</strong></div></div>'
          );
        }).join('') || '<div class="card" style="padding:2rem;text-align:center">' + esc(tr.noOrdersInQueue) + '</div>') +
        '</div>';
    } else if (state.adminTab === 'menu') {
      var mq = state.adminMenuFilter.trim().toLowerCase();
      var soldOut = state.adminDishes.filter(function (d) { return !d.isAvailable; });
      var rows = state.adminDishes.filter(function (d) {
        return !mq || d.name.toLowerCase().indexOf(mq) !== -1 || (d.menuSection || '').toLowerCase().indexOf(mq) !== -1;
      });
      bodyHtml =
        '<div class="card" style="padding:1rem;margin-bottom:1rem">' +
        '<div class="order-row" style="margin-bottom:0.5rem"><div><strong>' + esc(tr.soldOutTitle) + '</strong><p style="font-size:0.74rem;color:#6D4C41">' + esc(tr.soldOutSub) + '</p></div></div>' +
        '<div style="display:flex;flex-wrap:wrap;gap:0.4rem">' +
        (soldOut.length
          ? soldOut.map(function (d) {
              return '<button type="button" class="btn-danger btn-sm" data-toggle-avail="' + d.id + ':1">' + esc(d.name) + ' · ' + esc(tr.restoreBtn) + '</button>';
            }).join('')
          : '<span style="font-size:0.78rem;color:#6D4C41">' + esc(tr.allInStockMsg) + '</span>') +
        '</div></div>' +
        '<div class="order-row" style="margin-bottom:0.75rem">' +
        '<input class="input" id="admin-menu-search" style="max-width:18rem" placeholder="' + esc(tr.filterMenuPlaceholder) + '" value="' + esc(state.adminMenuFilter) + '" />' +
        '<button type="button" class="btn-primary btn-sm" id="add-dish-btn">+ ' + esc(tr.addFoodItem) + '</button></div>' +
        '<div class="table-wrap"><table><thead><tr><th>' + esc(tr.colDishName) + '</th><th>' + esc(tr.colCategory) + '</th><th>' + esc(tr.colPrice) + '</th><th>' + esc(tr.colStatus) + '</th><th>' + esc(tr.colSpecial) + '</th><th>' + esc(tr.colActions) + '</th></tr></thead><tbody>' +
        rows.map(function (d) {
          return (
            '<tr><td><div style="display:flex;align-items:center;gap:0.6rem"><div class="thumb-preview">' + renderDishVisual(d) + '</div><div><strong>' + esc(d.name) + '</strong><div style="font-size:0.7rem;color:#6D4C41">' + esc(d.menuSection) + '</div></div></div></td>' +
            '<td>' + esc(I18N.getCategoryLabel(d.category, state.lang)) + '</td>' +
            '<td class="font-mono">₹' + Number(d.price).toFixed(0) + '</td>' +
            '<td><button type="button" class="' + (d.isAvailable ? 'btn-soft' : 'btn-danger') + ' btn-sm" data-toggle-avail="' + d.id + ':' + (d.isAvailable ? '0' : '1') + '">' + esc(d.isAvailable ? tr.available : tr.soldOutBadge) + '</button></td>' +
            '<td><button type="button" class="' + (d.isSpecial ? 'btn-primary' : 'btn-outline') + ' btn-sm" data-toggle-special="' + d.id + ':' + (d.isSpecial ? '0' : '1') + '">' + esc(d.isSpecial ? tr.specialTag : '+') + '</button></td>' +
            '<td><div style="display:flex;gap:0.35rem"><button type="button" class="btn-outline btn-sm" data-edit-dish="' + d.id + '">' + esc(tr.editDish) + '</button><button type="button" class="btn-danger btn-sm" data-del-dish="' + d.id + '">×</button></div></td></tr>'
          );
        }).join('') +
        '</tbody></table></div>';
    } else if (state.adminTab === 'combos') {
      bodyHtml =
        '<div class="order-row" style="margin-bottom:0.85rem"><div><strong>' + esc(tr.combosAdminTitle) + '</strong><p style="font-size:0.75rem;color:#6D4C41">' + esc(tr.combosAdminSub) + '</p></div>' +
        '<button type="button" class="btn-primary btn-sm" id="add-combo-btn">+ ' + esc(tr.addComboPackBtn) + '</button></div>' +
        '<div style="display:flex;flex-direction:column;gap:0.75rem">' +
        (state.adminCombos.map(function (c) {
          return (
            '<div class="order-card"><div class="order-row"><div><strong>' + esc(c.title) + '</strong> · <span class="font-mono">₹' + Number(c.finalPrice).toFixed(0) + '</span>' +
            (c.discountAmount > 0 ? ' <small>(' + esc(tr.comboSavingsTag) + ' ₹' + Number(c.discountAmount).toFixed(0) + ')</small>' : '') +
            '<p style="font-size:0.75rem;color:#6D4C41">' + esc(c.description) + '</p></div>' +
            '<div style="display:flex;gap:0.4rem"><button type="button" class="btn-outline btn-sm" data-edit-combo="' + c.id + '">' + esc(tr.editDish) + '</button><button type="button" class="btn-danger btn-sm" data-del-combo="' + c.id + '">×</button></div></div></div>'
          );
        }).join('') || '<div class="card" style="padding:2rem;text-align:center">' + esc(tr.noCombosAdmin) + '</div>') +
        '</div>';
    } else {
      bodyHtml =
        '<div style="margin-bottom:0.75rem"><strong>' + esc(tr.customersTitle) + '</strong><p style="font-size:0.75rem;color:#6D4C41">' + esc(tr.customersSub) + '</p></div>' +
        '<div class="table-wrap"><table><thead><tr><th>' + esc(tr.colCustomer) + '</th><th>' + esc(tr.colMobile) + '</th><th>' + esc(tr.colOrders) + '</th><th>' + esc(tr.colActions) + '</th></tr></thead><tbody>' +
        (state.adminCustomers.map(function (c) {
          return (
            '<tr><td><strong>' + esc(c.name) + '</strong><div style="font-size:0.7rem;color:#6D4C41">' + esc(c.address) + ' - ' + esc(c.pincode) + '</div></td>' +
            '<td class="font-mono">' + esc(c.mobile) + '</td><td class="font-mono">' + c.orderCount + '</td>' +
            '<td><button type="button" class="btn-soft btn-sm" data-reset-pin="' + c.id + ':' + esc(c.name) + '">' + esc(tr.resetPinBtn) + '</button></td></tr>'
          );
        }).join('') || '<tr><td colspan="4">' + esc(tr.noCustomersYet) + '</td></tr>') +
        '</tbody></table></div>';
    }

    return (
      '<section class="container page-section">' +
      '<div class="order-row">' +
      '<div><p class="page-kicker">' + esc(tr.adminOpsLabel) + '</p><h1 class="page-title">' + esc(tr.adminConsoleTitle) + '</h1></div>' +
      '<div style="display:flex;gap:0.5rem;flex-wrap:wrap">' +
      '<button type="button" class="' + (state.kitchenOpen ? 'btn-soft' : 'btn-danger') + ' btn-sm" id="toggle-kitchen-btn">' + esc(state.kitchenOpen ? tr.kitchenOpen : tr.kitchenClosed) + '</button>' +
      '<button type="button" class="btn-outline btn-sm" id="admin-refresh-btn">' + esc(tr.refreshData) + '</button>' +
      '</div></div>' +
      '<div class="tabs-row">' +
      [
        { id: 'overview', lbl: tr.adminTabOverview },
        { id: 'orders', lbl: tr.adminTabOrders },
        { id: 'menu', lbl: tr.adminTabMenu },
        { id: 'combos', lbl: tr.adminTabCombos },
        { id: 'customers', lbl: tr.adminTabCustomers },
      ].map(function (tb) {
        return '<button type="button" class="chip ' + (state.adminTab === tb.id ? 'active' : '') + '" data-admin-tab="' + tb.id + '">' + esc(tb.lbl) + '</button>';
      }).join('') +
      '</div>' + bodyHtml + '</section>'
    );
  }

  function renderCartDrawer() {
    var root = document.getElementById('cart-drawer-root');
    if (!state.cartOpen) { root.innerHTML = ''; return; }
    var tr = t();
    var body = '';
    var footer = '';

    if (state.lastConfirmedOrder) {
      var o = state.lastConfirmedOrder;
      var waText = encodeURIComponent('Order #' + o.id + ' at Hotel Chandru - Total: Rs.' + Number(o.totalAmount).toFixed(0));
      body =
        '<div class="notice-box" style="text-align:center;padding:1.25rem">' +
        '<h3 style="margin-bottom:0.4rem">' + esc(tr.cartConfirmedTitle) + ' · #' + o.id + '</h3>' +
        '<p style="font-size:0.82rem">' + esc(tr.thankYou) + ', ' + esc(o.customerName) + '!</p>' +
        '<p class="font-mono" style="font-size:1.1rem;font-weight:700;margin-top:0.5rem">₹' + Number(o.totalAmount).toFixed(0) + '</p>' +
        '<div style="display:flex;flex-wrap:wrap;justify-content:center;gap:0.5rem;margin-top:0.9rem">' +
        '<a class="btn-soft btn-sm" style="text-decoration:none" target="_blank" rel="noopener noreferrer" href="https://wa.me/919698125969?text=' + waText + '">' + esc(tr.whatsappOrderBtn) + '</a>' +
        '<a class="btn-outline btn-sm" style="text-decoration:none" href="tel:09698125969">' + esc(tr.callNowBtn) + '</a>' +
        '</div></div>';
      footer =
        '<button type="button" class="btn-primary" id="cart-track-btn">' + esc(tr.trackInProfile) + '</button>' +
        '<button type="button" class="btn-outline" id="cart-close-after-btn">' + esc(tr.backToMenu) + '</button>';
    } else if (!state.cart.length) {
      body = '<div style="text-align:center;padding:3rem 1rem"><h3 style="margin-bottom:0.4rem">' + esc(tr.cartEmptyTitle) + '</h3><p style="font-size:0.84rem;color:#6D4C41">' + esc(tr.cartEmptyBody) + '</p></div>';
    } else {
      body = state.cart.map(function (c) {
        var tx = I18N.getDishText(c.dish, state.lang);
        var opts = [c.spiceLevel ? I18N.getSpiceLabel(c.spiceLevel, state.lang) : ''].concat(c.addonLabels).filter(Boolean).join(', ');
        return (
          '<div style="display:flex;justify-content:space-between;gap:0.6rem;padding-bottom:0.75rem;border-bottom:1px solid #EFE5D8">' +
          '<div style="min-width:0;flex:1"><strong style="font-size:0.86rem">' + esc(tx.name) + '</strong>' +
          (opts ? '<div style="font-size:0.7rem;color:#6D4C41">' + esc(opts) + '</div>' : '') +
          '<div class="font-mono" style="font-size:0.74rem;color:#6D4C41">₹' + (c.dish.price + c.addonTotal).toFixed(0) + ' ' + esc(tr.eachLabel) + '</div></div>' +
          '<div style="display:flex;flex-direction:column;align-items:flex-end;gap:0.35rem">' +
          '<div class="qty-stepper"><button type="button" data-cart-dec="' + esc(c.key) + '">−</button><span>' + c.quantity + '</span><button type="button" data-cart-inc="' + esc(c.key) + '">+</button></div>' +
          '<button type="button" style="border:none;background:none;font-size:0.7rem;color:#7F1D1D;cursor:pointer;padding:0" data-cart-rm="' + esc(c.key) + '">' + esc(tr.remove) + '</button>' +
          '</div></div>'
        );
      }).join('') +
      '<div style="display:flex;flex-direction:column;gap:0.65rem;padding-top:0.25rem">' +
      '<label class="label">' + esc(tr.orderTypeLabel) + '</label>' +
      '<div class="two-col">' +
      '<button type="button" class="' + (state.orderType === 'delivery' ? 'btn-primary' : 'btn-outline') + ' btn-sm" data-otype="delivery">' + esc(tr.deliveryOpt) + '</button>' +
      '<button type="button" class="' + (state.orderType === 'takeaway' ? 'btn-primary' : 'btn-outline') + ' btn-sm" data-otype="takeaway">' + esc(tr.takeawayOpt) + '</button>' +
      '</div>' +
      '<label class="label">' + esc(tr.paymentMethodLabel) + '</label>' +
      '<select class="select" id="checkout-payment">' +
      '<option value="cod"' + (state.paymentMethod === 'cod' ? ' selected' : '') + '>' + esc(tr.payCod) + '</option>' +
      '<option value="counter"' + (state.paymentMethod === 'counter' ? ' selected' : '') + '>' + esc(tr.payCounter) + '</option>' +
      '<option value="upi"' + (state.paymentMethod === 'upi' ? ' selected' : '') + '>' + esc(tr.payUpi) + '</option>' +
      '</select>' +
      (state.paymentMethod === 'upi'
        ? '<div class="notice-box" style="text-align:center"><p style="font-size:0.74rem;margin-bottom:0.35rem">' + esc(tr.upiScanNote) + '</p><p class="font-mono"><strong>' + esc(tr.upiIdLabel) + ':</strong> hotelchandru@upi</p></div>'
        : '') +
      (state.user && state.orderType === 'delivery'
        ? '<label class="label">' + esc(tr.deliveryAddressLabel) + '</label>' +
          '<input class="input" id="checkout-address" value="' + esc(state.user.address) + '" />' +
          '<label class="label">' + esc(tr.pincodeLabel) + '</label>' +
          '<input class="input font-mono" id="checkout-pincode" maxlength="6" value="' + esc(state.user.pincode || '626112') + '" />'
        : '') +
      '<div id="checkout-err"></div></div>';

      footer =
        '<div class="order-row"><strong>' + esc(tr.totalAmount) + '</strong><strong class="font-mono" style="font-size:1.1rem">₹' + cartTotal().toFixed(0) + '</strong></div>' +
        (state.user
          ? '<button type="button" class="btn-primary" id="place-order-btn"' + (!state.kitchenOpen ? ' disabled' : '') + '>' + esc(state.kitchenOpen ? tr.placeOrder : tr.kitchenPausedBtn) + '</button>'
          : '<button type="button" class="btn-primary" id="cart-login-btn">' + esc(tr.signUpOrLoginBtn) + '</button>') +
        '<button type="button" class="btn-outline btn-sm" id="clear-cart-btn">' + esc(tr.clearCart) + '</button>';
    }

    root.innerHTML =
      '<div class="drawer-backdrop" id="cart-backdrop"><aside class="drawer-panel">' +
      '<div class="modal-header"><div><h2>' + esc(tr.cartTitle) + '</h2></div><button type="button" class="modal-close" id="cart-close-btn">×</button></div>' +
      '<div class="drawer-body">' + body + '</div>' +
      (footer ? '<div class="drawer-footer">' + footer + '</div>' : '') +
      '</aside></div>';
  }

  function renderPopup() {
    var root = document.getElementById('popup-root');
    if (!state.popupOrder) { root.innerHTML = ''; return; }
    var tr = t();
    var o = state.popupOrder;
    var rem = MODIFY_WINDOW_MS - (Date.now() - new Date(o.createdAt).getTime());
    var canMod = rem > 0;
    root.innerHTML =
      '<div class="backdrop popup-layer" role="dialog" aria-modal="true">' +
      '<div class="modal-card">' +
      '<div class="modal-header"><div><p>' + esc(tr.cartConfirmedTitle) + ' · #' + o.id + '</p><h2>' + esc(tr.orderPopupTitle) + '</h2></div>' +
      '<button type="button" class="modal-close" id="popup-close-btn">×</button></div>' +
      '<div class="modal-body">' +
      '<div class="notice-box order-row">' +
      '<span data-countdown="' + esc(o.createdAt) + '" style="font-weight:600">' + (canMod ? esc(tr.timeLeftLabel) + ': ' + formatCountdown(rem) : esc(tr.orderPopupExpired)) + '</span>' +
      '<strong class="font-mono">₹' + Number(o.totalAmount).toFixed(0) + '</strong></div>' +
      '<p style="font-size:0.86rem;color:#6D4C41;line-height:1.5">' + esc(canMod ? tr.orderPopupBody : tr.orderPopupExpired) + '</p>' +
      (canMod
        ? '<div class="two-col">' +
          '<button type="button" class="btn-soft" id="popup-edit-btn">' + esc(tr.editOrderBtn) + '</button>' +
          '<button type="button" class="btn-danger" id="popup-cancel-btn">' + esc(tr.cancelOrderBtn) + '</button></div>'
        : '') +
      '<button type="button" class="btn-primary" id="popup-gotit-btn">' + esc(tr.orderPopupGotIt) + '</button>' +
      '</div></div></div>';
  }

  function renderModal() {
    var root = document.getElementById('modal-root');
    if (!state.modal) { root.innerHTML = ''; return; }
    var tr = t();
    var m = state.modal;

    if (m.type === 'auth') {
      var tab = m.tab || 'login';
      var formHtml = tab === 'owner-setup'
        ? '<p style="font-size:0.84rem;color:#6D4C41">' + esc(tr.ownerSetupDesc) + '</p>' +
          '<label class="label">' + esc(tr.createPinLabel) + '</label><input class="input font-mono" id="owner-pin-1" type="password" maxlength="4" />' +
          '<label class="label">' + esc(tr.confirmPinLabel) + '</label><input class="input font-mono" id="owner-pin-2" type="password" maxlength="4" />' +
          '<button type="submit" class="btn-primary">' + esc(tr.savePinOpenAdmin) + '</button>'
        : tab === 'login'
        ? '<label class="label">' + esc(tr.mobileNumber) + '</label><input class="input font-mono" id="auth-mobile" maxlength="10" required />' +
          '<label class="label">' + esc(tr.pinLabel) + '</label><input class="input font-mono" id="auth-pin" type="password" maxlength="4" required />' +
          '<button type="submit" class="btn-primary">' + esc(tr.loginBtn) + '</button>'
        : '<label class="label">' + esc(tr.fullName) + '</label><input class="input" id="auth-name" required />' +
          '<label class="label">' + esc(tr.mobileNumber) + '</label><input class="input font-mono" id="auth-mobile" maxlength="10" required />' +
          '<label class="label">' + esc(tr.addressLabel) + '</label><input class="input" id="auth-address" required />' +
          '<label class="label">' + esc(tr.pincodeLabel) + '</label><input class="input font-mono" id="auth-pincode" maxlength="6" placeholder="' + esc(tr.pincodePlaceholder) + '" required />' +
          '<p style="font-size:0.7rem;color:#6D4C41">' + esc(tr.pincodeHint) + '</p>' +
          '<label class="label">' + esc(tr.createPinLabel) + '</label><input class="input font-mono" id="auth-pin" type="password" maxlength="4" required />' +
          '<button type="submit" class="btn-primary">' + esc(tr.createAccountBtn) + '</button>';

      root.innerHTML =
        '<div class="backdrop"><div class="modal-card">' +
        '<div class="modal-header"><div><h2>' + esc(tab === 'owner-setup' ? tr.authOwnerSetupTitle : tab === 'signup' ? tr.authSignupTitle : tr.authWelcomeBack) + '</h2><p>' + esc(tr.brandFull + ' · Palayampatti') + '</p></div>' +
        '<button type="button" class="modal-close" id="modal-close-btn">×</button></div>' +
        '<form class="modal-body" id="auth-form">' +
        (tab !== 'owner-setup'
          ? '<div class="two-col">' +
            '<button type="button" class="' + (tab === 'login' ? 'btn-primary' : 'btn-outline') + ' btn-sm" data-auth-tab="login">' + esc(tr.authLoginTab) + '</button>' +
            '<button type="button" class="' + (tab === 'signup' ? 'btn-primary' : 'btn-outline') + ' btn-sm" data-auth-tab="signup">' + esc(tr.authSignupTab) + '</button></div>'
          : '') +
        formHtml +
        '<div id="modal-err"></div></form></div></div>';
    } else if (m.type === 'customize') {
      var d = m.dish;
      var tx = I18N.getDishText(d, state.lang);
      root.innerHTML =
        '<div class="backdrop"><div class="modal-card">' +
        '<div class="modal-header"><div><h2>' + esc(tr.customizeTitle) + '</h2><p>' + esc(tx.name) + '</p></div><button type="button" class="modal-close" id="modal-close-btn">×</button></div>' +
        '<div class="modal-body">' +
        '<label class="label">' + esc(tr.spiceLevelLabel) + '</label>' +
        '<div style="display:flex;gap:0.4rem;flex-wrap:wrap">' +
        ['Mild', 'Medium', 'Madurai Spicy'].map(function (lv) {
          return '<button type="button" class="chip ' + (m.spice === lv ? 'active' : '') + '" data-spice="' + lv + '">' + esc(I18N.getSpiceLabel(lv, state.lang)) + '</button>';
        }).join('') +
        '</div>' +
        '<label class="label">' + esc(tr.addonsLabel) + ' (' + esc(tr.optionalLabel) + ')</label>' +
        I18N.addons.map(function (a) {
          var checked = m.addons.indexOf(a.id) !== -1;
          return '<label style="display:flex;justify-content:space-between;align-items:center;font-size:0.84rem;padding:0.4rem 0.6rem;border:1px solid #E3D5C6;border-radius:0.5rem;cursor:pointer">' +
            '<span><input type="checkbox" data-addon="' + a.id + '"' + (checked ? ' checked' : '') + ' /> ' + esc(state.lang === 'ta' ? a.labelTa : a.label) + '</span>' +
            '<span class="font-mono">+₹' + a.price + '</span></label>';
        }).join('') +
        '<button type="button" class="btn-primary" id="confirm-custom-add">' + esc(tr.addBtn) + '</button>' +
        '</div></div></div>';
    } else if (m.type === 'reviews') {
      root.innerHTML =
        '<div class="backdrop"><div class="modal-card">' +
        '<div class="modal-header"><div><h2>' + esc(tr.reviewsLabel) + '</h2><p>' + esc(I18N.getDishText(m.dish, state.lang).name) + '</p></div><button type="button" class="modal-close" id="modal-close-btn">×</button></div>' +
        '<div class="modal-body">' +
        (m.reviews.length
          ? m.reviews.map(function (r) {
              return '<div style="padding-bottom:0.6rem;border-bottom:1px solid #EFE5D8"><div class="order-row"><strong>' + esc(r.userName) + '</strong><span style="color:#9A6324;font-weight:700">★ ' + r.rating + '/5</span></div>' +
                (r.comment ? '<p style="font-size:0.82rem;color:#6D4C41;margin-top:0.2rem">' + esc(r.comment) + '</p>' : '') + '</div>';
            }).join('')
          : '<p style="font-size:0.85rem;color:#6D4C41">' + esc(tr.noReviewsYet) + '</p>') +
        '</div></div></div>';
    } else if (m.type === 'cancel-order') {
      var reasons = [tr.cancelReason1, tr.cancelReason2, tr.cancelReason3];
      root.innerHTML =
        '<div class="backdrop"><div class="modal-card">' +
        '<div class="modal-header"><div><h2>' + esc(tr.cancelOrderTitle) + ' · #' + m.order.id + '</h2></div><button type="button" class="modal-close" id="modal-close-btn">×</button></div>' +
        '<div class="modal-body">' +
        '<p style="font-size:0.84rem;color:#6D4C41">' + esc(tr.cancelReasonPrompt) + '</p>' +
        reasons.map(function (r, idx) {
          return '<label style="display:flex;gap:0.5rem;align-items:center;font-size:0.84rem;cursor:pointer"><input type="radio" name="cancel-reason" value="' + esc(r) + '"' + (idx === 0 ? ' checked' : '') + ' /> ' + esc(r) + '</label>';
        }).join('') +
        '<label style="display:flex;gap:0.5rem;align-items:center;font-size:0.84rem;cursor:pointer"><input type="radio" name="cancel-reason" value="__others__" /> ' + esc(tr.cancelReasonOthers) + '</label>' +
        '<textarea class="textarea hidden" id="cancel-other-text" rows="2" placeholder="' + esc(tr.cancelOtherPlaceholder) + '"></textarea>' +
        '<div id="modal-err"></div>' +
        '<div class="two-col"><button type="button" class="btn-outline" id="modal-close-btn2">' + esc(tr.keepOrderBtn) + '</button>' +
        '<button type="button" class="btn-danger" id="confirm-cancel-order-btn">' + esc(tr.confirmCancelBtn) + '</button></div>' +
        '</div></div></div>';
    } else if (m.type === 'edit-order') {
      var total = m.items.reduce(function (s, i) { return s + i.unitPrice * i.quantity; }, 0);
      root.innerHTML =
        '<div class="backdrop"><div class="modal-card wide">' +
        '<div class="modal-header"><div><h2>' + esc(tr.editOrderTitle) + ' · #' + m.order.id + '</h2></div><button type="button" class="modal-close" id="modal-close-btn">×</button></div>' +
        '<div class="modal-body">' +
        m.items.map(function (it, idx) {
          return '<div class="order-row" style="border-bottom:1px solid #EFE5D8;padding-bottom:0.45rem">' +
            '<span style="font-size:0.84rem"><strong>' + esc(it.dishName) + '</strong> <small class="font-mono">₹' + Number(it.unitPrice).toFixed(0) + '</small></span>' +
            '<div style="display:flex;align-items:center;gap:0.4rem">' +
            '<div class="qty-stepper"><button type="button" data-eo-dec="' + idx + '">−</button><span>' + it.quantity + '</span><button type="button" data-eo-inc="' + idx + '">+</button></div>' +
            '<button type="button" class="btn-danger btn-sm" data-eo-rm="' + idx + '">×</button></div></div>';
        }).join('') +
        '<div style="display:flex;gap:0.45rem"><select class="select" id="eo-add-select">' +
        '<option value="">' + esc(tr.selectFoodPlaceholder) + '</option>' +
        state.dishes.map(function (d) { return '<option value="' + d.id + '">' + esc(d.name + ' — ₹' + d.price) + '</option>'; }).join('') +
        '</select><button type="button" class="btn-soft btn-sm" id="eo-add-btn">+ ' + esc(tr.addFoodBtn) + '</button></div>' +
        '<div class="order-row"><strong>' + esc(tr.totalLabel) + '</strong><strong class="font-mono">₹' + total.toFixed(0) + '</strong></div>' +
        '<div id="modal-err"></div>' +
        '<button type="button" class="btn-primary" id="save-edit-order-btn">' + esc(tr.saveChanges) + '</button>' +
        '</div></div></div>';
    } else if (m.type === 'rate-dish') {
      root.innerHTML =
        '<div class="backdrop"><div class="modal-card">' +
        '<div class="modal-header"><div><h2>' + esc(tr.rateDishTitle) + '</h2></div><button type="button" class="modal-close" id="modal-close-btn">×</button></div>' +
        '<div class="modal-body">' +
        '<label class="label">Rating (1–5)</label><select class="select" id="rate-stars">' +
        [5, 4, 3, 2, 1].map(function (n) { return '<option value="' + n + '">★ ' + n + '</option>'; }).join('') +
        '</select>' +
        '<textarea class="textarea" id="rate-comment" rows="2" placeholder="' + esc(tr.yourCommentPlaceholder) + '"></textarea>' +
        '<div id="modal-err"></div><button type="button" class="btn-primary" id="save-rating-btn">' + esc(tr.submitReviewBtn) + '</button>' +
        '</div></div></div>';
    } else if (m.type === 'edit-profile') {
      root.innerHTML =
        '<div class="backdrop"><div class="modal-card">' +
        '<div class="modal-header"><div><h2>' + esc(tr.editDetails) + '</h2></div><button type="button" class="modal-close" id="modal-close-btn">×</button></div>' +
        '<form class="modal-body" id="profile-edit-form">' +
        '<label class="label">' + esc(tr.fullName) + '</label><input class="input" id="pe-name" value="' + esc(state.user.name) + '" required />' +
        '<label class="label">' + esc(tr.addressLabel) + '</label><input class="input" id="pe-addr" value="' + esc(state.user.address) + '" required />' +
        '<label class="label">' + esc(tr.pincodeLabel) + '</label><input class="input font-mono" id="pe-pin" maxlength="6" value="' + esc(state.user.pincode) + '" required />' +
        '<div id="modal-err"></div><button type="submit" class="btn-primary">' + esc(tr.saveChanges) + '</button></form></div></div>';
    } else if (m.type === 'admin-dish') {
      var ed = m.dish || { name: '', category: 'veg', menuSection: 'House Specials', price: '', description: '', isAvailable: true, isSpecial: false };
      var imgUrl = state.adminDishImageUrl;
      root.innerHTML =
        '<div class="backdrop"><div class="modal-card wide">' +
        '<div class="modal-header"><div><h2>' + esc(m.dish ? tr.editDish : tr.addNewFoodItem) + '</h2></div><button type="button" class="modal-close" id="modal-close-btn">×</button></div>' +
        '<form class="modal-body" id="admin-dish-form">' +
        '<label class="label">' + esc(tr.dishNameLabel) + '</label><input class="input" id="ad-name" value="' + esc(ed.name) + '" required />' +
        '<div class="two-col">' +
        '<div><label class="label">' + esc(tr.colCategory) + '</label><select class="select" id="ad-cat">' +
        '<option value="veg"' + (ed.category === 'veg' ? ' selected' : '') + '>' + esc(tr.tabVeg) + '</option>' +
        '<option value="non-veg"' + (ed.category === 'non-veg' ? ' selected' : '') + '>' + esc(tr.tabNonVeg) + '</option>' +
        '<option value="snacks"' + (ed.category === 'snacks' ? ' selected' : '') + '>' + esc(tr.tabSnacks) + '</option>' +
        '</select></div>' +
        '<div><label class="label">' + esc(tr.colPrice) + ' (₹)</label><input class="input font-mono" id="ad-price" type="number" step="0.01" value="' + esc(ed.price) + '" required /></div></div>' +
        '<label class="label">' + esc(tr.menuSectionLabel) + '</label><input class="input" id="ad-section" value="' + esc(ed.menuSection || 'House Specials') + '" />' +
        '<label class="label">' + esc(tr.dishDescLabel) + '</label><textarea class="textarea" id="ad-desc" rows="2" required>' + esc(ed.description) + '</textarea>' +
        '<label class="label">' + esc(tr.visualPresentation) + '</label>' +
        '<div style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:center">' +
        '<input type="file" id="ad-file-input" accept="image/jpeg,image/png,image/webp,image/gif" class="hidden" />' +
        '<button type="button" class="upload-btn" id="ad-upload-trigger">↑ ' + esc(tr.uploadPhotoBtn) + '</button>' +
        (imgUrl ? '<button type="button" class="btn-danger btn-sm" id="ad-remove-photo">' + esc(tr.removePhotoBtn) + '</button>' : '') +
        '</div>' +
        '<p style="font-size:0.7rem;color:#6D4C41">' + esc(tr.uploadPhotoHint) + '</p>' +
        (imgUrl
          ? '<div style="display:flex;align-items:center;gap:0.75rem;padding:0.45rem;border:1px solid #E3D5C6;border-radius:0.5rem;background:#F7F2EA">' +
            '<div class="thumb-preview"><img class="dish-visual" src="' + esc(safeImgSrc(imgUrl)) + '" alt="Preview" /></div>' +
            '<div style="min-width:0;font-size:0.72rem" class="truncate">' + esc(imgUrl.indexOf('/uploads/') === 0 ? tr.uploadedPhotoLabel : imgUrl) + '</div></div>'
          : '') +
        '<select class="select" id="ad-preset">' +
        IMAGE_PRESETS.map(function (p) { return '<option value="' + esc(p.value) + '"' + (imgUrl === p.value ? ' selected' : '') + '>' + esc(p.label) + '</option>'; }).join('') +
        '<option value="custom"' + (IMAGE_PRESETS.some(function (p) { return p.value === imgUrl; }) ? '' : ' selected') + '>Custom / Uploaded Image</option></select>' +
        '<input class="input font-mono" id="ad-image-url" value="' + esc(imgUrl) + '" placeholder="Optional https://... image URL" />' +
        '<div style="display:flex;flex-wrap:wrap;gap:1.25rem;font-size:0.84rem">' +
        '<label><input type="checkbox" id="ad-avail"' + (ed.isAvailable !== false ? ' checked' : '') + ' /> ' + esc(tr.availableForOrdering) + '</label>' +
        '<label><input type="checkbox" id="ad-special"' + (ed.isSpecial ? ' checked' : '') + ' /> ' + esc(tr.markAsSpecial) + '</label></div>' +
        '<div id="modal-err"></div><button type="submit" class="btn-primary">' + esc(m.dish ? tr.saveChanges : tr.addDishToMenu) + '</button>' +
        '</form></div></div>';
    } else if (m.type === 'admin-combo') {
      var ec = m.combo || { title: '', description: '', discountAmount: 0, items: [] };
      root.innerHTML =
        '<div class="backdrop"><div class="modal-card wide">' +
        '<div class="modal-header"><div><h2>' + esc(m.combo ? tr.editComboPackTitle : tr.addComboPackBtn) + '</h2></div><button type="button" class="modal-close" id="modal-close-btn">×</button></div>' +
        '<form class="modal-body" id="admin-combo-form">' +
        '<label class="label">' + esc(tr.comboTitleLabel) + '</label><input class="input" id="ac-title" value="' + esc(ec.title) + '" required />' +
        '<label class="label">' + esc(tr.comboDescLabel) + '</label><input class="input" id="ac-desc" value="' + esc(ec.description) + '" required />' +
        '<label class="label">' + esc(tr.comboDiscountLabel) + '</label><input class="input font-mono" id="ac-discount" type="number" min="0" value="' + esc(ec.discountAmount || 0) + '" />' +
        '<label class="label">' + esc(tr.comboDishesLabel) + '</label>' +
        m.items.map(function (it, idx) {
          return '<div class="order-row"><select class="select" style="flex:1" data-ac-dish="' + idx + '">' +
            state.adminDishes.map(function (d) { return '<option value="' + d.id + '"' + (it.dishId === d.id ? ' selected' : '') + '>' + esc(d.name + ' (₹' + d.price + ')') + '</option>'; }).join('') +
            '</select><input class="input font-mono" style="width:4rem" type="number" min="1" max="20" value="' + it.quantity + '" data-ac-qty="' + idx + '" />' +
            '<button type="button" class="btn-danger btn-sm" data-ac-rm="' + idx + '">×</button></div>';
        }).join('') +
        '<button type="button" class="btn-outline btn-sm" id="ac-add-row">+ ' + esc(tr.comboAddDishBtn) + '</button>' +
        '<div id="modal-err"></div><button type="submit" class="btn-primary">' + esc(tr.comboSaveLabel) + '</button></form></div></div>';
    } else if (m.type === 'reset-pin') {
      root.innerHTML =
        '<div class="backdrop"><div class="modal-card">' +
        '<div class="modal-header"><div><h2>' + esc(tr.resetPinBtn) + '</h2><p>' + esc(m.customerName) + '</p></div><button type="button" class="modal-close" id="modal-close-btn">×</button></div>' +
        '<form class="modal-body" id="reset-pin-form">' +
        '<label class="label">' + esc(tr.newPinPlaceholder) + '</label><input class="input font-mono" id="rp-new-pin" maxlength="4" required />' +
        '<div id="modal-err"></div><button type="submit" class="btn-primary">' + esc(tr.savePinBtn) + '</button></form></div></div>';
    }
  }

  function render() {
    renderHeader();
    var root = document.getElementById('view-root');
    if (state.view === 'welcome') root.innerHTML = renderWelcome();
    else if (state.view === 'menu') root.innerHTML = renderMenu();
    else if (state.view === 'combos') root.innerHTML = renderCombos();
    else if (state.view === 'specials') root.innerHTML = renderSpecials();
    else if (state.view === 'profile') root.innerHTML = renderProfile();
    else if (state.view === 'admin') root.innerHTML = renderAdmin();
    renderCartDrawer();
    renderPopup();
    renderModal();
  }

  function setModalError(msg) {
    var el = document.getElementById('modal-err');
    if (el) el.innerHTML = '<div class="error-box">' + esc(msg) + '</div>';
  }

  function loadInitial() {
    return Promise.all([
      api('/api/dishes'),
      api('/api/combos').catch(function () { return { combos: [] }; }),
      api('/api/store-status').catch(function () { return { isOpen: true }; }),
      api('/api/auth/me').catch(function () { return { user: null }; }),
    ]).then(function (results) {
      state.dishes = results[0].dishes || [];
      state.combos = results[1].combos || [];
      state.kitchenOpen = Boolean(results[2].isOpen);
      state.user = results[3].user || null;
      render();
    });
  }

  function loadMyOrders() {
    if (!state.user) return Promise.resolve();
    return api('/api/orders').then(function (d) {
      state.myOrders = d.orders || [];
      render();
    });
  }

  function loadAdminAll(silent) {
    if (!state.user || state.user.role !== 'owner') return Promise.resolve();
    return Promise.all([
      api('/api/admin/summary'),
      api('/api/admin/orders'),
      api('/api/dishes?includeUnavailable=1'),
      api('/api/combos?includeUnavailable=1'),
      api('/api/admin/customers'),
    ]).then(function (res) {
      var orders = res[1].orders || [];
      if (silent && state.adminKnownOrderCount > 0 && orders.length > state.adminKnownOrderCount) {
        showToast(t().newOrderAlertToast);
        playAlertBeep();
      }
      state.adminKnownOrderCount = orders.length;
      state.adminSummary = res[0].summary;
      state.adminOrders = orders;
      state.adminDishes = res[2].dishes || [];
      state.adminCombos = res[3].combos || [];
      state.adminCustomers = res[4].customers || [];
      render();
    });
  }

  function exportSalesCsv() {
    var rows = [['Order ID', 'Date', 'Customer', 'Mobile', 'Payment', 'Payment Status', 'Order Status', 'Total']];
    state.adminOrders.forEach(function (o) {
      rows.push([o.id, o.createdAt, o.customerName, o.customerMobile, o.paymentMethod, o.paymentStatus, o.status, o.totalAmount]);
    });
    var csv = rows.map(function (r) {
      return r.map(function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }).join(',');
    }).join('\n');
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'hotel-chandru-sales.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function optimizeImageAndUpload(file) {
    var allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    if (allowed.indexOf(file.type) === -1) return Promise.reject(new Error('Please select a JPG, PNG, WebP, or GIF image.'));
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('Could not read selected file.')); };
      reader.onload = function () {
        var raw = reader.result;
        if (file.type === 'image/gif') {
          if (file.size > 4 * 1024 * 1024) return reject(new Error('GIF must be 4 MB or smaller.'));
          return resolve(raw);
        }
        var img = new Image();
        img.onerror = function () { reject(new Error('Selected file is not a valid image.')); };
        img.onload = function () {
          var maxSide = 1400;
          var scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
          var c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.naturalWidth * scale));
          c.height = Math.max(1, Math.round(img.naturalHeight * scale));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          var webp = c.toDataURL('image/webp', 0.85);
          resolve(webp.indexOf('data:image/webp;base64,') === 0 ? webp : c.toDataURL('image/jpeg', 0.86));
        };
        img.src = raw;
      };
      reader.readAsDataURL(file);
    }).then(function (dataUrl) {
      return api('/api/admin/upload-image', { method: 'POST', body: JSON.stringify({ dataUrl: dataUrl }) });
    }).then(function (d) { return d.url; });
  }

  function navigate(view) {
    if (view === 'admin' && (!state.user || state.user.role !== 'owner')) {
      state.modal = { type: 'auth', tab: 'login' };
      render();
      return;
    }
    state.view = view;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    render();
    if (view === 'profile' && state.user) loadMyOrders();
    if (view === 'admin' && state.user && state.user.role === 'owner') loadAdminAll(false);
  }

  // Event Delegation
  document.addEventListener('click', function (e) {
    var el = e.target.closest('button, a');
    if (!el) {
      if (e.target.id === 'cart-backdrop') { state.cartOpen = false; state.lastConfirmedOrder = null; renderCartDrawer(); }
      return;
    }

    if (el.hasAttribute('data-nav')) { navigate(el.getAttribute('data-nav')); return; }
    if (el.hasAttribute('data-lang')) {
      state.lang = el.getAttribute('data-lang') === 'ta' ? 'ta' : 'en';
      writeStorage('chandru_lang', state.lang);
      document.documentElement.lang = state.lang;
      render();
      return;
    }
    if (el.id === 'auth-header-btn') {
      if (state.user) navigate('profile');
      else { state.modal = { type: 'auth', tab: 'login' }; render(); }
      return;
    }
    if (el.id === 'cart-header-btn' || el.id === 'float-open-cart') { state.cartOpen = true; renderCartDrawer(); return; }
    if (el.id === 'cart-close-btn' || el.id === 'cart-close-after-btn') { state.cartOpen = false; state.lastConfirmedOrder = null; renderCartDrawer(); return; }
    if (el.id === 'cart-track-btn') { state.cartOpen = false; state.lastConfirmedOrder = null; navigate('profile'); return; }
    if (el.id === 'cart-login-btn') { state.cartOpen = false; state.modal = { type: 'auth', tab: 'login', returnToCart: true }; render(); return; }
    if (el.id === 'clear-cart-btn') { state.cart = []; showToast(t().toastCartCleared); renderHeader(); renderCartDrawer(); return; }
    if (el.id === 'modal-close-btn' || el.id === 'modal-close-btn2') { state.modal = null; renderModal(); return; }
    if (el.id === 'popup-close-btn' || el.id === 'popup-gotit-btn') { state.popupOrder = null; renderPopup(); return; }

    if (el.id === 'popup-edit-btn' && state.popupOrder) {
      var target = state.popupOrder;
      state.popupOrder = null;
      state.cartOpen = false;
      state.lastConfirmedOrder = null;
      state.modal = {
        type: 'edit-order',
        order: target,
        items: target.items.map(function (it) { return { existingItemId: it.id, dishId: it.dishId, dishName: it.dishName, unitPrice: it.unitPrice, quantity: it.quantity }; }),
      };
      navigate('profile');
      return;
    }
    if (el.id === 'popup-cancel-btn' && state.popupOrder) {
      var cTarget = state.popupOrder;
      state.popupOrder = null;
      state.cartOpen = false;
      state.lastConfirmedOrder = null;
      state.modal = { type: 'cancel-order', order: cTarget };
      navigate('profile');
      return;
    }

    if (el.hasAttribute('data-explore')) {
      state.menuCategory = el.getAttribute('data-explore');
      state.menuSection = 'all';
      navigate('menu');
      return;
    }
    if (el.hasAttribute('data-cat')) { state.menuCategory = el.getAttribute('data-cat'); render(); return; }
    if (el.hasAttribute('data-section')) { state.menuSection = el.getAttribute('data-section'); render(); return; }
    if (el.id === 'reset-filters-btn') { state.menuCategory = 'all'; state.menuSection = 'all'; state.menuSearch = ''; state.menuSort = 'default'; render(); return; }

    if (el.hasAttribute('data-toggle-fav')) {
      var fid = Number(el.getAttribute('data-toggle-fav'));
      var idx = state.favorites.indexOf(fid);
      if (idx === -1) { state.favorites.push(fid); showToast(t().toastFavAdded); }
      else { state.favorites.splice(idx, 1); showToast(t().toastFavRemoved); }
      writeStorage('chandru_favorites', JSON.stringify(state.favorites));
      render();
      return;
    }
    if (el.hasAttribute('data-qty-inc')) {
      var incId = Number(el.getAttribute('data-qty-inc'));
      state.dishQtyDrafts[incId] = Math.min(50, (state.dishQtyDrafts[incId] || 1) + 1);
      render();
      return;
    }
    if (el.hasAttribute('data-qty-dec')) {
      var decId = Number(el.getAttribute('data-qty-dec'));
      state.dishQtyDrafts[decId] = Math.max(1, (state.dishQtyDrafts[decId] || 1) - 1);
      render();
      return;
    }
    if (el.hasAttribute('data-add-dish')) {
      var aid = Number(el.getAttribute('data-add-dish'));
      var ad = state.dishes.find(function (d) { return d.id === aid; });
      if (ad) {
        var aq = state.dishQtyDrafts[aid] || 1;
        addToCart(ad, aq);
        showToast(t().toastAddedPrefix + ' ' + aq + ' × ' + I18N.getDishText(ad, state.lang).name);
      }
      return;
    }
    if (el.hasAttribute('data-order-now')) {
      var oid = Number(el.getAttribute('data-order-now'));
      var od = state.dishes.find(function (d) { return d.id === oid; });
      if (od) {
        addToCart(od, state.dishQtyDrafts[oid] || 1);
        state.lastConfirmedOrder = null;
        state.cartOpen = true;
        renderCartDrawer();
      }
      return;
    }
    if (el.hasAttribute('data-customize')) {
      var cd = state.dishes.find(function (d) { return d.id === Number(el.getAttribute('data-customize')); });
      if (cd) { state.modal = { type: 'customize', dish: cd, spice: 'Medium', addons: [] }; renderModal(); }
      return;
    }
    if (el.hasAttribute('data-spice') && state.modal && state.modal.type === 'customize') {
      state.modal.spice = el.getAttribute('data-spice'); renderModal(); return;
    }
    if (el.id === 'confirm-custom-add' && state.modal && state.modal.type === 'customize') {
      addToCart(state.modal.dish, state.dishQtyDrafts[state.modal.dish.id] || 1, { spiceLevel: state.modal.spice, addonIds: state.modal.addons });
      showToast(t().toastAddedPrefix + ' ' + I18N.getDishText(state.modal.dish, state.lang).name);
      state.modal = null; render(); return;
    }
    if (el.hasAttribute('data-open-reviews')) {
      var rd = state.dishes.find(function (d) { return d.id === Number(el.getAttribute('data-open-reviews')); });
      if (rd) {
        api('/api/dishes/' + rd.id + '/reviews').then(function (d) {
          state.modal = { type: 'reviews', dish: rd, reviews: d.reviews || [] };
          renderModal();
        });
      }
      return;
    }
    if (el.hasAttribute('data-add-combo') || el.hasAttribute('data-order-combo')) {
      var cid = Number(el.getAttribute('data-add-combo') || el.getAttribute('data-order-combo'));
      var combo = state.combos.find(function (c) { return c.id === cid; });
      if (combo) {
        combo.items.forEach(function (it) { addToCart(it.dish, it.quantity); });
        showToast(t().toastAddedPrefix + ' ' + combo.title);
        if (el.hasAttribute('data-order-combo')) { state.lastConfirmedOrder = null; state.cartOpen = true; renderCartDrawer(); }
      }
      return;
    }
    if (el.hasAttribute('data-cart-inc')) {
      var ci = state.cart.find(function (c) { return c.key === el.getAttribute('data-cart-inc'); });
      if (ci) { ci.quantity = Math.min(50, ci.quantity + 1); renderHeader(); renderCartDrawer(); }
      return;
    }
    if (el.hasAttribute('data-cart-dec')) {
      var cdItem = state.cart.find(function (c) { return c.key === el.getAttribute('data-cart-dec'); });
      if (cdItem) {
        cdItem.quantity -= 1;
        if (cdItem.quantity <= 0) state.cart = state.cart.filter(function (c) { return c.key !== cdItem.key; });
        renderHeader(); renderCartDrawer();
      }
      return;
    }
    if (el.hasAttribute('data-cart-rm')) {
      state.cart = state.cart.filter(function (c) { return c.key !== el.getAttribute('data-cart-rm'); });
      renderHeader(); renderCartDrawer(); return;
    }
    if (el.hasAttribute('data-otype')) { state.orderType = el.getAttribute('data-otype'); renderCartDrawer(); return; }
    if (el.hasAttribute('data-auth-tab') && state.modal) { state.modal.tab = el.getAttribute('data-auth-tab'); renderModal(); return; }

    if (el.id === 'place-order-btn') {
      var addrEl = document.getElementById('checkout-address');
      var pinEl = document.getElementById('checkout-pincode');
      var errEl = document.getElementById('checkout-err');
      el.disabled = true;
      api('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          items: state.cart.map(function (c) { return { dishId: c.dish.id, quantity: c.quantity, spiceLevel: c.spiceLevel || undefined, addonIds: c.addonIds }; }),
          orderType: state.orderType,
          paymentMethod: state.paymentMethod,
          deliveryAddress: addrEl ? addrEl.value : '',
          deliveryPincode: pinEl ? pinEl.value : (state.user ? state.user.pincode : '626112'),
        }),
      }).then(function (d) {
        state.cart = [];
        state.lastConfirmedOrder = d.order;
        state.popupOrder = d.order;
        showToast('#' + d.order.id + ' — ' + t().cartConfirmedTitle);
        render();
      }).catch(function (err) {
        el.disabled = false;
        if (errEl) errEl.innerHTML = '<div class="error-box">' + esc(err.message) + '</div>';
      });
      return;
    }

    if (el.id === 'signout-btn') {
      api('/api/auth/logout', { method: 'POST' }).then(function () {
        state.user = null;
        showToast(t().toastSignedOut);
        navigate('welcome');
      });
      return;
    }
    if (el.id === 'edit-profile-btn') { state.modal = { type: 'edit-profile' }; renderModal(); return; }
    if (el.id === 'refresh-orders-btn') { loadMyOrders(); return; }

    if (el.hasAttribute('data-open-cancel-order')) {
      var co = state.myOrders.find(function (o) { return o.id === Number(el.getAttribute('data-open-cancel-order')); });
      if (co) { state.modal = { type: 'cancel-order', order: co }; renderModal(); }
      return;
    }
    if (el.id === 'confirm-cancel-order-btn' && state.modal && state.modal.type === 'cancel-order') {
      var sel = document.querySelector('input[name="cancel-reason"]:checked');
      var otherBox = document.getElementById('cancel-other-text');
      var reason = sel && sel.value === '__others__' ? (otherBox ? otherBox.value.trim() : '') : (sel ? sel.value : '');
      api('/api/orders/' + state.modal.order.id + '/cancel', { method: 'POST', body: JSON.stringify({ reason: reason }) })
        .then(function () { state.modal = null; showToast(t().cancelledSuccess); loadMyOrders(); })
        .catch(function (err) { setModalError(err.message); });
      return;
    }
    if (el.hasAttribute('data-open-edit-order')) {
      var eo = state.myOrders.find(function (o) { return o.id === Number(el.getAttribute('data-open-edit-order')); });
      if (eo) {
        state.modal = {
          type: 'edit-order',
          order: eo,
          items: eo.items.map(function (it) { return { existingItemId: it.id, dishId: it.dishId, dishName: it.dishName, unitPrice: it.unitPrice, quantity: it.quantity }; }),
        };
        renderModal();
      }
      return;
    }
    if (el.hasAttribute('data-eo-inc') && state.modal && state.modal.type === 'edit-order') {
      var iInc = Number(el.getAttribute('data-eo-inc'));
      state.modal.items[iInc].quantity = Math.min(50, state.modal.items[iInc].quantity + 1);
      renderModal(); return;
    }
    if (el.hasAttribute('data-eo-dec') && state.modal && state.modal.type === 'edit-order') {
      var iDec = Number(el.getAttribute('data-eo-dec'));
      state.modal.items[iDec].quantity = Math.max(1, state.modal.items[iDec].quantity - 1);
      renderModal(); return;
    }
    if (el.hasAttribute('data-eo-rm') && state.modal && state.modal.type === 'edit-order') {
      var iRm = Number(el.getAttribute('data-eo-rm'));
      if (state.modal.items.length <= 1) { setModalError(t().minOneItemNotice); return; }
      state.modal.items.splice(iRm, 1);
      renderModal(); return;
    }
    if (el.id === 'eo-add-btn' && state.modal && state.modal.type === 'edit-order') {
      var addSel = document.getElementById('eo-add-select');
      var dishToAdd = state.dishes.find(function (d) { return d.id === Number(addSel && addSel.value); });
      if (dishToAdd) {
        state.modal.items.push({ dishId: dishToAdd.id, dishName: dishToAdd.name, unitPrice: dishToAdd.price, quantity: 1 });
        renderModal();
      }
      return;
    }
    if (el.id === 'save-edit-order-btn' && state.modal && state.modal.type === 'edit-order') {
      api('/api/orders/' + state.modal.order.id, { method: 'PATCH', body: JSON.stringify({ items: state.modal.items }) })
        .then(function () { state.modal = null; showToast(t().orderUpdatedSuccess); loadMyOrders(); })
        .catch(function (err) { setModalError(err.message); });
      return;
    }
    if (el.hasAttribute('data-rate-dish')) {
      var parts = el.getAttribute('data-rate-dish').split(':');
      state.modal = { type: 'rate-dish', orderId: Number(parts[0]), dishId: Number(parts[1]) };
      renderModal(); return;
    }
    if (el.id === 'save-rating-btn' && state.modal && state.modal.type === 'rate-dish') {
      api('/api/reviews', {
        method: 'POST',
        body: JSON.stringify({
          orderId: state.modal.orderId,
          dishId: state.modal.dishId,
          rating: Number(document.getElementById('rate-stars').value),
          comment: document.getElementById('rate-comment').value,
        }),
      }).then(function () { state.modal = null; showToast(t().reviewSaved); loadMyOrders(); loadInitial(); })
        .catch(function (err) { setModalError(err.message); });
      return;
    }

    // Admin clicks
    if (el.hasAttribute('data-admin-tab')) { state.adminTab = el.getAttribute('data-admin-tab'); render(); return; }
    if (el.hasAttribute('data-admin-ord-filter')) { state.adminOrderFilter = el.getAttribute('data-admin-ord-filter'); render(); return; }
    if (el.id === 'admin-refresh-btn') { loadAdminAll(false); return; }
    if (el.id === 'export-csv-btn') { exportSalesCsv(); return; }
    if (el.id === 'toggle-kitchen-btn') {
      api('/api/admin/store-status', { method: 'PATCH', body: JSON.stringify({ isOpen: !state.kitchenOpen }) })
        .then(function (d) { state.kitchenOpen = d.isOpen; render(); });
      return;
    }
    if (el.hasAttribute('data-toggle-pay')) {
      var tp = el.getAttribute('data-toggle-pay').split(':');
      api('/api/admin/orders/' + tp[0] + '/payment', { method: 'PATCH', body: JSON.stringify({ paymentStatus: tp[1] }) })
        .then(function () { loadAdminAll(false); });
      return;
    }
    if (el.hasAttribute('data-toggle-avail')) {
      var ta = el.getAttribute('data-toggle-avail').split(':');
      api('/api/admin/dishes/' + ta[0], { method: 'PUT', body: JSON.stringify({ isAvailable: ta[1] === '1' }) })
        .then(function () { loadAdminAll(false); loadInitial(); });
      return;
    }
    if (el.hasAttribute('data-toggle-special')) {
      var ts = el.getAttribute('data-toggle-special').split(':');
      api('/api/admin/dishes/' + ts[0], { method: 'PUT', body: JSON.stringify({ isSpecial: ts[1] === '1' }) })
        .then(function () { loadAdminAll(false); loadInitial(); });
      return;
    }
    if (el.id === 'add-dish-btn') { state.adminDishImageUrl = ''; state.modal = { type: 'admin-dish', dish: null }; renderModal(); return; }
    if (el.hasAttribute('data-edit-dish')) {
      var ed = state.adminDishes.find(function (d) { return d.id === Number(el.getAttribute('data-edit-dish')); });
      if (ed) { state.adminDishImageUrl = ed.imageUrl || ''; state.modal = { type: 'admin-dish', dish: ed }; renderModal(); }
      return;
    }
    if (el.hasAttribute('data-del-dish')) {
      api('/api/admin/dishes/' + el.getAttribute('data-del-dish'), { method: 'DELETE' }).then(function () { loadAdminAll(false); loadInitial(); });
      return;
    }
    if (el.id === 'ad-upload-trigger') { var fi = document.getElementById('ad-file-input'); if (fi) fi.click(); return; }
    if (el.id === 'ad-remove-photo') { state.adminDishImageUrl = ''; renderModal(); return; }
    if (el.id === 'add-combo-btn') {
      var firstId = state.adminDishes[0] ? state.adminDishes[0].id : 0;
      state.modal = { type: 'admin-combo', combo: null, items: firstId ? [{ dishId: firstId, quantity: 1 }] : [] };
      renderModal(); return;
    }
    if (el.hasAttribute('data-edit-combo')) {
      var ec = state.adminCombos.find(function (c) { return c.id === Number(el.getAttribute('data-edit-combo')); });
      if (ec) {
        state.modal = { type: 'admin-combo', combo: ec, items: ec.items.map(function (it) { return { dishId: it.dishId, quantity: it.quantity }; }) };
        renderModal();
      }
      return;
    }
    if (el.hasAttribute('data-del-combo')) {
      api('/api/admin/combos/' + el.getAttribute('data-del-combo'), { method: 'DELETE' }).then(function () { loadAdminAll(false); loadInitial(); });
      return;
    }
    if (el.id === 'ac-add-row' && state.modal && state.modal.type === 'admin-combo') {
      if (state.adminDishes[0]) state.modal.items.push({ dishId: state.adminDishes[0].id, quantity: 1 });
      renderModal(); return;
    }
    if (el.hasAttribute('data-ac-rm') && state.modal && state.modal.type === 'admin-combo') {
      state.modal.items.splice(Number(el.getAttribute('data-ac-rm')), 1);
      renderModal(); return;
    }
    if (el.hasAttribute('data-reset-pin')) {
      var rp = el.getAttribute('data-reset-pin').split(':');
      state.modal = { type: 'reset-pin', customerId: Number(rp[0]), customerName: rp[1] };
      renderModal(); return;
    }
  });

  document.addEventListener('change', function (e) {
    var el = e.target;
    if (el.id === 'menu-sort-select') { state.menuSort = el.value; render(); return; }
    if (el.id === 'checkout-payment') { state.paymentMethod = el.value; renderCartDrawer(); return; }
    if (el.id === 'admin-autopoll-cb') { state.adminAutoPoll = el.checked; return; }
    if (el.id === 'admin-sound-cb') { state.adminSound = el.checked; return; }
    if (el.hasAttribute('data-addon') && state.modal && state.modal.type === 'customize') {
      var aid = el.getAttribute('data-addon');
      if (el.checked) { if (state.modal.addons.indexOf(aid) === -1) state.modal.addons.push(aid); }
      else { state.modal.addons = state.modal.addons.filter(function (x) { return x !== aid; }); }
      return;
    }
    if (el.name === 'cancel-reason') {
      var box = document.getElementById('cancel-other-text');
      if (box) box.classList.toggle('hidden', el.value !== '__others__');
      return;
    }
    if (el.hasAttribute('data-order-status')) {
      api('/api/admin/orders/' + el.getAttribute('data-order-status') + '/status', { method: 'PATCH', body: JSON.stringify({ status: el.value }) })
        .then(function () { loadAdminAll(false); });
      return;
    }
    if (el.id === 'ad-preset' && el.value !== 'custom') {
      state.adminDishImageUrl = el.value;
      renderModal(); return;
    }
    if (el.id === 'ad-file-input' && el.files && el.files[0]) {
      var trig = document.getElementById('ad-upload-trigger');
      if (trig) { trig.disabled = true; trig.textContent = t().uploadingPhotoBtn; }
      optimizeImageAndUpload(el.files[0])
        .then(function (url) { state.adminDishImageUrl = url; renderModal(); })
        .catch(function (err) { setModalError(err.message); if (trig) { trig.disabled = false; trig.textContent = '↑ ' + t().uploadPhotoBtn; } });
      return;
    }
    if (el.hasAttribute('data-ac-dish') && state.modal && state.modal.type === 'admin-combo') {
      state.modal.items[Number(el.getAttribute('data-ac-dish'))].dishId = Number(el.value); return;
    }
    if (el.hasAttribute('data-ac-qty') && state.modal && state.modal.type === 'admin-combo') {
      state.modal.items[Number(el.getAttribute('data-ac-qty'))].quantity = Math.max(1, Number(el.value) || 1); return;
    }
  });

  document.addEventListener('input', function (e) {
    if (e.target.id === 'menu-search-input') {
      state.menuSearch = e.target.value;
      var pos = e.target.selectionStart;
      render();
      var ref = document.getElementById('menu-search-input');
      if (ref) { ref.focus(); ref.setSelectionRange(pos, pos); }
    } else if (e.target.id === 'admin-menu-search') {
      state.adminMenuFilter = e.target.value;
      var pos2 = e.target.selectionStart;
      render();
      var ref2 = document.getElementById('admin-menu-search');
      if (ref2) { ref2.focus(); ref2.setSelectionRange(pos2, pos2); }
    } else if (e.target.id === 'ad-image-url') {
      state.adminDishImageUrl = e.target.value;
    }
  });

  document.addEventListener('submit', function (e) {
    var id = e.target.id;
    if (id === 'auth-form') {
      e.preventDefault();
      var m = state.modal;
      if (m.tab === 'owner-setup') {
        api('/api/auth/claim-owner-pin', {
          method: 'POST',
          body: JSON.stringify({ mobile: m.ownerMobile, pin: document.getElementById('owner-pin-1').value, confirmPin: document.getElementById('owner-pin-2').value }),
        }).then(function (d) { state.user = d.user; state.modal = null; navigate('admin'); }).catch(function (err) { setModalError(err.message); });
      } else if (m.tab === 'login') {
        var mob = document.getElementById('auth-mobile').value;
        api('/api/auth/login', { method: 'POST', body: JSON.stringify({ mobile: mob, pin: document.getElementById('auth-pin').value }) })
          .then(function (d) {
            if (d.requiresOwnerSetup) { state.modal = { type: 'auth', tab: 'owner-setup', ownerMobile: d.mobile }; renderModal(); return; }
            state.user = d.user;
            var goCart = m.returnToCart;
            state.modal = null;
            showToast(t().authWelcomeBack + ', ' + d.user.name);
            if (goCart) { state.cartOpen = true; render(); }
            else if (d.user.role === 'owner') navigate('admin');
            else render();
          }).catch(function (err) { setModalError(err.message); });
      } else {
        api('/api/auth/signup', {
          method: 'POST',
          body: JSON.stringify({
            name: document.getElementById('auth-name').value,
            mobile: document.getElementById('auth-mobile').value,
            address: document.getElementById('auth-address').value,
            pincode: document.getElementById('auth-pincode').value,
            pin: document.getElementById('auth-pin').value,
          }),
        }).then(function (d) {
          state.user = d.user;
          var goCart = m.returnToCart;
          state.modal = null;
          showToast(t().authWelcomeBack + ', ' + d.user.name);
          if (goCart) state.cartOpen = true;
          render();
        }).catch(function (err) { setModalError(err.message); });
      }
    } else if (id === 'profile-edit-form') {
      e.preventDefault();
      api('/api/auth/profile', {
        method: 'PUT',
        body: JSON.stringify({ name: document.getElementById('pe-name').value, address: document.getElementById('pe-addr').value, pincode: document.getElementById('pe-pin').value }),
      }).then(function (d) { state.user = d.user; state.modal = null; showToast(t().profileUpdated); render(); }).catch(function (err) { setModalError(err.message); });
    } else if (id === 'admin-dish-form') {
      e.preventDefault();
      var payload = {
        name: document.getElementById('ad-name').value,
        category: document.getElementById('ad-cat').value,
        menuSection: document.getElementById('ad-section').value,
        price: Number(document.getElementById('ad-price').value),
        description: document.getElementById('ad-desc').value,
        imageUrl: (document.getElementById('ad-image-url').value || state.adminDishImageUrl || '').trim(),
        isAvailable: document.getElementById('ad-avail').checked,
        isSpecial: document.getElementById('ad-special').checked,
      };
      var req = state.modal.dish
        ? api('/api/admin/dishes/' + state.modal.dish.id, { method: 'PUT', body: JSON.stringify(payload) })
        : api('/api/admin/dishes', { method: 'POST', body: JSON.stringify(payload) });
      req.then(function () { state.modal = null; loadAdminAll(false); loadInitial(); }).catch(function (err) { setModalError(err.message); });
    } else if (id === 'admin-combo-form') {
      e.preventDefault();
      var cPayload = {
        title: document.getElementById('ac-title').value,
        description: document.getElementById('ac-desc').value,
        discountAmount: Number(document.getElementById('ac-discount').value) || 0,
        items: state.modal.items,
        isAvailable: true,
      };
      var cReq = state.modal.combo
        ? api('/api/admin/combos/' + state.modal.combo.id, { method: 'PUT', body: JSON.stringify(cPayload) })
        : api('/api/admin/combos', { method: 'POST', body: JSON.stringify(cPayload) });
      cReq.then(function () { state.modal = null; loadAdminAll(false); loadInitial(); }).catch(function (err) { setModalError(err.message); });
    } else if (id === 'reset-pin-form') {
      e.preventDefault();
      api('/api/admin/customers/' + state.modal.customerId + '/reset-pin', {
        method: 'POST',
        body: JSON.stringify({ newPin: document.getElementById('rp-new-pin').value }),
      }).then(function () { showToast(t().pinResetDone + ' ' + state.modal.customerName); state.modal = null; renderModal(); }).catch(function (err) { setModalError(err.message); });
    }
  });

  // Live 1s countdown updater for 2-minute Edit/Cancel badges & popup
  state.countdownTimer = window.setInterval(function () {
    document.querySelectorAll('[data-countdown]').forEach(function (el) {
      var created = el.getAttribute('data-countdown');
      var rem = MODIFY_WINDOW_MS - (Date.now() - new Date(created).getTime());
      el.textContent = rem > 0 ? (t().timeLeftLabel + ': ' + formatCountdown(rem)) : t().orderPopupExpired;
    });
  }, 1000);

  // Live 10s Admin Polling
  state.adminPollTimer = window.setInterval(function () {
    if (state.view === 'admin' && state.adminAutoPoll && state.user && state.user.role === 'owner') {
      loadAdminAll(true);
    }
  }, 10000);

  document.documentElement.lang = state.lang;
  loadInitial();
})();
