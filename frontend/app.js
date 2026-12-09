"use strict";

const FALLBACK_API_BASE = "https://ai-news-portal-api.www-goodguys.workers.dev";
let useSameOriginProxy = true;

async function apiFetch(path, options = {}) {
  const headers = { Accept: "application/json", ...(options.headers || {}) };
  if (useSameOriginProxy) {
    try {
      const res = await fetch(path, { ...options, headers });
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (res.ok && ct.includes("application/json")) {
        return res;
      }
      if (res.status === 404 && ct.includes("application/json")) {
        return res;
      }
    } catch {
      // Fall through to direct fallback endpoint
    }
    useSameOriginProxy = false;
  }
  return fetch(`${FALLBACK_API_BASE}${path}`, { ...options, headers });
}
const DEFAULT_SITE_TITLE = "Update News Myanmar — နေ့စဉ် မြန်မာနှင့် နိုင်ငံတကာ နောက်ဆုံးရသတင်းများ";
const DEFAULT_SITE_DESC =
  "Update News Myanmar — နေ့စဉ် မြန်မာနှင့် နိုင်ငံတကာ နိုင်ငံရေး၊ စီးပွားရေး၊ နည်းပညာ၊ သိပ္ပံနှင့် ကျန်းမာရေး နောက်ဆုံးရသတင်းများ။";

const CATEGORY_LIST = [
  { key: "Myanmar",  my: "မြန်မာ",            en: "Myanmar",  cls: "badge-myanmar" },
  { key: "World",    my: "နိုင်ငံတကာ",        en: "World",    cls: "badge-world" },
  { key: "Politics", my: "နိုင်ငံရေး",         en: "Politics", cls: "badge-politics" },
  { key: "Business", my: "စီးပွားရေး",        en: "Business", cls: "badge-business" },
  { key: "Tech",     my: "နည်းပညာ",          en: "Tech",     cls: "badge-tech" },
  { key: "Science",  my: "သိပ္ပံနှင့်အာကာသ",   en: "Science",  cls: "badge-science" },
  { key: "Health",   my: "ကျန်းမာရေး",        en: "Health",   cls: "badge-health" },
  { key: "General",  my: "အထွေထွေ",          en: "General",  cls: "badge-general" },
];

const CATEGORY_MAP = Object.fromEntries(CATEGORY_LIST.map((c) => [c.key, c]));

const I18N = {
  my: {
    all: "အားလုံး",
    searchPlaceholder: "သတင်း သို့မဟုတ် ID ရှာရန်...",
    filterBtn: "စစ်ထုတ်ရန်",
    filterSheetTitle: "စစ်ထုတ်ရန် နှင့် စီရန်",
    sortLabel: "စီစဉ်မှုပုံစံ",
    sortNewest: "အသစ်ဆုံး အရင်",
    sortOldest: "အဟောင်းဆုံး အရင်",
    dateLabel: "ရက်စွဲအလိုက်",
    dateAll: "ရက်အားလုံး",
    dateToday: "ယနေ့",
    dateYesterday: "မနေ့က",
    catLabel: "သတင်းကဏ္ဍများ",
    catHint: "အများအပြား ရွေးနိုင်သည်",
    reset: "ပြန်ဖျက်ရန်",
    apply: "အတည်ပြုရန်",
    clearAll: "အားလုံးပြန်ဖျက်ရန်",
    shareLink: "လင့်ခ်ကူးရန်",
    copiedLink: "ကူးပြီးပါပြီ",
    factsHeading: "သိထားသင့်သော ဗဟုသုတ",
    relatedHeading: "ဆက်စပ်သတင်းများ",
    factsUpdated: (timeStr) => `${timeStr}`,
    emptyTitle: "သတင်းများ မတွေ့ရှိသေးပါ",
    emptySubtitle: "အခြားကဏ္ဍ သို့မဟုတ် ရက်စွဲကို ပြောင်းလဲကြည့်ပါ။",
    prevPage: "← ရှေ့စာမျက်နှာ",
    nextPage: "နောက်စာမျက်နှာ →",
    pageLabel: (p, t) => `စာမျက်နှာ ${toMyanmarDigits(p)} / ${toMyanmarDigits(t)}`,
    justNow: "ယခုလေးတင်",
    minsAgo: (m) => `လွန်ခဲ့သော ${toMyanmarDigits(m)} မိနစ်`,
    hoursAgo: (h) => `လွန်ခဲ့သော ${toMyanmarDigits(h)} နာရီ`,
    errorLoad: "သတင်းများ ရယူရာတွင် အခက်အခဲရှိနေပါသည်။ ခဏနေပြီး ပြန်လည်ကြိုးစားပါ။",
    footerTagline: "နေ့စဉ် မြန်မာနှင့် နိုင်ငံတကာ နောက်ဆုံးရသတင်းများ",
    featuredLabel: "အထူးသတင်း",
  },
  en: {
    all: "All",
    searchPlaceholder: "Search news or 7-digit ID...",
    filterBtn: "Filter",
    filterSheetTitle: "Filter & Sort",
    sortLabel: "Sort Order",
    sortNewest: "Newest First",
    sortOldest: "Oldest First",
    dateLabel: "Filter by Date",
    dateAll: "All Dates",
    dateToday: "Today",
    dateYesterday: "Yesterday",
    catLabel: "Categories",
    catHint: "Multi-select enabled",
    reset: "Reset",
    apply: "Apply",
    clearAll: "Clear all",
    shareLink: "Copy link",
    copiedLink: "Copied!",
    factsHeading: "Quick News Fact",
    factsUpdated: (timeStr) => `${timeStr}`,
    emptyTitle: "No articles found",
    emptySubtitle: "Try adjusting your selected categories, date, or search keyword.",
    prevPage: "← Previous",
    nextPage: "Next →",
    pageLabel: (p, t) => `Page ${p} of ${t}`,
    justNow: "Just now",
    minsAgo: (m) => `${m}m ago`,
    hoursAgo: (h) => `${h}h ago`,
    errorLoad: "Unable to load articles right now. Please try again shortly.",
    footerTagline: "Daily Myanmar & International News",
    featuredLabel: "Top Story",
  },
};

