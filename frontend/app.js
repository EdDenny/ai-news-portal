/**
 * Update News Myanmar — Frontend Application
 * - iOS Light / Dark Mode Toggle (persisted in localStorage)
 * - 8 Multi-Select Categories + Date Filter (Myanmar Time UTC+6:30)
 * - 7-Digit Article ID Display & Search
 * - Single-Active HTML5 Audio Playback + Speed Control (0.75x - 1.5x)
 * - Zero External Source Links / Zero AI Branding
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

const CATEGORY_META = {
  Myanmar:  { text: "မြန်မာ",            cls: "badge-myanmar" },
  World:    { text: "နိုင်ငံတကာ",        cls: "badge-world" },
  Politics: { text: "နိုင်ငံရေး",         cls: "badge-politics" },
  Business: { text: "စီးပွားရေး",        cls: "badge-business" },
  Tech:     { text: "နည်းပညာ",          cls: "badge-tech" },
  Science:  { text: "သိပ္ပံနှင့်အာကာသ",   cls: "badge-science" },
  Health:   { text: "ကျန်းမာရေး",        cls: "badge-health" },
  General:  { text: "အထွေထွေ",          cls: "badge-general" },
};

const state = {
  selectedCategories: new Set(), // empty = All
  selectedDate: "",              // YYYY-MM-DD in Myanmar Time, empty = All dates
  search: "",
  page: 1,
  limit: 12,
  total: 0,
  totalPages: 1,
  articles: [],
  isLoading: false,
  playbackRate: 1,
};

const els = {
  currentDateMm: document.getElementById("current-date-mm"),
  footerYear: document.getElementById("footer-year"),
  searchInput: document.getElementById("search-input"),
  clearSearchBtn: document.getElementById("clear-search-btn"),
  categoryPills: document.getElementById("category-pills"),
  dateQuickButtons: document.getElementById("date-quick-buttons"),
  datePicker: document.getElementById("date-picker"),
  resultsCount: document.getElementById("results-count"),
  statusBanner: document.getElementById("status-banner"),
  newsGrid: document.getElementById("news-grid"),
  emptyState: document.getElementById("empty-state"),
  pagination: document.getElementById("pagination"),
  prevPageBtn: document.getElementById("prev-page-btn"),
  nextPageBtn: document.getElementById("next-page-btn"),
  pageIndicator: document.getElementById("page-indicator"),
  modal: document.getElementById("article-modal"),
  modalCloseBtn: document.getElementById("modal-close-btn"),
  modalScrollBody: document.getElementById("modal-scroll-body"),
  modalCategory: document.getElementById("modal-category"),
  modalPublicId: document.getElementById("modal-public-id"),
  modalImage: document.getElementById("modal-image"),
  modalAudioWrapper: document.getElementById("modal-audio-wrapper"),
  modalAudio: document.getElementById("modal-audio"),
  modalDate: document.getElementById("modal-date"),
  modalTitle: document.getElementById("modal-title"),
  modalContent: document.getElementById("modal-content"),
};

/**
 * Light / Dark Mode Management
 */
function syncThemeIcons() {
  const isDark = document.documentElement.classList.contains("dark");
  document.querySelectorAll(".theme-icon-sun").forEach((el) => el.classList.toggle("hidden", !isDark));
  document.querySelectorAll(".theme-icon-moon").forEach((el) => el.classList.toggle("hidden", isDark));
}

function toggleTheme() {
  const isDark = document.documentElement.classList.toggle("dark");
  localStorage.setItem("unm_theme", isDark ? "dark" : "light");
  syncThemeIcons();
}

/**
 * Myanmar Date Helpers (UTC+6:30)
 */
