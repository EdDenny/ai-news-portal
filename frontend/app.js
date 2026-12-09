/**
 * Update News Myanmar — Minimalist iOS News Portal App (v3)
 * - Full UI Bilingual Switcher (Burmese / English)
 * - iOS Light / Dark Mode
 * - Multi-Select 8 Categories + Date Picker + Sort (Newest / Oldest) via Clean Filter Sheet
 * - Featured Hero Card + 3-Column Responsive Editorial Grid
 * - Single-Active HTML5 Audio + Speed Controls (0.75x - 1.5x)
 */

const API_BASE_URL = "https://ai-news-portal-api.www-goodguys.workers.dev";

const FALLBACK_IMAGE_URI =
  "data:image/svg+xml;charset=UTF-8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450" width="800" height="450">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#1C1C1E"/>
          <stop offset="100%" stop-color="#2C2C2E"/>
        </linearGradient>
      </defs>
      <rect width="800" height="450" fill="url(#bg)"/>
      <text x="400" y="235" fill="#98989D" font-family="-apple-system, sans-serif" font-size="24" font-weight="600" text-anchor="middle">Update News Myanmar</text>
    </svg>`
  );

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
    readMore: "အပြည့်အစုံ ဖတ်ရန်",
    listenAudio: "အသံဖြင့် နားဆင်ရန်",
    audioPreparing: "အသံဖိုင် ပြင်ဆင်နေဆဲ...",
    speedLabel: "အမြန်နှုန်း",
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
    readMore: "Read full story",
    listenAudio: "Listen to article",
    audioPreparing: "Preparing audio...",
    speedLabel: "Speed",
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
  playbackRate: 1,
};

// Temporary state inside Filter Sheet before clicking Apply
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
  mobileSearchToggle: document.getElementById("mobile-search-toggle"),
  mobileSearchBar: document.getElementById("mobile-search-bar"),
  filterSheetBtn: document.getElementById("filter-sheet-btn"),
  filterBtnLabel: document.getElementById("filter-btn-label"),
  filterActiveBadge: document.getElementById("filter-active-badge"),
  langSwitcher: document.getElementById("lang-switcher"),
  themeToggleBtn: document.getElementById("theme-toggle-btn"),
  iconSun: document.getElementById("icon-sun"),
  iconMoon: document.getElementById("icon-moon"),
  categoryBar: document.getElementById("category-bar"),
  activeFiltersBar: document.getElementById("active-filters-bar"),
  activeFilterChips: document.getElementById("active-filter-chips"),
  resetFiltersBtn: document.getElementById("reset-filters-btn"),
  statusBanner: document.getElementById("status-banner"),
  heroSlot: document.getElementById("hero-slot"),
  newsGrid: document.getElementById("news-grid"),
  emptyState: document.getElementById("empty-state"),
  emptyTitle: document.getElementById("empty-title"),
  emptySubtitle: document.getElementById("empty-subtitle"),
  pagination: document.getElementById("pagination"),
  prevPageBtn: document.getElementById("prev-page-btn"),
  nextPageBtn: document.getElementById("next-page-btn"),
  pageIndicator: document.getElementById("page-indicator"),
  // Filter Sheet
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
  // Reader Modal
  modal: document.getElementById("article-modal"),
  modalCloseBtn: document.getElementById("modal-close-btn"),
  modalScrollBody: document.getElementById("modal-scroll-body"),
  modalCategory: document.getElementById("modal-category"),
  modalPublicId: document.getElementById("modal-public-id"),
  modalImage: document.getElementById("modal-image"),
  modalAudioWrapper: document.getElementById("modal-audio-wrapper"),
  modalAudioLabel: document.getElementById("modal-audio-label"),
  modalAudio: document.getElementById("modal-audio"),
  modalDate: document.getElementById("modal-date"),
  modalTitle: document.getElementById("modal-title"),
  modalContent: document.getElementById("modal-content"),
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

function renderHeaderDate() {
  const now = new Date();
  els.footerYear.textContent = String(now.getFullYear());
  if (state.lang === "en") {
    els.currentDateLabel.textContent = now.toLocaleDateString("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
    });
  } else {
    const days = ["တနင်္ဂနွေ", "တနင်္လာ", "အင်္ဂါ", "ဗုဒ္ဓဟူး", "ကြာသပတေး", "သောကြာ", "စနေ"];
    const months = [
      "ဇန်နဝါရီ", "ဖေဖော်ဝါရီ", "မတ်", "ဧပြီ", "မေ", "ဇွန်",
      "ဇူလိုင်", "ဩဂုတ်", "စက်တင်ဘာ", "အောက်တိုဘာ", "နိုဝင်ဘာ", "ဒီဇင်ဘာ",
    ];
    els.currentDateLabel.textContent = `${days[now.getDay()]}နေ့၊ ${months[now.getMonth()]} ${toMyanmarDigits(now.getDate())} ရက်၊ ${toMyanmarDigits(now.getFullYear())}`;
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

  return date.toLocaleDateString(state.lang === "en" ? "en-US" : "en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function syncThemeIcons() {
  const isDark = document.documentElement.classList.contains("dark");
  els.iconSun.classList.toggle("hidden", !isDark);
  els.iconMoon.classList.toggle("hidden", isDark);
}

function applyLanguageUI() {
  document.documentElement.lang = state.lang;
  els.langSwitcher.querySelectorAll(".ios-lang-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.lang === state.lang);
  });

  renderHeaderDate();
  els.searchDesktop.placeholder = t("searchPlaceholder");
  els.searchMobile.placeholder = t("searchPlaceholder");
  els.filterBtnLabel.textContent = t("filterBtn");
  els.resetFiltersBtn.textContent = t("clearAll");
  els.emptyTitle.textContent = t("emptyTitle");
  els.emptySubtitle.textContent = t("emptySubtitle");
  els.prevPageBtn.textContent = t("prevPage");
  els.nextPageBtn.textContent = t("nextPage");
  els.footerTagline.textContent = t("footerTagline");
  els.modalAudioLabel.textContent = t("listenAudio");

  // Filter Sheet labels
  els.filterSheetTitle.textContent = t("filterSheetTitle");
  els.sortSectionLabel.textContent = t("sortLabel");
  els.sortSegmented.querySelector('[data-sort="newest"]').textContent = t("sortNewest");
  els.sortSegmented.querySelector('[data-sort="oldest"]').textContent = t("sortOldest");
  els.dateSectionLabel.textContent = t("dateLabel");
  els.datePresets.querySelector('[data-date-preset="all"]').textContent = t("dateAll");
  els.datePresets.querySelector('[data-date-preset="today"]').textContent = t("dateToday");
  els.datePresets.querySelector('[data-date-preset="yesterday"]').textContent = t("dateYesterday");
  els.catSectionLabel.textContent = t("catLabel");
  els.catMultiselectHint.textContent = t("catHint");
  els.sheetResetBtn.textContent = t("reset");
  els.sheetApplyBtn.textContent = t("apply");

  renderCategoryBar();
  renderActiveFiltersBar();
  if (state.articles.length) {
    renderArticles(state.articles);
    renderPagination();
  }
}

function renderCategoryBar() {
  const isAll = state.selectedCategories.size === 0;
  const allBtn = `<button type="button" data-category="All" class="ios-pill ${isAll ? "active" : ""}">${escapeHtml(t("all"))}</button>`;
  const catBtns = CATEGORY_LIST.map((c) => {
    const active = state.selectedCategories.has(c.key);
    return `<button type="button" data-category="${c.key}" class="ios-pill ${active ? "active" : ""}">${escapeHtml(catLabel(c.key))}</button>`;
  }).join("");
  els.categoryBar.innerHTML = allBtn + catBtns;
}

function renderActiveFiltersBar() {
  const chips = [];
  if (state.sort === "oldest") {
    chips.push(`<span class="filter-chip">${escapeHtml(t("sortOldest"))}</span>`);
  }
  if (state.selectedDate) {
    chips.push(`<span class="filter-chip">📅 ${escapeHtml(state.selectedDate)}</span>`);
  }
  if (state.selectedCategories.size > 1) {
    state.selectedCategories.forEach((key) => {
      chips.push(`<span class="filter-chip">${escapeHtml(catLabel(key))}</span>`);
    });
  }

  const hasFilterBadge = Boolean(state.selectedDate || state.sort !== "newest" || state.selectedCategories.size > 0);
  els.filterActiveBadge.classList.toggle("hidden", !hasFilterBadge);

  if (chips.length > 0) {
    els.activeFilterChips.innerHTML = chips.join("");
    els.activeFiltersBar.classList.remove("hidden");
  } else {
    els.activeFiltersBar.classList.add("hidden");
  }
}

function setGlobalPlaybackRate(rate) {
  state.playbackRate = rate;
  document.querySelectorAll("audio").forEach((a) => { a.playbackRate = rate; });
  document.querySelectorAll("button[data-speed]").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.speed) === rate);
  });
}

document.addEventListener(
  "play",
  (event) => {
    const target = event.target;
    if (target && target.tagName === "AUDIO") {
      target.playbackRate = state.playbackRate;
      document.querySelectorAll("audio").forEach((a) => {
        if (a !== target && !a.paused) a.pause();
      });
    }
  },
  true
);

function buildSpeedButtonsHtml(activeRate) {
  return [0.75, 1, 1.25, 1.5]
    .map((spd) => `<button type="button" data-speed="${spd}" class="speed-btn ${spd === activeRate ? "active" : ""}">${spd}x</button>`)
    .join("");
}

function buildAudioBlockHtml(article) {
  if (article.audio_url) {
    return `
      <div class="mt-4 pt-3 ios-divider space-y-2" data-no-modal="true">
        <audio controls preload="none" src="${escapeHtml(article.audio_url)}" class="custom-audio w-full"></audio>
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] ios-text-secondary">${escapeHtml(t("speedLabel"))}</span>
          <div class="ios-segmented inline-flex items-center p-0.5 rounded-[8px]">
            ${buildSpeedButtonsHtml(state.playbackRate)}
          </div>
        </div>
      </div>`;
  }
  return `
    <div class="mt-4 pt-3 ios-divider flex items-center gap-2 text-[12px] ios-text-secondary">
      <span class="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse"></span>
      <span>${escapeHtml(t("audioPreparing"))}</span>
    </div>`;
}

function renderSkeletons(count = 6) {
  els.heroSlot.classList.add("hidden");
  els.emptyState.classList.add("hidden");
  els.pagination.classList.add("hidden");
  els.newsGrid.innerHTML = Array.from({ length: count })
    .map(
      () => `
      <div class="news-card">
        <div class="w-full aspect-video skeleton-box"></div>
        <div class="p-5 space-y-3">
          <div class="h-4 w-24 rounded-full skeleton-box"></div>
          <div class="h-5 w-full rounded skeleton-box"></div>
          <div class="h-5 w-3/4 rounded skeleton-box"></div>
          <div class="h-12 w-full rounded skeleton-box"></div>
        </div>
      </div>`
    )
    .join("");
}

function renderArticles(articles) {
  if (!articles.length) {
    els.heroSlot.classList.add("hidden");
    els.newsGrid.innerHTML = "";
    els.emptyState.classList.remove("hidden");
    els.pagination.classList.add("hidden");
    return;
  }

  els.emptyState.classList.add("hidden");

  // Show sleek Hero Featured Card on Page 1 when no search is active
  const showHero = state.page === 1 && !state.search && articles.length >= 2;
  let gridArticles = articles;

  if (showHero) {
    const hero = articles[0];
    gridArticles = articles.slice(1);
    const meta = CATEGORY_MAP[hero.category] || { cls: "badge-general" };
    const imgSrc = hero.image_url ? escapeHtml(hero.image_url) : FALLBACK_IMAGE_URI;
    const pubLabel = escapeHtml(formatPublishedTime(hero.published_at || hero.created_at));
    const idLabel = hero.public_id ? `#${escapeHtml(hero.public_id)}` : "";

    els.heroSlot.innerHTML = `
      <article class="hero-card grid grid-cols-1 lg:grid-cols-12">
        <div class="lg:col-span-7 aspect-video lg:aspect-auto ios-media-bg overflow-hidden cursor-pointer" data-open-article="${hero.id}">
          <img
            src="${imgSrc}"
            alt="${escapeHtml(hero.title_mm)}"
            onerror="this.onerror=null;this.src='${FALLBACK_IMAGE_URI}';"
            class="w-full h-full object-cover hover:scale-[1.02] transition-transform duration-300"
          />
        </div>
        <div class="lg:col-span-5 p-5 sm:p-7 flex flex-col justify-between">
          <div>
            <div class="flex items-center justify-between gap-2 mb-3">
              <div class="flex items-center gap-2">
                <span class="badge ${meta.cls}">${escapeHtml(catLabel(hero.category))}</span>
                <span class="text-[11px] font-semibold uppercase tracking-wider ios-accent-text">${escapeHtml(t("featuredLabel"))}</span>
              </div>
              <span class="text-[11px] font-mono ios-text-secondary">${idLabel}</span>
            </div>
            <h2 data-open-article="${hero.id}" class="text-[20px] sm:text-[23px] font-bold ios-text-primary burmese-heading cursor-pointer hover:opacity-80 transition mb-3">
              ${escapeHtml(hero.title_mm)}
            </h2>
            <p class="text-[14.5px] ios-text-secondary burmese-clamp-3">${escapeHtml(hero.summary_mm)}</p>
          </div>
          <div>
            ${buildAudioBlockHtml(hero)}
            <div class="mt-4 flex items-center justify-between text-[12px]">
              <time class="ios-text-secondary">${pubLabel}</time>
              <button type="button" data-open-article="${hero.id}" class="font-semibold ios-accent-text hover:opacity-80">
                ${escapeHtml(t("readMore"))} →
              </button>
            </div>
          </div>
        </div>
      </article>`;
    els.heroSlot.classList.remove("hidden");
  } else {
    els.heroSlot.classList.add("hidden");
  }

  els.newsGrid.innerHTML = gridArticles
    .map((article) => {
      const meta = CATEGORY_MAP[article.category] || { cls: "badge-general" };
      const imgSrc = article.image_url ? escapeHtml(article.image_url) : FALLBACK_IMAGE_URI;
      const pubLabel = escapeHtml(formatPublishedTime(article.published_at || article.created_at));
      const idLabel = article.public_id ? `#${escapeHtml(article.public_id)}` : "";

      return `
        <article class="news-card group" data-article-id="${article.id}">
          <div class="aspect-video ios-media-bg overflow-hidden cursor-pointer" data-open-article="${article.id}">
            <img
              src="${imgSrc}"
              alt="${escapeHtml(article.title_mm)}"
              loading="lazy"
              onerror="this.onerror=null;this.src='${FALLBACK_IMAGE_URI}';"
              class="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
            />
          </div>
          <div class="p-5 flex-1 flex flex-col">
            <div class="flex items-center justify-between gap-2 mb-2.5">
              <span class="badge ${meta.cls}">${escapeHtml(catLabel(article.category))}</span>
              <span class="text-[11px] font-mono ios-text-secondary">${idLabel}</span>
            </div>
            <h2 data-open-article="${article.id}" class="text-[16.5px] font-semibold ios-text-primary group-hover:opacity-80 transition cursor-pointer burmese-clamp-2 mb-2">
              ${escapeHtml(article.title_mm)}
            </h2>
            <p class="text-[13.5px] ios-text-secondary burmese-clamp-3 flex-1">
              ${escapeHtml(article.summary_mm)}
            </p>
            ${buildAudioBlockHtml(article)}
            <div class="mt-3.5 flex items-center justify-between text-[12px]">
              <time class="ios-text-secondary">${pubLabel}</time>
              <button type="button" data-open-article="${article.id}" class="font-semibold ios-accent-text hover:opacity-80">
                ${escapeHtml(t("readMore"))} →
              </button>
            </div>
          </div>
        </article>`;
    })
    .join("");
}