const state = {
  lang: localStorage.getItem("unm_lang") === "en" ? "en" : "my",
  selectedCategories: new Set(),
  selectedDate: "",
  sort: "newest",
  search: "",
  page: 1,
  limit: 12,
  total: 0,
  totalPages: 1,
  articles: [],
  isLoading: false,
  facts: [],
  factsUpdatedAt: null,
  factIndex: 0,
  factsTimer: null,
  activeArticle: null,
};

const draftFilter = {
  categories: new Set(),
  date: "",
  sort: "newest",
};

const els = {
  currentDateLabel: document.getElementById("current-date-label"),
  footerYear: document.getElementById("footer-year"),
  footerTagline: document.getElementById("footer-tagline"),
  searchDesktop: document.getElementById("search-input-desktop"),
  searchMobile: document.getElementById("search-input-mobile"),
  filterSheetBtnDesktop: document.getElementById("filter-sheet-btn-desktop"),
  filterSheetBtnMobile: document.getElementById("filter-sheet-btn-mobile"),
  filterBtnLabelDesktop: document.getElementById("filter-btn-label-desktop"),
  filterBtnLabelMobile: document.getElementById("filter-btn-label-mobile"),
  langSwitcher: document.getElementById("lang-switcher"),
  themeToggleBtn: document.getElementById("theme-toggle-btn"),
  iconSun: document.getElementById("icon-sun"),
  iconMoon: document.getElementById("icon-moon"),
  categoryBar: document.getElementById("category-bar"),
  activeFiltersBar: document.getElementById("active-filters-bar"),
  activeFilterChips: document.getElementById("active-filter-chips"),
  resetFiltersBtn: document.getElementById("reset-filters-btn"),
  statusBanner: document.getElementById("status-banner"),
  factsSection: document.getElementById("facts-section"),
  factsHeading: document.getElementById("facts-heading"),
  factsCategory: document.getElementById("facts-category"),
  factsCounter: document.getElementById("facts-counter"),
  factsText: document.getElementById("facts-text"),
  factsDots: document.getElementById("facts-dots"),
  factsUpdatedLabel: document.getElementById("facts-updated-label"),
  factsPrevBtn: document.getElementById("facts-prev-btn"),
  factsNextBtn: document.getElementById("facts-next-btn"),
  heroSlot: document.getElementById("hero-slot"),
  newsGrid: document.getElementById("news-grid"),
  emptyState: document.getElementById("empty-state"),
  emptyTitle: document.getElementById("empty-title"),
  emptySubtitle: document.getElementById("empty-subtitle"),
  pagination: document.getElementById("pagination"),
  prevPageBtn: document.getElementById("prev-page-btn"),
  nextPageBtn: document.getElementById("next-page-btn"),
  pageIndicator: document.getElementById("page-indicator"),
  filterModal: document.getElementById("filter-modal"),
  filterSheetTitle: document.getElementById("filter-sheet-title"),
  filterCloseBtn: document.getElementById("filter-close-btn"),
  sortSectionLabel: document.getElementById("sort-section-label"),
  sortSegmented: document.getElementById("sort-segmented"),
  dateSectionLabel: document.getElementById("date-section-label"),
  datePresets: document.getElementById("date-presets"),
  datePicker: document.getElementById("date-picker"),
  catSectionLabel: document.getElementById("cat-section-label"),
  catMultiselectHint: document.getElementById("cat-multiselect-hint"),
  sheetCategories: document.getElementById("sheet-categories"),
  sheetResetBtn: document.getElementById("sheet-reset-btn"),
  sheetApplyBtn: document.getElementById("sheet-apply-btn"),
  modal: document.getElementById("article-modal"),
  modalCloseBtn: document.getElementById("modal-close-btn"),
  modalShareBtn: document.getElementById("modal-share-btn"),
  modalShareLabel: document.getElementById("modal-share-label"),
  modalScrollBody: document.getElementById("modal-scroll-body"),
  modalCategory: document.getElementById("modal-category"),
  modalPublicId: document.getElementById("modal-public-id"),
  modalImageWrap: document.getElementById("modal-image-wrap"),
  modalImage: document.getElementById("modal-image"),
  modalDate: document.getElementById("modal-date"),
  modalTitle: document.getElementById("modal-title"),
  modalContent: document.getElementById("modal-content"),
  modalRelatedSection: document.getElementById("modal-related-section"),
  modalRelatedHeading: document.getElementById("modal-related-heading"),
  modalRelatedList: document.getElementById("modal-related-list"),
};

function t(key) {
  return I18N[state.lang][key];
}

function catLabel(catKey) {
  const meta = CATEGORY_MAP[catKey];
  if (!meta) return catKey;
  return state.lang === "en" ? meta.en : meta.my;
}

function toMyanmarDigits(input) {
  const map = ["၀", "၁", "၂", "၃", "၄", "၅", "၆", "၇", "၈", "၉"];
  return String(input).replace(/\d/g, (d) => map[Number(d)]);
}