function getMyanmarDateString(offsetDays = 0) {
  const nowUtcMs = Date.now();
  const mmMs = nowUtcMs + 6.5 * 60 * 60 * 1000 + offsetDays * 24 * 60 * 60 * 1000;
  const d = new Date(mmMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function toMyanmarDigits(input) {
  const map = ["၀", "၁", "၂", "၃", "၄", "၅", "၆", "၇", "၈", "၉"];
  return String(input).replace(/\d/g, (d) => map[Number(d)]);
}

function renderBurmeseCurrentDate() {
  const now = new Date();
  const days = ["တနင်္ဂနွေ", "တနင်္လာ", "အင်္ဂါ", "ဗုဒ္ဓဟူး", "ကြာသပတေး", "သောကြာ", "စနေ"];
  const months = [
    "ဇန်နဝါရီ", "ဖေဖော်ဝါရီ", "မတ်", "ဧပြီ", "မေ", "ဇွန်",
    "ဇူလိုင်", "ဩဂုတ်", "စက်တင်ဘာ", "အောက်တိုဘာ", "နိုဝင်ဘာ", "ဒီဇင်ဘာ",
  ];
  els.currentDateMm.textContent = `${days[now.getDay()]}နေ့၊ ${months[now.getMonth()]} ${toMyanmarDigits(now.getDate())} ရက်၊ ${toMyanmarDigits(now.getFullYear())}`;
  els.footerYear.textContent = String(now.getFullYear());
}

function formatPublishedTime(isoString) {
  if (!isoString) return "";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "";

  const diffMinutes = Math.floor((Date.now() - date.getTime()) / 60000);
  if (diffMinutes < 1) return "ယခုလေးတင်";
  if (diffMinutes < 60) return `လွန်ခဲ့သော ${toMyanmarDigits(diffMinutes)} မိနစ်`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `လွန်ခဲ့သော ${toMyanmarDigits(diffHours)} နာရီ`;

  return date.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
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

/**
 * Audio Playback Speed & Single-Active Enforcement
 */
function setGlobalPlaybackRate(rate) {
  state.playbackRate = rate;
  document.querySelectorAll("audio").forEach((audioEl) => {
    audioEl.playbackRate = rate;
  });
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
      document.querySelectorAll("audio").forEach((audioEl) => {
        if (audioEl !== target && !audioEl.paused) {
          audioEl.pause();
        }
      });
    }
  },
  true
);

function buildSpeedButtonsHtml(activeRate) {
  return [0.75, 1, 1.25, 1.5]
    .map(
      (spd) =>
        `<button type="button" data-speed="${spd}" class="speed-btn ${
          spd === activeRate ? "active" : ""
        }">${spd}x</button>`
    )
    .join("");
}

function renderSkeletons(count = 6) {
  els.emptyState.classList.add("hidden");
  els.pagination.classList.add("hidden");
  els.newsGrid.innerHTML = Array.from({ length: count })
    .map(
      () => `
      <div class="news-card p-0">
        <div class="w-full aspect-video skeleton-box"></div>
        <div class="p-5 space-y-3">
          <div class="flex items-center justify-between">
            <div class="h-4 w-20 rounded-full skeleton-box"></div>
            <div class="h-4 w-24 rounded skeleton-box"></div>
          </div>
          <div class="h-6 w-full rounded skeleton-box"></div>
          <div class="h-6 w-3/4 rounded skeleton-box"></div>
          <div class="h-14 w-full rounded skeleton-box"></div>
        </div>
      </div>`
    )
    .join("");
}

function renderArticles(articles) {
  if (!articles.length) {
    els.newsGrid.innerHTML = "";
    els.emptyState.classList.remove("hidden");
    els.pagination.classList.add("hidden");
    return;
  }

  els.emptyState.classList.add("hidden");

  els.newsGrid.innerHTML = articles
    .map((article) => {
      const cat = CATEGORY_META[article.category] || {
        text: article.category,
        cls: "badge-general",
      };
      const imgSrc = article.image_url ? escapeHtml(article.image_url) : FALLBACK_IMAGE_URI;
      const publishedLabel = escapeHtml(formatPublishedTime(article.published_at || article.created_at));
      const publicIdLabel = article.public_id ? `#${escapeHtml(article.public_id)}` : "";

      const audioBlock = article.audio_url
        ? `
          <div class="mt-4 pt-3 ios-divider space-y-2" data-no-modal="true">
            <audio
              controls
              preload="none"
              src="${escapeHtml(article.audio_url)}"
              class="custom-audio w-full"
            ></audio>
            <div class="flex items-center justify-between gap-2">
              <span class="text-[11px] ios-text-secondary">အသံအမြန်နှုန်း</span>
              <div class="ios-segmented inline-flex items-center p-0.5 rounded-[8px]">
                ${buildSpeedButtonsHtml(state.playbackRate)}
              </div>
            </div>
          </div>`
        : `
          <div class="mt-4 pt-3 ios-divider flex items-center gap-2 text-[12px] ios-text-secondary">
            <span class="inline-block w-2 h-2 rounded-full bg-blue-500 animate-pulse"></span>
            <span>အသံဖိုင် ပြင်ဆင်နေဆဲ...</span>
          </div>`;

      return `
        <article class="news-card group" data-article-id="${article.id}">
          <div class="relative w-full aspect-video ios-media-bg overflow-hidden cursor-pointer" data-open-article="${article.id}">
            <img
              src="${imgSrc}"
              alt="${escapeHtml(article.title_mm)}"
              loading="lazy"
              onerror="this.onerror=null;this.src='${FALLBACK_IMAGE_URI}';"
              class="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
            />
            <span class="badge card-badge-overlay ${cat.cls} absolute top-3 left-3">
              ${escapeHtml(cat.text)}
            </span>
          </div>

          <div class="p-5 flex-1 flex flex-col">
            <div class="flex items-center justify-between gap-2 text-[12px] ios-text-secondary mb-2">
              <time class="whitespace-nowrap">${publishedLabel}</time>
              <span class="font-mono text-[11px] opacity-80">${publicIdLabel}</span>
            </div>

            <h2
              data-open-article="${article.id}"
              class="text-[17px] font-semibold ios-text-primary group-hover:opacity-80 transition-opacity cursor-pointer burmese-clamp-2 mb-2.5"
            >
              ${escapeHtml(article.title_mm)}
            </h2>

            <p class="text-[14px] ios-text-secondary burmese-clamp-3 flex-1">
              ${escapeHtml(article.summary_mm)}
            </p>

            ${audioBlock}

            <div class="mt-4 flex items-center justify-end">
              <button
                type="button"
                data-open-article="${article.id}"
                class="inline-flex items-center gap-1 text-[13px] font-semibold ios-accent-text hover:opacity-80 transition"
              >
                <span>အပြည့်အစုံ ဖတ်ရှုရန်</span>
                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.4" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
                </svg>
              </button>
            </div>
          </div>
        </article>`;
    })
    .join("");
}

function renderPagination() {
  els.resultsCount.textContent = `စုစုပေါင်း သတင်း ${toMyanmarDigits(state.total)} ပုဒ်`;

  if (state.totalPages <= 1) {
    els.pagination.classList.add("hidden");
    return;
  }

  els.pagination.classList.remove("hidden");
  els.pageIndicator.textContent = `စာမျက်နှာ ${toMyanmarDigits(state.page)} / ${toMyanmarDigits(state.totalPages)}`;
  els.prevPageBtn.disabled = state.page <= 1;
  els.nextPageBtn.disabled = state.page >= state.totalPages;
}

function syncCategoryPillsUI() {
  const isAll = state.selectedCategories.size === 0;
  els.categoryPills.querySelectorAll(".ios-pill").forEach((pill) => {
    const cat = pill.dataset.category;
    if (cat === "All") {
      pill.classList.toggle("active", isAll);
    } else {
      pill.classList.toggle("active", state.selectedCategories.has(cat));
    }
  });
}

function syncDateButtonsUI(activePreset) {
  els.dateQuickButtons.querySelectorAll(".ios-seg-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.datePreset === activePreset);
  });
}