function renderPagination() {
  if (state.totalPages <= 1) {
    els.pagination.classList.add("hidden");
    return;
  }
  els.pagination.classList.remove("hidden");
  els.pageIndicator.textContent = t("pageLabel")(state.page, state.totalPages);
  els.prevPageBtn.disabled = state.page <= 1;
  els.nextPageBtn.disabled = state.page >= state.totalPages;
}

async function loadNews() {
  state.isLoading = true;
  els.statusBanner.classList.add("hidden");
  renderSkeletons(6);

  const params = new URLSearchParams({
    page: String(state.page),
    limit: String(state.limit),
    sort: state.sort,
  });

  if (state.selectedCategories.size > 0) {
    const arr = Array.from(state.selectedCategories);
    params.set("categories", arr.join(","));
    if (arr.length === 1) params.set("category", arr[0]);
  }
  if (state.selectedDate) {
    params.set("date", state.selectedDate);
  }
  if (state.search) {
    params.set("search", state.search);
  }

  try {
    const response = await fetch(`${API_BASE_URL.replace(/\/+$/, "")}/api/news?${params.toString()}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();

    state.articles = Array.isArray(data.articles) ? data.articles : [];
    state.total = Number(data.total || 0);
    state.page = Number(data.page || 1);
    state.totalPages = Number(data.totalPages || 1);

    renderArticles(state.articles);
    renderPagination();
  } catch (err) {
    console.error("Failed to load news:", err);
    els.newsGrid.innerHTML = "";
    els.statusBanner.textContent = t("errorLoad");
    els.statusBanner.classList.remove("hidden");
  } finally {
    state.isLoading = false;
  }
}

/* Filter Sheet Logic */
function syncFilterSheetUI() {
  els.sortSegmented.querySelectorAll(".ios-seg-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.sort === draftFilter.sort);
  });

  els.datePicker.value = draftFilter.date;
  let preset = "";
  if (!draftFilter.date) preset = "all";
  else if (draftFilter.date === getMyanmarDateString(0)) preset = "today";
  else if (draftFilter.date === getMyanmarDateString(-1)) preset = "yesterday";

  els.datePresets.querySelectorAll(".ios-seg-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.datePreset === preset);
  });

  els.sheetCategories.innerHTML = CATEGORY_LIST.map((c) => {
    const active = draftFilter.categories.has(c.key);
    return `<button type="button" data-sheet-cat="${c.key}" class="sheet-pill ${active ? "active" : ""}">${escapeHtml(catLabel(c.key))}</button>`;
  }).join("");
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

/* Reader Modal */
async function openArticleModal(articleId) {
  let article = state.articles.find((a) => Number(a.id) === Number(articleId));
  if (!article) {
    try {
      const res = await fetch(`${API_BASE_URL.replace(/\/+$/, "")}/api/news/${articleId}`);
      if (res.ok) article = await res.json();
    } catch {}
  }
  if (!article) return;

  const meta = CATEGORY_MAP[article.category] || { cls: "badge-general" };
  els.modalCategory.className = `badge ${meta.cls}`;
  els.modalCategory.textContent = catLabel(article.category);
  els.modalPublicId.textContent = article.public_id ? `ID: #${article.public_id}` : "";
  els.modalDate.textContent = formatPublishedTime(article.published_at || article.created_at);
  els.modalTitle.textContent = article.title_mm || "";

  els.modalImage.src = article.image_url || FALLBACK_IMAGE_URI;
  els.modalImage.alt = article.title_mm || "";
  els.modalImage.onerror = () => {
    els.modalImage.onerror = null;
    els.modalImage.src = FALLBACK_IMAGE_URI;
  };

  if (article.audio_url) {
    els.modalAudioWrapper.classList.remove("hidden");
    els.modalAudio.src = article.audio_url;
    els.modalAudio.playbackRate = state.playbackRate;
  } else {
    els.modalAudioWrapper.classList.add("hidden");
    els.modalAudio.pause();
    els.modalAudio.removeAttribute("src");
  }

  const paragraphs = String(article.content_mm || article.summary_mm || "")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  els.modalContent.innerHTML = paragraphs
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br />")}</p>`)
    .join("");

  els.modalScrollBody.scrollTop = 0;
  els.modal.classList.remove("hidden");
  els.modal.classList.add("flex");
  document.body.style.overflow = "hidden";
}

function closeArticleModal() {
  els.modalAudio.pause();
  els.modal.classList.add("hidden");
  els.modal.classList.remove("flex");
  document.body.style.overflow = "";
}

function setupEventListeners() {
  // Theme toggle
  els.themeToggleBtn.addEventListener("click", () => {
    const isDark = document.documentElement.classList.toggle("dark");
    localStorage.setItem("unm_theme", isDark ? "dark" : "light");
    syncThemeIcons();
  });

  // Language switcher
  els.langSwitcher.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-lang]");
    if (!btn || btn.dataset.lang === state.lang) return;
    state.lang = btn.dataset.lang;
    localStorage.setItem("unm_lang", state.lang);
    applyLanguageUI();
  });

  // Mobile search toggle
  els.mobileSearchToggle.addEventListener("click", () => {
    els.mobileSearchBar.classList.toggle("hidden");
    if (!els.mobileSearchBar.classList.contains("hidden")) {
      els.searchMobile.focus();
    }
  });

  // Synced debounced search
  let searchTimer = null;
  const onSearchInput = (val) => {
    els.searchDesktop.value = val;
    els.searchMobile.value = val;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = val.trim();
      state.page = 1;
      loadNews();
    }, 350);
  };
  els.searchDesktop.addEventListener("input", (e) => onSearchInput(e.target.value));
  els.searchMobile.addEventListener("input", (e) => onSearchInput(e.target.value));

  // Top category bar (supports multi-select!)
  els.categoryBar.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-category]");
    if (!btn) return;
    const key = btn.dataset.category;
    if (key === "All") {
      state.selectedCategories.clear();
    } else if (state.selectedCategories.has(key)) {
      state.selectedCategories.delete(key);
    } else {
      state.selectedCategories.add(key);
    }
    state.page = 1;
    renderCategoryBar();
    renderActiveFiltersBar();
    loadNews();
  });

  // Clear all filters
  els.resetFiltersBtn.addEventListener("click", () => {
    state.selectedCategories.clear();
    state.selectedDate = "";
    state.sort = "newest";
    state.page = 1;
    renderCategoryBar();
    renderActiveFiltersBar();
    loadNews();
  });

  // Filter Sheet controls
  els.filterSheetBtn.addEventListener("click", openFilterSheet);
  els.filterCloseBtn.addEventListener("click", closeFilterSheet);
  els.filterModal.addEventListener("click", (e) => {
    if (e.target === els.filterModal) closeFilterSheet();
  });

  els.sortSegmented.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-sort]");
    if (!btn) return;
    draftFilter.sort = btn.dataset.sort;
    syncFilterSheetUI();
  });

  els.datePresets.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-date-preset]");
    if (!btn) return;
    const p = btn.dataset.datePreset;
    if (p === "all") draftFilter.date = "";
    else if (p === "today") draftFilter.date = getMyanmarDateString(0);
    else if (p === "yesterday") draftFilter.date = getMyanmarDateString(-1);
    syncFilterSheetUI();
  });

  els.datePicker.addEventListener("change", (e) => {
    draftFilter.date = e.target.value;
    syncFilterSheetUI();
  });

  els.sheetCategories.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-sheet-cat]");
    if (!btn) return;
    const key = btn.dataset.sheetCat;
    if (draftFilter.categories.has(key)) draftFilter.categories.delete(key);
    else draftFilter.categories.add(key);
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
    renderActiveFiltersBar();
    loadNews();
  });

  // Pagination
  els.prevPageBtn.addEventListener("click", () => {
    if (state.page > 1 && !state.isLoading) {
      state.page -= 1;
      loadNews();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  });
  els.nextPageBtn.addEventListener("click", () => {
    if (state.page < state.totalPages && !state.isLoading) {
      state.page += 1;
      loadNews();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  });

  // Audio speed buttons + open article triggers
  document.addEventListener("click", (e) => {
    const speedBtn = e.target.closest("button[data-speed]");
    if (speedBtn) {
      const rate = Number(speedBtn.dataset.speed);
      if (Number.isFinite(rate) && rate > 0) setGlobalPlaybackRate(rate);
      return;
    }

    if (e.target.closest("audio")) return;
    const trigger = e.target.closest("[data-open-article]");
    if (trigger) {
      openArticleModal(Number(trigger.dataset.openArticle));
    }
  });

  els.modalCloseBtn.addEventListener("click", closeArticleModal);
  els.modal.addEventListener("click", (e) => {
    if (e.target === els.modal) closeArticleModal();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!els.modal.classList.contains("hidden")) closeArticleModal();
      if (!els.filterModal.classList.contains("hidden")) closeFilterSheet();
    }
  });
}

syncThemeIcons();
applyLanguageUI();
setupEventListeners();
loadNews();