function getMyanmarDateString(offsetDays = 0) {
  const mmMs = Date.now() + 6.5 * 60 * 60 * 1000 + offsetDays * 24 * 60 * 60 * 1000;
  const d = new Date(mmMs);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function escapeHtml(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getArticlePath(article) {
  if (article && article.public_id && /^\d{7}$/.test(String(article.public_id))) {
    return `/article/${encodeURIComponent(article.public_id)}`;
  }
  return `/?article=${encodeURIComponent(article?.id || "")}`;
}

function getArticleFullUrl(article) {
  return `${window.location.origin}${getArticlePath(article)}`;
}

function getArticleMediaUrl(article) {
  if (!article || !article.has_image || !article.public_id) return "";
  const pubId = encodeURIComponent(article.public_id);
  return useSameOriginProxy
    ? `/media/${pubId}`
    : `${FALLBACK_API_BASE}/api/media/${pubId}`;
}

window.__unmHideBrokenMedia = function (imgEl) {
  const wrap = imgEl.closest(".article-img-wrap");
  if (wrap) wrap.style.display = "none";
};

function setMetaContent(id, value) {
  const node = document.getElementById(id);
  if (node) node.setAttribute("content", value || "");
}

function updateFeedItemListJsonLd(articles) {
  const node = document.getElementById("feed-jsonld");
  if (!node) return;
  if (!Array.isArray(articles) || !articles.length) {
    node.textContent = "";
    return;
  }
  node.textContent = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "ItemList",
    itemListElement: articles.slice(0, 12).map((art, idx) => ({
      "@type": "ListItem",
      position: idx + 1,
      url: getArticleFullUrl(art),
      name: art.title_mm,
    })),
  });
}

function updateSeoForHome() {
  const activeCat = state.selectedCategories.size === 1 ? [...state.selectedCategories][0] : "";
  const pageTitle = activeCat
    ? `${catLabel(activeCat)} သတင်းများ | Update News Myanmar`
    : DEFAULT_SITE_TITLE;
  const canonicalUrl = activeCat
    ? `${window.location.origin}/?category=${encodeURIComponent(activeCat)}`
    : `${window.location.origin}/`;

  document.title = pageTitle;
  const metaDesc = document.querySelector('meta[name="description"]');
  if (metaDesc) metaDesc.setAttribute("content", DEFAULT_SITE_DESC);
  const canonical = document.getElementById("canonical-link");
  if (canonical) canonical.setAttribute("href", canonicalUrl);

  setMetaContent("og-url", canonicalUrl);
  setMetaContent("og-title", pageTitle);
  setMetaContent("og-description", DEFAULT_SITE_DESC);
  setMetaContent("tw-title", pageTitle);
  setMetaContent("tw-description", DEFAULT_SITE_DESC);

  const ld = document.getElementById("article-jsonld");
  if (ld) ld.textContent = "";
}

function updateSeoForArticle(article) {
  const pageTitle = `${article.title_mm} | Update News Myanmar`;
  const desc = (article.summary_mm || article.title_mm || "").slice(0, 160);
  const shareUrl = getArticleFullUrl(article);
  const mediaUrl = getArticleMediaUrl(article);
  const fullMediaUrl = mediaUrl && mediaUrl.startsWith("/") ? `${window.location.origin}${mediaUrl}` : mediaUrl;
  const pubDate = article.published_at || article.created_at;

  document.title = pageTitle;
  const metaDesc = document.querySelector('meta[name="description"]');
  if (metaDesc) metaDesc.setAttribute("content", desc);
  const canonical = document.getElementById("canonical-link");
  if (canonical) canonical.setAttribute("href", shareUrl);

  setMetaContent("og-url", shareUrl);
  setMetaContent("og-title", pageTitle);
  setMetaContent("og-description", desc);
  setMetaContent("og-image", fullMediaUrl);
  setMetaContent("tw-title", pageTitle);
  setMetaContent("tw-description", desc);
  setMetaContent("tw-image", fullMediaUrl);

  const ld = document.getElementById("article-jsonld");
  if (ld) {
    ld.textContent = JSON.stringify({
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "NewsArticle",
          headline: article.title_mm,
          description: desc,
          articleBody: article.content_mm || article.summary_mm || "",
          image: fullMediaUrl ? [fullMediaUrl] : undefined,
          datePublished: pubDate,
          dateModified: pubDate,
          inLanguage: "my",
          articleSection: article.category,
          mainEntityOfPage: { "@type": "WebPage", "@id": shareUrl },
          author: { "@type": "Organization", name: "Update News Myanmar", url: `${window.location.origin}/` },
          publisher: { "@type": "NewsMediaOrganization", name: "Update News Myanmar", url: `${window.location.origin}/` },
        },
        {
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "Home", item: `${window.location.origin}/` },
            {
              "@type": "ListItem",
              position: 2,
              name: article.category || "World",
              item: `${window.location.origin}/?category=${encodeURIComponent(article.category || "World")}`,
            },
            { "@type": "ListItem", position: 3, name: article.title_mm, item: shareUrl },
          ],
        },
      ],
    });
  }
}

function trackArticleView(article) {
  const pubId = article.public_id || String(article.id || "");
  if (!pubId) return;
  const sessionKey = `unm_viewed_${pubId}`;
  try {
    if (sessionStorage.getItem(sessionKey)) return;
    sessionStorage.setItem(sessionKey, "1");
  } catch {
    // Ignore storage error
  }
  const viewPath = `/api/news/${encodeURIComponent(pubId)}/view`;
  const url = useSameOriginProxy ? viewPath : `${FALLBACK_API_BASE}${viewPath}`;
  fetch(url, { method: "POST", keepalive: true }).catch(() => {});
}

function renderHeaderDate() {
  const now = new Date();
  els.footerYear.textContent = String(now.getFullYear());
  if (state.lang === "en") {
    els.currentDateLabel.textContent = now.toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } else {
    const days = ["တနင်္ဂနွေ", "တနင်္လာ", "အင်္ဂါ", "ဗုဒ္ဓဟူး", "ကြာသပတေး", "သောကြာ", "စနေ"];
    const months = [
      "ဇန်နဝါရီ", "ဖေဖော်ဝါရီ", "မတ်", "ဧပြီ", "မေ", "ဇွန်",
      "ဇူလိုင်", "ဩဂုတ်", "စက်တင်ဘာ", "အောက်တိုဘာ", "နိုဝင်ဘာ", "ဒီဇင်ဘာ",
    ];
    els.currentDateLabel.textContent = `${days[now.getDay()]}နေ့၊ ${months[now.getMonth()]} ${toMyanmarDigits(now.getDate())} ရက်`;
  }
}