async function loadNews() {
  state.isLoading = true;
  els.statusBanner.classList.add("hidden");
  renderSkeletons(6);

  const params = new URLSearchParams({
    page: String(state.page),
    limit: String(state.limit),
  });

  if (state.selectedCategories.size > 0) {
    params.set("categories", Array.from(state.selectedCategories).join(","));
  }
  if (state.selectedDate) {
    params.set("date", state.selectedDate);
  }
  if (state.search) {
    params.set("search", state.search);
  }

  try {
    const response = await fetch(`${API_BASE_URL.replace(/\/+$/, "")}/api/news?${params.toString()}`);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = await response.json();

    state.articles = Array.isArray(data.articles) ? data.articles : [];
    state.total = Number(data.total || 0);
    state.page = Number(data.page || 1);
    state.totalPages = Number(data.totalPages || 1);

    renderArticles(state.articles);
    renderPagination();
  } catch (err) {
    console.error("Failed to fetch news:", err);
    els.newsGrid.innerHTML = "";
    els.statusBanner.textContent = "သတင်းများ ရယူရာတွင် အခက်အခဲရှိနေပါသည်။ ခဏနေပြီး ပြန်လည်ကြိုးစားပါ။";
    els.statusBanner.classList.remove("hidden");
  } finally {
    state.isLoading = false;
  }
}