function formatPublishedTime(isoString) {
  if (!isoString) return "";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "";

  const diffMins = Math.floor((Date.now() - date.getTime()) / 60000);
  if (diffMins < 1) return t("justNow");
  if (diffMins < 60) return t("minsAgo")(diffMins);
  const diffHrs = Math.floor(diffMins / 60);
  if (diffHrs < 24) return t("hoursAgo")(diffHrs);

  return date.toLocaleDateString(state.lang === "en" ? "en-US" : "my-MM", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

async function fetchLiveFacts() {
  try {
    const res = await apiFetch("/api/facts");
    if (!res.ok) return;
    const data = await res.json();
    if (Array.isArray(data.facts) && data.facts.length > 0) {
      state.facts = data.facts;
      state.factsUpdatedAt = data.updated_at || null;
      state.factIndex = 0;
      renderFactsBanner();
      startFactsAutoRotate();
    } else {
      els.factsSection.classList.add("hidden");
    }
  } catch {
    els.factsSection.classList.add("hidden");
  }
}

function renderFactsBanner() {
  if (!state.facts.length) {
    els.factsSection.classList.add("hidden");
    return;
  }
  els.factsSection.classList.remove("hidden");
  const idx = state.factIndex % state.facts.length;
  const current = state.facts[idx];

  els.factsHeading.textContent = t("factsHeading");
  els.factsCounter.textContent = `${idx + 1}/${state.facts.length}`;

  els.factsText.style.opacity = "0";
  window.setTimeout(() => {
    els.factsText.textContent = state.lang === "en" ? current.fact_en : current.fact_mm;
    els.factsText.style.opacity = "1";
  }, 110);

  els.factsUpdatedLabel.textContent = state.factsUpdatedAt
    ? t("factsUpdated")(formatPublishedTime(state.factsUpdatedAt))
    : "";

  els.factsDots.innerHTML = state.facts
    .map(
      (_, i) =>
        `<button type="button" data-fact-idx="${i}" aria-label="Fact ${i + 1}" class="facts-dot ${i === idx ? "active" : ""}"></button>`
    )
    .join("");
}

function startFactsAutoRotate() {
  if (state.factsTimer) clearInterval(state.factsTimer);
  if (state.facts.length <= 1) return;
  state.factsTimer = setInterval(() => {
    state.factIndex = (state.factIndex + 1) % state.facts.length;
    renderFactsBanner();
  }, 9000);
}

function syncThemeIcons() {
  const isDark = document.documentElement.classList.contains("dark");
  els.iconSun.classList.toggle("hidden", !isDark);
  els.iconMoon.classList.toggle("hidden", isDark);
}

function toggleTheme() {
  const isDark = document.documentElement.classList.toggle("dark");
  localStorage.setItem("unm_theme", isDark ? "dark" : "light");
  syncThemeIcons();
}

function applyLanguageUI() {
  document.documentElement.lang = state.lang === "en" ? "en" : "my";
  renderHeaderDate();

  els.searchDesktop.placeholder = t("searchPlaceholder");
  els.searchMobile.placeholder = t("searchPlaceholder");
  els.filterBtnLabelDesktop.textContent = t("filterBtn");
  els.filterBtnLabelMobile.textContent = t("filterBtn");
  els.resetFiltersBtn.textContent = t("clearAll");
  els.emptyTitle.textContent = t("emptyTitle");
  els.emptySubtitle.textContent = t("emptySubtitle");
  els.prevPageBtn.textContent = t("prevPage");
  els.nextPageBtn.textContent = t("nextPage");
  els.footerTagline.textContent = t("footerTagline");
  els.modalShareLabel.textContent = t("shareLink");

  els.filterSheetTitle.textContent = t("filterSheetTitle");
  els.sortSectionLabel.textContent = t("sortLabel");
  els.dateSectionLabel.textContent = t("dateLabel");
  els.catSectionLabel.textContent = t("catLabel");
  els.catMultiselectHint.textContent = t("catHint");
  els.sheetResetBtn.textContent = t("reset");
  els.sheetApplyBtn.textContent = t("apply");

  els.sortSegmented.querySelector('[data-sort="newest"]').textContent = t("sortNewest");
  els.sortSegmented.querySelector('[data-sort="oldest"]').textContent = t("sortOldest");
  els.datePresets.querySelector('[data-date-preset="all"]').textContent = t("dateAll");
  els.datePresets.querySelector('[data-date-preset="today"]').textContent = t("dateToday");
  els.datePresets.querySelector('[data-date-preset="yesterday"]').textContent = t("dateYesterday");

  els.langSwitcher.querySelectorAll(".unm-lang-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.lang === state.lang);
  });

  renderCategoryBar();
  renderActiveFilterChips();
  renderFactsBanner();
  renderFeed();
}

function renderCategoryBar() {
  const allActive = state.selectedCategories.size === 0;
  let html = `<button type="button" data-cat="All" class="cat-pill ${allActive ? "active" : ""}">${escapeHtml(t("all"))}</button>`;
  for (const cat of CATEGORY_LIST) {
    const active = state.selectedCategories.has(cat.key);
    html += `<button type="button" data-cat="${cat.key}" class="cat-pill ${active ? "active" : ""}">${escapeHtml(catLabel(cat.key))}</button>`;
  }
  els.categoryBar.innerHTML = html;
}

function renderActiveFilterChips() {
  const chips = [];
  if (state.sort === "oldest") chips.push(t("sortOldest"));
  if (state.selectedDate) chips.push(state.selectedDate);
  if (state.selectedCategories.size > 1) {
    chips.push([...state.selectedCategories].map(catLabel).join(" · "));
  }
  if (state.search) chips.push(`"${state.search}"`);

  const hasNonDefault = state.sort !== "newest" || Boolean(state.selectedDate) || state.selectedCategories.size > 0;
  document.querySelectorAll(".filter-active-dot").forEach((dot) => {
    dot.classList.toggle("hidden", !hasNonDefault);
  });

  if (chips.length === 0) {
    els.activeFiltersBar.classList.add("hidden");
    return;
  }

  els.activeFilterChips.innerHTML = chips.map((c) => `<span class="active-chip">${escapeHtml(c)}</span>`).join("");
  els.activeFiltersBar.classList.remove("hidden");
}

function openFilterSheet() {
  draftFilter.categories = new Set(state.selectedCategories);
  draftFilter.date = state.selectedDate;
  draftFilter.sort = state.sort;

  syncFilterSheetUI();
  els.filterModal.classList.remove("hidden");
  els.filterModal.classList.add("flex");
  document.body.style.overflow = "hidden";
}

function closeFilterSheet() {
  els.filterModal.classList.add("hidden");
  els.filterModal.classList.remove("flex");
  document.body.style.overflow = "";
}

function syncFilterSheetUI() {
  els.sortSegmented.querySelectorAll(".unm-seg-option").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.sort === draftFilter.sort);
  });

  const today = getMyanmarDateString(0);
  const yesterday = getMyanmarDateString(-1);
  els.datePicker.value = draftFilter.date;
  els.datePresets.querySelectorAll(".unm-preset-btn").forEach((btn) => {
    const preset = btn.dataset.datePreset;
    const isMatch =
      (preset === "all" && !draftFilter.date) ||
      (preset === "today" && draftFilter.date === today) ||
      (preset === "yesterday" && draftFilter.date === yesterday);
    btn.classList.toggle("active", isMatch);
  });

  const allSelected = draftFilter.categories.size === 0;
  let html = `<button type="button" data-sheet-cat="All" class="sheet-cat-pill ${allSelected ? "active" : ""}">${escapeHtml(t("all"))}</button>`;
  for (const cat of CATEGORY_LIST) {
    const active = draftFilter.categories.has(cat.key);
    html += `<button type="button" data-sheet-cat="${cat.key}" class="sheet-cat-pill ${active ? "active" : ""}">${escapeHtml(catLabel(cat.key))}</button>`;
  }
  els.sheetCategories.innerHTML = html;
}

function renderSkeletons() {
  els.heroSlot.classList.add("hidden");
  els.emptyState.classList.add("hidden");
  els.pagination.classList.add("hidden");

  els.newsGrid.innerHTML = Array.from({ length: 6 })
    .map(
      () => `
      <div class="unm-card rounded-[20px] overflow-hidden">
        <div class="aspect-video skeleton-pulse"></div>
        <div class="p-4 sm:p-5 space-y-3">
          <div class="h-3 w-20 rounded-full skeleton-pulse"></div>
          <div class="h-5 w-11/12 rounded-lg skeleton-pulse"></div>
          <div class="h-4 w-full rounded-lg skeleton-pulse"></div>
        </div>
      </div>`
    )
    .join("");
}

function buildImageBlock(article, isHero = false) {
  const mediaUrl = getArticleMediaUrl(article);
  if (!mediaUrl) return "";
  const wrapClass = isHero
    ? "article-img-wrap lg:col-span-7 aspect-video lg:aspect-auto lg:min-h-[340px] bg-black/5 dark:bg-white/5 overflow-hidden"
    : "article-img-wrap aspect-video w-full bg-black/5 dark:bg-white/5 overflow-hidden";
  const attrs = isHero ? `fetchpriority="high" decoding="async" width="800" height="450"` : `loading="lazy" decoding="async" width="800" height="450"`;

  return `
    <div class="${wrapClass}">
      <img
        src="${escapeHtml(mediaUrl)}"
        alt="${escapeHtml(article.title_mm)}"
        referrerpolicy="no-referrer"
        ${attrs}
        onerror="window.__unmHideBrokenMedia(this)"
        class="w-full h-full object-cover"
      />
    </div>`;
}