async function openArticleModal(articleId) {
  let article = state.articles.find((a) => Number(a.id) === Number(articleId));

  if (!article) {
    try {
      const res = await fetch(`${API_BASE_URL.replace(/\/+$/, "")}/api/news/${articleId}`);
      if (res.ok) {
        article = await res.json();
      }
    } catch (err) {
      console.error("Error fetching single article:", err);
    }
  }

  if (!article) return;

  const cat = CATEGORY_META[article.category] || {
    text: article.category,
    cls: "badge-general",
  };

  els.modalCategory.className = `badge ${cat.cls}`;
  els.modalCategory.textContent = cat.text;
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
    .map((para) => `<p>${escapeHtml(para).replace(/\n/g, "<br />")}</p>`)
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
  // Light / Dark Mode Toggle
  document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
    btn.addEventListener("click", toggleTheme);
  });

  // Multi-Select Categories
  els.categoryPills.addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-category]");
    if (!btn) return;
    const cat = btn.dataset.category;

    if (cat === "All") {
      state.selectedCategories.clear();
    } else {
      if (state.selectedCategories.has(cat)) {
        state.selectedCategories.delete(cat);
      } else {
        state.selectedCategories.add(cat);
      }
    }

    state.page = 1;
    syncCategoryPillsUI();
    loadNews();
  });

  // Quick Date Presets (All / Today / Yesterday)
  els.dateQuickButtons.addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-date-preset]");
    if (!btn) return;
    const preset = btn.dataset.datePreset;

    if (preset === "all") {
      state.selectedDate = "";
      els.datePicker.value = "";
    } else if (preset === "today") {
      state.selectedDate = getMyanmarDateString(0);
      els.datePicker.value = state.selectedDate;
    } else if (preset === "yesterday") {
      state.selectedDate = getMyanmarDateString(-1);
      els.datePicker.value = state.selectedDate;
    }

    state.page = 1;
    syncDateButtonsUI(preset);
    loadNews();
  });

  // Specific Calendar Date Picker
  els.datePicker.addEventListener("change", () => {
    const val = els.datePicker.value;
    state.selectedDate = val;
    state.page = 1;

    if (!val) {
      syncDateButtonsUI("all");
    } else if (val === getMyanmarDateString(0)) {
      syncDateButtonsUI("today");
    } else if (val === getMyanmarDateString(-1)) {
      syncDateButtonsUI("yesterday");
    } else {
      syncDateButtonsUI("");
    }
    loadNews();
  });

  // Debounced Search
  let searchTimer = null;
  els.searchInput.addEventListener("input", () => {
    const value = els.searchInput.value.trim();
    els.clearSearchBtn.classList.toggle("hidden", !value);
    els.clearSearchBtn.classList.toggle("flex", Boolean(value));

    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = value;
      state.page = 1;
      loadNews();
    }, 350);
  });

  els.clearSearchBtn.addEventListener("click", () => {
    els.searchInput.value = "";
    els.clearSearchBtn.classList.add("hidden");
    els.clearSearchBtn.classList.remove("flex");
    state.search = "";
    state.page = 1;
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

  // Global Audio Speed Controls
  document.addEventListener("click", (event) => {
    const speedBtn = event.target.closest("button[data-speed]");
    if (!speedBtn) return;
    const rate = Number(speedBtn.dataset.speed);
    if (Number.isFinite(rate) && rate > 0) {
      setGlobalPlaybackRate(rate);
    }
  });

  // Open Reader Modal
  els.newsGrid.addEventListener("click", (event) => {
    if (event.target.closest("button[data-speed]") || event.target.closest("audio")) return;
    const trigger = event.target.closest("[data-open-article]");
    if (!trigger) return;
    openArticleModal(Number(trigger.dataset.openArticle));
  });

  // Close Reader Modal
  els.modalCloseBtn.addEventListener("click", closeArticleModal);

  els.modal.addEventListener("click", (event) => {
    if (event.target === els.modal) {
      closeArticleModal();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !els.modal.classList.contains("hidden")) {
      closeArticleModal();
    }
  });
}

// Initialize
syncThemeIcons();
renderBurmeseCurrentDate();
setupEventListeners();
loadNews();