function buildHeroCard(article) {
  const meta = CATEGORY_MAP[article.category] || CATEGORY_MAP.General;
  const imgBlock = buildImageBlock(article, true);
  const timeStr = formatPublishedTime(article.published_at || article.created_at);
  const pubId = article.public_id || "";

  return `
    <article
      data-article-id="${article.id}"
      class="unm-card unm-card-hover rounded-[22px] overflow-hidden grid grid-cols-1 lg:grid-cols-12 cursor-pointer"
    >
      ${imgBlock}
      <div class="${imgBlock ? "lg:col-span-5" : "lg:col-span-12"} p-5 sm:p-7 flex flex-col justify-between">
        <div>
          <div class="flex items-center justify-between gap-2 mb-3">
            <span class="unm-badge ${meta.cls}">${escapeHtml(catLabel(article.category))}</span>
            <span class="text-[11.5px] font-medium unm-accent-text">${escapeHtml(t("featuredLabel"))}</span>
          </div>
          <h2 class="mm-headline text-[19px] sm:text-[22px] unm-text-primary mb-3">
            <a href="${escapeHtml(getArticlePath(article))}" class="hover:underline focus:outline-none">${escapeHtml(article.title_mm)}</a>
          </h2>
          <p class="mm-summary text-[14px] unm-text-secondary line-clamp-3">
            ${escapeHtml(article.summary_mm)}
          </p>
        </div>

        <div class="mt-5 pt-3.5 border-t border-black/5 dark:border-white/10 flex items-center justify-between text-[12px] unm-text-secondary">
          <time datetime="${escapeHtml(article.published_at || article.created_at || "")}">${escapeHtml(timeStr)}</time>
          <span class="font-mono opacity-75">${pubId ? `#${escapeHtml(pubId)}` : ""}</span>
        </div>
      </div>
    </article>`;
}

function buildGridCard(article) {
  const meta = CATEGORY_MAP[article.category] || CATEGORY_MAP.General;
  const imgBlock = buildImageBlock(article, false);
  const timeStr = formatPublishedTime(article.published_at || article.created_at);
  const pubId = article.public_id || "";

  return `
    <article
      data-article-id="${article.id}"
      class="unm-card unm-card-hover rounded-[18px] overflow-hidden flex flex-col cursor-pointer"
    >
      ${imgBlock}
      <div class="p-4 sm:p-5 flex-1 flex flex-col">
        <div class="flex items-center justify-between gap-2 mb-2.5">
          <span class="unm-badge ${meta.cls}">${escapeHtml(catLabel(article.category))}</span>
          <span class="text-[11px] font-mono unm-text-secondary opacity-70">${pubId ? `#${escapeHtml(pubId)}` : ""}</span>
        </div>
        <h3 class="mm-headline text-[16px] sm:text-[17px] unm-text-primary mb-2.5">
          <a href="${escapeHtml(getArticlePath(article))}" class="hover:underline focus:outline-none">${escapeHtml(article.title_mm)}</a>
        </h3>
        <p class="mm-summary text-[13.5px] unm-text-secondary line-clamp-2 mb-4 flex-1">
          ${escapeHtml(article.summary_mm)}
        </p>
        <div class="pt-3 border-t border-black/5 dark:border-white/10 flex items-center justify-between text-[12px] unm-text-secondary">
          <time datetime="${escapeHtml(article.published_at || article.created_at || "")}">${escapeHtml(timeStr)}</time>
        </div>
      </div>
    </article>`;
}

function renderFeed() {
  if (state.isLoading) return;

  if (!state.articles.length) {
    els.heroSlot.classList.add("hidden");
    els.heroSlot.innerHTML = "";
    els.newsGrid.innerHTML = "";
    els.emptyState.classList.remove("hidden");
    els.pagination.classList.add("hidden");
    return;
  }

  els.emptyState.classList.add("hidden");

  updateFeedItemListJsonLd(state.articles);
  const showHero = state.page === 1 && !state.search && state.articles.length >= 2;
  if (showHero) {
    els.heroSlot.innerHTML = buildHeroCard(state.articles[0]);
    els.heroSlot.classList.remove("hidden");
    els.newsGrid.innerHTML = state.articles.slice(1).map(buildGridCard).join("");
  } else {
    els.heroSlot.classList.add("hidden");
    els.heroSlot.innerHTML = "";
    els.newsGrid.innerHTML = state.articles.map(buildGridCard).join("");
  }

  if (state.totalPages > 1) {
    els.pagination.classList.remove("hidden");
    els.pageIndicator.textContent = t("pageLabel")(state.page, state.totalPages);
    els.prevPageBtn.disabled = state.page <= 1;
    els.nextPageBtn.disabled = state.page >= state.totalPages;
  } else {
    els.pagination.classList.add("hidden");
  }
}


function renderRelatedArticles(relatedList) {
  if (!els.modalRelatedSection || !els.modalRelatedList) return;
  if (!Array.isArray(relatedList) || !relatedList.length) {
    els.modalRelatedSection.classList.add("hidden");
    els.modalRelatedList.innerHTML = "";
    return;
  }
  els.modalRelatedHeading.textContent = t("relatedHeading") || "ဆက်စပ်သတင်းများ";
  els.modalRelatedList.innerHTML = relatedList
    .slice(0, 4)
    .map((rel) => {
      const rMeta = CATEGORY_MAP[rel.category] || CATEGORY_MAP.General;
      const rPath = getArticlePath(rel);
      const rTime = formatPublishedTime(rel.published_at || rel.created_at);
      return `
        <a
          href="${escapeHtml(rPath)}"
          data-related-pubid="${escapeHtml(rel.public_id || String(rel.id || ""))}"
          class="block rounded-2xl p-3.5 border border-black/8 dark:border-white/10 hover:border-blue-500/40 transition-colors bg-black/[0.015] dark:bg-white/[0.02]"
        >
          <div class="flex items-center justify-between gap-2 mb-1.5">
            <span class="unm-badge ${rMeta.cls} text-[10px]">${escapeHtml(catLabel(rel.category))}</span>
            <span class="text-[11px] unm-text-secondary">${escapeHtml(rTime)}</span>
          </div>
          <p class="text-[13.5px] font-semibold leading-[1.65] unm-text-primary line-clamp-2">${escapeHtml(rel.title_mm)}</p>
        </a>`;
    })
    .join("");
  els.modalRelatedSection.classList.remove("hidden");
}

async function loadRelatedForArticle(article) {
  if (Array.isArray(article.related) && article.related.length) {
    renderRelatedArticles(article.related);
    return;
  }
  const pubId = article.public_id || String(article.id || "");
  if (!pubId) {
    renderRelatedArticles([]);
    return;
  }
  try {
    const res = await apiFetch(`/api/news/${encodeURIComponent(pubId)}`);
    if (!res.ok) return;
    const full = await res.json();
    if (state.activeArticle && String(state.activeArticle.public_id || state.activeArticle.id) === String(pubId)) {
      renderRelatedArticles(full.related || []);
    }
  } catch {
    renderRelatedArticles([]);
  }
}

function openArticleModal(article, pushHistory = true) {
  state.activeArticle = article;
  const meta = CATEGORY_MAP[article.category] || CATEGORY_MAP.General;

  els.modalCategory.textContent = catLabel(article.category);
  els.modalCategory.className = `unm-badge ${meta.cls}`;
  els.modalPublicId.textContent = article.public_id ? `#${article.public_id}` : "";

  const mediaUrl = getArticleMediaUrl(article);
  if (mediaUrl) {
    els.modalImageWrap.style.display = "block";
    els.modalImage.src = mediaUrl;
    els.modalImage.alt = article.title_mm || "";
    els.modalImage.onerror = () => {
      els.modalImageWrap.style.display = "none";
    };
  } else {
    els.modalImageWrap.style.display = "none";
  }

  els.modalDate.textContent = formatPublishedTime(article.published_at || article.created_at);
  els.modalDate.setAttribute("datetime", article.published_at || article.created_at || "");
  els.modalTitle.textContent = article.title_mm;
  els.modalShareLabel.textContent = t("shareLink");

  const paragraphs = (article.content_mm || article.summary_mm || "")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  els.modalContent.innerHTML = paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join("");

  els.modalScrollBody.scrollTop = 0;
  els.modal.classList.remove("hidden");
  els.modal.classList.add("flex");
  document.body.style.overflow = "hidden";

  updateSeoForArticle(article);
  trackArticleView(article);
  renderRelatedArticles(article.related || []);
  loadRelatedForArticle(article);

  if (pushHistory && article.public_id) {
    const nextPath = getArticlePath(article);
    window.history.pushState({ articleId: article.public_id }, "", nextPath);
  }
}

function closeArticleModal(pushHistory = true) {
  state.activeArticle = null;
  els.modal.classList.add("hidden");
  els.modal.classList.remove("flex");
  document.body.style.overflow = "";
  updateSeoForHome();

  if (pushHistory) {
    const url = new URL(window.location.href);
    if (/^\/article\/\d+/.test(url.pathname)) {
      window.history.pushState({}, "", "/");
    } else if (url.searchParams.has("article")) {
      url.searchParams.delete("article");
      window.history.pushState({}, "", url.pathname + url.search);
    }
  }
}

async function openArticleFromUrlIfPresent() {
  const pathMatch = window.location.pathname.match(/^\/article\/(\d{7})\/?$/);
  const params = new URLSearchParams(window.location.search);
  const articleParam = pathMatch ? pathMatch[1] : (params.get("article") || "").trim();
  if (!articleParam) return;

  const localMatch = state.articles.find(
    (a) => String(a.public_id) === articleParam || String(a.id) === articleParam
  );
  if (localMatch) {
    openArticleModal(localMatch, false);
    return;
  }

  try {
    const res = await apiFetch(`/api/news/${encodeURIComponent(articleParam)}`);
    if (!res.ok) return;
    const article = await res.json();
    if (article && article.title_mm) {
      openArticleModal(article, false);
    }
  } catch {
    // Ignore invalid deep link
  }
}

async function fetchNews() {
  state.isLoading = true;
  els.statusBanner.classList.add("hidden");
  renderSkeletons();

  const params = new URLSearchParams({
    page: String(state.page),
    limit: String(state.limit),
    sort: state.sort,
  });

  if (state.selectedCategories.size > 0) {
    params.set("categories", [...state.selectedCategories].join(","));
  }
  if (state.selectedDate) params.set("date", state.selectedDate);
  if (state.search) params.set("search", state.search);

  try {
    const response = await apiFetch(`/api/news?${params.toString()}`);
    if (!response.ok) throw new Error("Request failed");
    const data = await response.json();

    state.articles = Array.isArray(data.articles) ? data.articles : [];
    state.total = Number(data.total || 0);
    state.totalPages = Math.max(1, Number(data.totalPages || 1));
  } catch {
    state.articles = [];
    els.statusBanner.textContent = t("errorLoad");
    els.statusBanner.classList.remove("hidden");
  } finally {
    state.isLoading = false;
    renderFeed();
  }
}

function resetAllFilters() {
  state.selectedCategories.clear();
  state.selectedDate = "";
  state.sort = "newest";
  state.search = "";
  state.page = 1;
  els.searchDesktop.value = "";
  els.searchMobile.value = "";
  renderCategoryBar();
  renderActiveFilterChips();
  fetchNews();
}

els.themeToggleBtn.addEventListener("click", toggleTheme);

els.langSwitcher.addEventListener("click", (e) => {
  const btn = e.target.closest(".unm-lang-btn");
  if (!btn) return;
  const nextLang = btn.dataset.lang;
  if (nextLang && nextLang !== state.lang) {
    state.lang = nextLang;
    localStorage.setItem("unm_lang", nextLang);
    applyLanguageUI();
  }
});

let searchDebounce = null;
function onSearchInput(val) {
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(() => {
    state.search = val.trim().slice(0, 80);
    els.searchDesktop.value = val;
    els.searchMobile.value = val;
    state.page = 1;
    renderActiveFilterChips();
    fetchNews();
  }, 320);
}
els.searchDesktop.addEventListener("input", (e) => onSearchInput(e.target.value));
els.searchMobile.addEventListener("input", (e) => onSearchInput(e.target.value));

els.categoryBar.addEventListener("click", (e) => {
  const btn = e.target.closest(".cat-pill");
  if (!btn) return;
  const key = btn.dataset.cat;
  if (key === "All") {
    state.selectedCategories.clear();
  } else if (state.selectedCategories.has(key)) {
    state.selectedCategories.delete(key);
  } else {
    state.selectedCategories.add(key);
  }
  state.page = 1;
  renderCategoryBar();
  renderActiveFilterChips();
  fetchNews();
});

els.resetFiltersBtn.addEventListener("click", resetAllFilters);

els.factsPrevBtn.addEventListener("click", () => {
  if (!state.facts.length) return;
  state.factIndex = (state.factIndex - 1 + state.facts.length) % state.facts.length;
  renderFactsBanner();
  startFactsAutoRotate();
});
els.factsNextBtn.addEventListener("click", () => {
  if (!state.facts.length) return;
  state.factIndex = (state.factIndex + 1) % state.facts.length;
  renderFactsBanner();
  startFactsAutoRotate();
});
els.factsDots.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-fact-idx]");
  if (!btn) return;
  state.factIndex = Number(btn.dataset.factIdx);
  renderFactsBanner();
  startFactsAutoRotate();
});
els.factsSection.addEventListener("mouseenter", () => {
  if (state.factsTimer) clearInterval(state.factsTimer);
});
els.factsSection.addEventListener("mouseleave", startFactsAutoRotate);

els.filterSheetBtnDesktop.addEventListener("click", openFilterSheet);
els.filterSheetBtnMobile.addEventListener("click", openFilterSheet);
els.filterCloseBtn.addEventListener("click", closeFilterSheet);
els.filterModal.addEventListener("click", (e) => {
  if (e.target === els.filterModal) closeFilterSheet();
});

els.sortSegmented.addEventListener("click", (e) => {
  const btn = e.target.closest(".unm-seg-option");
  if (!btn) return;
  draftFilter.sort = btn.dataset.sort;
  syncFilterSheetUI();
});

els.datePresets.addEventListener("click", (e) => {
  const btn = e.target.closest(".unm-preset-btn");
  if (!btn) return;
  const preset = btn.dataset.datePreset;
  if (preset === "all") draftFilter.date = "";
  else if (preset === "today") draftFilter.date = getMyanmarDateString(0);
  else if (preset === "yesterday") draftFilter.date = getMyanmarDateString(-1);
  syncFilterSheetUI();
});

els.datePicker.addEventListener("change", (e) => {
  draftFilter.date = e.target.value;
  syncFilterSheetUI();
});

els.sheetCategories.addEventListener("click", (e) => {
  const btn = e.target.closest(".sheet-cat-pill");
  if (!btn) return;
  const key = btn.dataset.sheetCat;
  if (key === "All") {
    draftFilter.categories.clear();
  } else if (draftFilter.categories.has(key)) {
    draftFilter.categories.delete(key);
  } else {
    draftFilter.categories.add(key);
  }
  syncFilterSheetUI();
});

els.sheetResetBtn.addEventListener("click", () => {
  draftFilter.categories.clear();
  draftFilter.date = "";
  draftFilter.sort = "newest";
  syncFilterSheetUI();
});

els.sheetApplyBtn.addEventListener("click", () => {
  state.selectedCategories = new Set(draftFilter.categories);
  state.selectedDate = draftFilter.date;
  state.sort = draftFilter.sort;
  state.page = 1;
  closeFilterSheet();
  renderCategoryBar();
  renderActiveFilterChips();
  fetchNews();
});

function handleCardClick(e) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const card = e.target.closest("article[data-article-id]");
  if (!card) return;
  if (e.target.closest("a")) e.preventDefault();
  const id = Number(card.dataset.articleId);
  const article = state.articles.find((a) => a.id === id);
  if (article) openArticleModal(article, true);
}
els.heroSlot.addEventListener("click", handleCardClick);
els.newsGrid.addEventListener("click", handleCardClick);

els.modalShareBtn.addEventListener("click", async () => {
  if (!state.activeArticle) return;
  const shareUrl = getArticleFullUrl(state.activeArticle);
  try {
    if (navigator.share) {
      await navigator.share({ title: state.activeArticle.title_mm, url: shareUrl });
      return;
    }
    await navigator.clipboard.writeText(shareUrl);
    els.modalShareLabel.textContent = t("copiedLink");
    setTimeout(() => {
      els.modalShareLabel.textContent = t("shareLink");
    }, 1800);
  } catch {
    // Ignore clipboard error
  }
});

els.modalCloseBtn.addEventListener("click", () => closeArticleModal(true));
els.modal.addEventListener("click", (e) => {
  if (e.target === els.modal) closeArticleModal(true);
});
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (!els.modal.classList.contains("hidden")) closeArticleModal(true);
    if (!els.filterModal.classList.contains("hidden")) closeFilterSheet();
  }
});
window.addEventListener("popstate", () => {
  const params = new URLSearchParams(window.location.search);
  if (!params.get("article") && !els.modal.classList.contains("hidden")) {
    closeArticleModal(false);
  } else if (params.get("article")) {
    openArticleFromUrlIfPresent();
  }
});

els.prevPageBtn.addEventListener("click", () => {
  if (state.page > 1) {
    state.page -= 1;
    fetchNews();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
});
els.nextPageBtn.addEventListener("click", () => {
  if (state.page < state.totalPages) {
    state.page += 1;
    fetchNews();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
});

syncThemeIcons();
applyLanguageUI();
fetchLiveFacts();
fetchNews().then(() => {
  openArticleFromUrlIfPresent();
});


if (els.modalRelatedList) {
  els.modalRelatedList.addEventListener("click", async (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const link = e.target.closest("a[data-related-pubid]");
    if (!link) return;
    e.preventDefault();
    const pubId = link.dataset.relatedPubid;
    const local = state.articles.find((a) => String(a.public_id) === pubId || String(a.id) === pubId);
    if (local) {
      openArticleModal(local, true);
      return;
    }
    try {
      const res = await apiFetch(`/api/news/${encodeURIComponent(pubId)}`);
      if (res.ok) {
        const full = await res.json();
        if (full && full.title_mm) openArticleModal(full, true);
      }
    } catch {
      // Ignore error
    }
  });
}
