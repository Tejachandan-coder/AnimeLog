
/* =========================================
   ANIMELOG — ANIME MANAGEMENT SYSTEM
   API: AniList GraphQL
   Storage: Browser localStorage
   ========================================= */

const API_URL = "https://graphql.anilist.co";
// =========================================
// DOM ELEMENT REFERENCES
// =========================================

const animeForm = document.getElementById("animeForm");
const animeInput = document.getElementById("animeInput");
const searchButton = document.getElementById("searchButton");
const searchResults = document.getElementById("searchResults");
const message = document.getElementById("message");

if (!animeForm || !animeInput || !searchButton || !searchResults || !message) {
    console.error("AnimeLog: Search elements are missing from index.html.");
}

const STORAGE_KEY = "anime-log-list";
const CACHE_DURATION = 5 * 60 * 1000;
const REQUEST_TIMEOUT = 12000;
const MAX_RESULTS = 8;

const STATUSES = {
    watching: "Watching",
    completed: "Completed",
    plan: "Plan to Watch",
    onhold: "On Hold",
    dropped: "Dropped"
};

let animeCollection = loadCollection();
let currentFilter = "all";
let searchCache = new Map();
let searchRequestId = 0;


// =========================================
// DOM ELEMENTS
// =========================================

const animeList = document.getElementById("animeList");
const emptyState = document.getElementById("emptyState");

const totalCount = document.getElementById("totalCount");
const trackingCount = document.getElementById("trackingCount");

const completedCount = document.getElementById("completedCount");
const watchingCount = document.getElementById("watchingCount");
const planCount = document.getElementById("planCount");

const collectionLabel = document.getElementById("collectionLabel");

const allFilterCount = document.getElementById("allFilterCount");
const watchingFilterCount = document.getElementById("watchingFilterCount");
const completedFilterCount = document.getElementById("completedFilterCount");
const planFilterCount = document.getElementById("planFilterCount");
const onHoldFilterCount = document.getElementById("onHoldFilterCount");
const droppedFilterCount = document.getElementById("droppedFilterCount");

const statusFilters = document.getElementById("statusFilters");
const sortSelect = document.getElementById("sortSelect");


// =========================================
// STORAGE AND DATA MIGRATION
// =========================================

function loadCollection() {
    try {
        const savedData = localStorage.getItem(STORAGE_KEY);

        if (!savedData) {
            return [];
        }

        const parsedData = JSON.parse(savedData);

        if (!Array.isArray(parsedData)) {
            return [];
        }

        const migratedData = parsedData
            .map(item => normalizeStoredAnime(item))
            .filter(Boolean);

        return migratedData;

    } catch (error) {
        console.error("Could not load AnimeLog data:", error);
        return [];
    }
}


function normalizeStoredAnime(item) {

    // Support older collections containing only anime titles.
    if (typeof item === "string") {
        const title = item.trim();

        if (!title) return null;

        return {
            mal_id: `legacy-${title.toLowerCase()}`,
            title,
            image_url: "",
            score: null,
            episodes: null,
            format: "",
            status: "completed",
            progress: 0,
            personalRating: null,
            comment: ""
        };
    }

    if (!item || typeof item !== "object" || !item.title) {
        return null;
    }

    const validStatuses = Object.keys(STATUSES);

    const status = validStatuses.includes(item.status)
        ? item.status
        : "completed";

    const episodes = validNumber(item.episodes);
    const progress = validNumber(item.progress);

    return {
        ...item,

        mal_id: String(item.mal_id || `legacy-${item.title}`),

        title: String(item.title),

        image_url: typeof item.image_url === "string"
            ? item.image_url
            : "",

        score: validNumber(item.score),

        episodes,

        format: item.format || "",

        status,

        progress: episodes !== null
            ? Math.min(progress ?? 0, episodes)
            : progress ?? 0,

        personalRating: normalizeRating(item.personalRating),

        comment: typeof item.comment === "string"
            ? item.comment
            : ""
    };
}


function validNumber(value) {
    if (
        value === null ||
        value === undefined ||
        value === ""
    ) {
        return null;
    }

    const number = Number(value);

    return Number.isFinite(number) && number >= 0
        ? number
        : null;
}


function normalizeRating(value) {
    const rating = validNumber(value);

    if (rating === null) return null;

    return Math.min(10, Math.max(1, rating));
}


function saveCollection() {
    try {
        localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify(animeCollection)
        );

        return true;

    } catch (error) {
        console.error("Could not save AnimeLog data:", error);

        showMessage(
            "Storage is full or unavailable. Your latest changes may not be saved.",
            "error-message"
        );

        return false;
    }
}


// =========================================
// GENERAL HELPERS
// =========================================

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => {
        const entities = {
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#039;"
        };

        return entities[character];
    });
}


function showMessage(text, className = "") {
    message.textContent = text;
    message.className = `message ${className}`;
}


function getAnimeId(anime) {
    return String(anime.mal_id);
}


function findAnime(id) {
    return animeCollection.find(
        anime => getAnimeId(anime) === String(id)
    );
}


function getStatusLabel(status) {
    return STATUSES[status] || "Completed";
}


function formatScore(score) {
    return score === null || score === undefined
        ? "Not rated"
        : `${Number(score).toFixed(1)}/10`;
}


function getImage(imageURL) {
    return imageURL ||
        "https://placehold.co/300x400/171725/c4b5fd?text=Anime";
}


// =========================================
// ANILIST API
// =========================================

function normalizeAnime(anime) {
    return {
        mal_id: `anilist-${anime.id}`,

        title:
            anime.title.english ||
            anime.title.romaji ||
            anime.title.native ||
            "Unknown Anime",

        image_url: anime.coverImage.large || "",

        score: anime.averageScore !== null
            ? anime.averageScore / 10
            : null,

        episodes: validNumber(anime.episodes),

        format: anime.format || "",

        status: "plan",

        progress: 0,

        personalRating: null,

        comment: ""
    };
}


async function searchAnime(query) {

    const cacheKey = query.toLowerCase().trim();
    const cached = searchCache.get(cacheKey);

    if (
        cached &&
        Date.now() - cached.timestamp < CACHE_DURATION
    ) {
        return cached.results;
    }

    const controller = new AbortController();

    const timeout = setTimeout(
        () => controller.abort(),
        REQUEST_TIMEOUT
    );

    const graphqlQuery = `
        query ($search: String, $page: Int, $perPage: Int) {
            Page(page: $page, perPage: $perPage) {
                media(search: $search, type: ANIME, sort: SEARCH_MATCH) {
                    id
                    title {
                        english
                        romaji
                        native
                    }
                    coverImage {
                        large
                    }
                    averageScore
                    episodes
                    format
                }
            }
        }
    `;

    try {

        const response = await fetch(API_URL, {
            method: "POST",

            headers: {
                "Content-Type": "application/json",
                "Accept": "application/json"
            },

            body: JSON.stringify({
                query: graphqlQuery,

                variables: {
                    search: query,
                    page: 1,
                    perPage: MAX_RESULTS
                }
            }),

            signal: controller.signal
        });

        if (!response.ok) {
            throw new Error(
                `AniList request failed: ${response.status}`
            );
        }

        const data = await response.json();

        if (data.errors) {
            throw new Error(
                data.errors[0]?.message || "AniList API error"
            );
        }

        const results = (
            data.data?.Page?.media || []
        ).map(normalizeAnime);

        searchCache.set(cacheKey, {
            timestamp: Date.now(),
            results
        });

        return results;

    } finally {
        clearTimeout(timeout);
    }
}


// =========================================
// SEARCH FORM
// =========================================

animeForm.addEventListener("submit", async event => {

    event.preventDefault();

    const query = animeInput.value.trim();

    if (!query) {
        showMessage("Please enter an anime name.", "error-message");
        return;
    }

    const requestId = ++searchRequestId;

    searchResults.innerHTML = "";

    showMessage("Searching AniList...", "");

    searchButton.disabled = true;
    searchButton.textContent = "Searching...";

    try {

        const results = await searchAnime(query);

        // Ignore outdated responses.
        if (requestId !== searchRequestId) return;

        if (results.length === 0) {
            showMessage("No anime found. Try another title.", "");
            return;
        }

        renderSearchResults(results);

        showMessage(
            `${results.length} search results found.`,
            "success-message"
        );

    } catch (error) {

        if (requestId !== searchRequestId) return;

        console.error("Anime search failed:", error);

        if (error.name === "AbortError") {
            showMessage(
                "Search timed out. Please try again.",
                "error-message"
            );
        } else {
            showMessage(
                "Unable to connect to AniList. Check your internet and try again.",
                "error-message"
            );
        }

    } finally {

        if (requestId === searchRequestId) {
            searchButton.disabled = false;
            searchButton.textContent = "Search Anime";
        }
    }
});


// =========================================
// RENDER SEARCH RESULTS
// =========================================

function renderSearchResults(results) {

    searchResults.innerHTML = results.map(anime => {

        const id = escapeHTML(anime.mal_id);

        const alreadyAdded = animeCollection.some(
            item => getAnimeId(item) === anime.mal_id
        );

        return `
            <div class="search-card">

                <img
                    src="${escapeHTML(getImage(anime.image_url))}"
                    alt="${escapeHTML(anime.title)} poster"
                    loading="lazy"
                    onerror="this.onerror=null;this.src='https://placehold.co/300x400/171725/c4b5fd?text=Anime'"
                >

                <div class="search-card-info">

                    <h4>${escapeHTML(anime.title)}</h4>

                    <p>
                        ${escapeHTML(anime.format || "Anime")}
                        ·
                        ${anime.episodes ?? "?"} episodes
                    </p>

                    <p class="anime-score">
                        ★ ${formatScore(anime.score)}
                    </p>

                </div>

                <button
                    class="add-anime-btn"
                    data-action="add"
                    data-id="${id}"
                    ${alreadyAdded ? "disabled" : ""}
                >
                    ${alreadyAdded ? "Added" : "+ Add"}
                </button>

            </div>
        `;

    }).join("");
}


// =========================================
// ADD ANIME
// =========================================

searchResults.addEventListener("click", event => {

    const button = event.target.closest(
        '[data-action="add"]'
    );

    if (!button || button.disabled) return;

    const animeId = button.dataset.id;

    const results = searchCache.values();

    let selectedAnime = null;

    for (const cache of results) {

        selectedAnime = cache.results.find(
            anime => anime.mal_id === animeId
        );

        if (selectedAnime) break;
    }

    if (!selectedAnime) return;

    addAnime(selectedAnime);
});


function addAnime(anime) {

    const exists = animeCollection.some(
        item => getAnimeId(item) === anime.mal_id
    );

    if (exists) {
        showMessage("This anime is already in your collection.", "");
        return;
    }

    const newAnime = {
        ...anime,

        status: "plan",

        progress: 0,

        personalRating: null,

        comment: ""
    };

    animeCollection.unshift(newAnime);

    if (!saveCollection()) {
        animeCollection.shift();
        return;
    }

    renderCollection();
    updateStatistics();

    renderSearchResults(
        Array.from(searchCache.values())
            .flatMap(cache => cache.results)
    );

    showMessage(
        `${anime.title} added to your collection!`,
        "success-message"
    );
}


// =========================================
// REMOVE ANIME
// =========================================

function removeAnime(id) {

    const anime = findAnime(id);

    if (!anime) return;

    const confirmed = confirm(
        `Remove "${anime.title}" from your collection?`
    );

    if (!confirmed) return;

    const oldCollection = animeCollection;

    animeCollection = animeCollection.filter(
        item => getAnimeId(item) !== String(id)
    );

    if (!saveCollection()) {
        animeCollection = oldCollection;
        return;
    }

    renderCollection();
    updateStatistics();

    showMessage(
        `${anime.title} removed from your collection.`,
        "success-message"
    );
}


// =========================================
// COLLECTION FILTERING
// =========================================

statusFilters.addEventListener("click", event => {

    const button = event.target.closest("[data-status]");

    if (!button) return;

    currentFilter = button.dataset.status;

    document.querySelectorAll(".filter-btn").forEach(item => {
        item.classList.toggle("active", item === button);
    });

    renderCollection();
});


function getFilteredCollection() {

    let filtered = [...animeCollection];

    if (currentFilter !== "all") {
        filtered = filtered.filter(
            anime => anime.status === currentFilter
        );
    }

    const sortValue = sortSelect.value;

    if (sortValue === "title") {

        filtered.sort((a, b) =>
            a.title.localeCompare(b.title)
        );

    } else if (sortValue === "rating") {

        filtered.sort((a, b) =>
            (b.personalRating ?? -1) -
            (a.personalRating ?? -1)
        );

    } else {

        filtered.sort((a, b) =>
            (b.addedAt || 0) - (a.addedAt || 0)
        );
    }

    return filtered;
}


sortSelect.addEventListener("change", renderCollection);


// =========================================
// RENDER ANIME COLLECTION
// =========================================

function renderCollection() {

    const filtered = getFilteredCollection();

    collectionLabel.textContent =
        currentFilter === "all"
            ? "All Anime"
            : STATUSES[currentFilter];

    emptyState.style.display =
        filtered.length === 0 ? "block" : "none";

    animeList.innerHTML = filtered.map(anime => {

        const id = escapeHTML(getAnimeId(anime));

        const totalEpisodes = anime.episodes;
        const progress = anime.progress || 0;

        const progressPercent =
            totalEpisodes && totalEpisodes > 0
                ? Math.min(100, (progress / totalEpisodes) * 100)
                : 0;

        const ratingOptions = Array.from(
            { length: 10 },
            (_, index) => {
                const rating = index + 1;

                return `
                    <option
                        value="${rating}"
                        ${anime.personalRating === rating ? "selected" : ""}
                    >
                        ${rating}/10
                    </option>
                `;
            }
        ).join("");

        return `
            <article class="anime-card" data-id="${id}">

                <img
                    class="anime-poster"
                    src="${escapeHTML(getImage(anime.image_url))}"
                    alt="${escapeHTML(anime.title)} poster"
                    loading="lazy"
                    onerror="this.onerror=null;this.src='https://placehold.co/300x400/171725/c4b5fd?text=Anime'"
                >

                <div class="anime-info">

                    <h3>${escapeHTML(anime.title)}</h3>

                    <p>
                        ${escapeHTML(anime.format || "Anime")}
                        ·
                        ${totalEpisodes ?? "?"} episodes
                    </p>

                    <div class="anime-meta">
                        <span>★ AniList: ${formatScore(anime.score)}</span>
                    </div>


                    <!-- WATCH STATUS -->

                    <label class="control-label">
                        WATCH STATUS
                    </label>

                    <select
                        class="anime-status"
                        data-action="status"
                        data-id="${id}"
                    >
                        ${Object.entries(STATUSES).map(([key, label]) => `
                            <option
                                value="${key}"
                                ${anime.status === key ? "selected" : ""}
                            >
                                ${label}
                            </option>
                        `).join("")}
                    </select>


                    <!-- EPISODE PROGRESS -->

                    <div class="progress-section">

                        <label class="control-label">
                            EPISODE PROGRESS
                        </label>

                        <div class="progress-controls">

                            <input
                                type="number"
                                min="0"
                                ${totalEpisodes ? `max="${totalEpisodes}"` : ""}
                                value="${progress}"
                                data-action="progress"
                                data-id="${id}"
                                aria-label="Episodes watched"
                            >

                            <span class="progress-total">
                                / ${totalEpisodes ?? "?"}
                            </span>

                        </div>

                        ${totalEpisodes ? `
                            <div class="progress-bar">
                                <div
                                    class="progress-fill"
                                    style="width:${progressPercent}%"
                                ></div>
                            </div>
                        ` : ""}

                    </div>


                    <!-- PERSONAL RATING -->

                    <div class="personal-rating-section">

                        <label class="control-label">
                            YOUR PERSONAL RATING
                        </label>

                        <select
                            class="personal-rating-select"
                            data-action="rating"
                            data-id="${id}"
                        >
                            <option value="">Not rated</option>
                            ${ratingOptions}
                        </select>

                    </div>


                    <!-- PERSONAL COMMENT -->

                    <div class="anime-comment">

                        ${anime.comment ? `
                            <div class="saved-comment">
                                ${escapeHTML(anime.comment)}
                            </div>

                            <div class="comment-actions">
                                <button
                                    type="button"
                                    data-action="edit-comment"
                                    data-id="${id}"
                                    title="Edit comment"
                                    aria-label="Edit comment"
                                >
                                    ✎
                                </button>
                            </div>

                        ` : `
                            <button
                                type="button"
                                class="save-comment-btn"
                                data-action="add-comment"
                                data-id="${id}"
                            >
                                + Add Comment
                            </button>
                        `}

                    </div>


                    <!-- REMOVE -->

                    <div class="anime-actions">
                        <button
                            type="button"
                            class="remove-btn"
                            data-action="remove"
                            data-id="${id}"
                        >
                            Remove Anime
                        </button>
                    </div>

                </div>

            </article>
        `;

    }).join("");
}


// =========================================
// UPDATE WATCH STATUS
// =========================================

function updateStatus(id, status) {

    const anime = findAnime(id);

    if (!anime || !STATUSES[status]) return;

    anime.status = status;

    // When completed, fill progress only if episode count is known.
    if (status === "completed" && anime.episodes !== null) {
        anime.progress = anime.episodes;
    }

    saveCollection();

    renderCollection();
    updateStatistics();
}


// =========================================
// UPDATE EPISODE PROGRESS
// =========================================

function updateProgress(id, value) {

    const anime = findAnime(id);

    if (!anime) return;

    let progress = Number(value);

    if (!Number.isFinite(progress) || progress < 0) {
        progress = 0;
    }

    progress = Math.floor(progress);

    if (anime.episodes !== null) {
        progress = Math.min(progress, anime.episodes);
    }

    anime.progress = progress;

    if (
        anime.episodes !== null &&
        progress >= anime.episodes &&
        anime.episodes > 0
    ) {
        anime.status = "completed";

    } else if (
        progress > 0 &&
        anime.status !== "onhold" &&
        anime.status !== "dropped"
    ) {
        anime.status = "watching";
    }

    saveCollection();
    updateStatistics();

    // Update the card without rebuilding the input currently being edited.
    const card = animeList.querySelector(
        `[data-id="${CSS.escape(String(id))}"]`
    );

    if (card) {
        const total = anime.episodes;

        const progressTotal = card.querySelector(".progress-total");

        if (progressTotal) {
            progressTotal.textContent = `/ ${total ?? "?"}`;
        }

        const fill = card.querySelector(".progress-fill");

        if (fill && total) {
            fill.style.width =
                `${Math.min(100, (progress / total) * 100)}%`;
        }

        const statusSelect = card.querySelector(
            '[data-action="status"]'
        );

        if (statusSelect) {
            statusSelect.value = anime.status;
        }
    }
}


// =========================================
// UPDATE PERSONAL RATING
// =========================================

function updateRating(id, value) {

    const anime = findAnime(id);

    if (!anime) return;

    anime.personalRating = value === ""
        ? null
        : normalizeRating(value);

    saveCollection();

    showMessage(
        `Personal rating updated for ${anime.title}.`,
        "success-message"
    );
}


// =========================================
// COMMENTS
// =========================================

function openCommentEditor(id, existingComment = "") {

    const card = animeList.querySelector(
        `[data-id="${CSS.escape(String(id))}"]`
    );

    if (!card) return;

    const commentSection = card.querySelector(".anime-comment");

    commentSection.innerHTML = `
        <textarea
            class="comment-input"
            data-comment-input="${escapeHTML(id)}"
            placeholder="Write your thoughts about this anime..."
            maxlength="1000"
        >${escapeHTML(existingComment)}</textarea>

        <button
            type="button"
            class="save-comment-btn"
            data-action="save-comment"
            data-id="${escapeHTML(id)}"
        >
            Save Comment
        </button>
    `;
}


function saveComment(id) {

    const anime = findAnime(id);

    if (!anime) return;

    const card = animeList.querySelector(
        `[data-id="${CSS.escape(String(id))}"]`
    );

    if (!card) return;

    const textarea = card.querySelector(".comment-input");

    if (!textarea) return;

    anime.comment = textarea.value.trim();

    saveCollection();

    renderCollection();

    showMessage(
        "Your comment has been saved.",
        "success-message"
    );
}


// =========================================
// COLLECTION EVENT DELEGATION
// =========================================

animeList.addEventListener("change", event => {

    const target = event.target;

    const action = target.dataset.action;
    const id = target.dataset.id;

    if (!action || !id) return;

    if (action === "status") {
        updateStatus(id, target.value);
    }

    if (action === "progress") {
        updateProgress(id, target.value);
    }

    if (action === "rating") {
        updateRating(id, target.value);
    }
});


animeList.addEventListener("click", event => {

    const button = event.target.closest("[data-action]");

    if (!button) return;

    const action = button.dataset.action;
    const id = button.dataset.id;

    if (!id) return;

    if (action === "remove") {
        removeAnime(id);
    }

    if (action === "add-comment") {
        openCommentEditor(id);
    }

    if (action === "edit-comment") {

        const anime = findAnime(id);

        if (anime) {
            openCommentEditor(id, anime.comment);
        }
    }

    if (action === "save-comment") {
        saveComment(id);
    }
});


// =========================================
// DASHBOARD STATISTICS
// =========================================

function updateStatistics() {

    const counts = {
        all: animeCollection.length,
        watching: 0,
        completed: 0,
        plan: 0,
        onhold: 0,
        dropped: 0
    };

    animeCollection.forEach(anime => {
        if (counts[anime.status] !== undefined) {
            counts[anime.status]++;
        }
    });

    totalCount.textContent = counts.all;
    trackingCount.textContent = counts.all;

    completedCount.textContent = counts.completed;
    watchingCount.textContent = counts.watching;
    planCount.textContent = counts.plan;

    allFilterCount.textContent = counts.all;
    watchingFilterCount.textContent = counts.watching;
    completedFilterCount.textContent = counts.completed;
    planFilterCount.textContent = counts.plan;
    onHoldFilterCount.textContent = counts.onhold;
    droppedFilterCount.textContent = counts.dropped;
}


// =========================================
// INITIALIZE APPLICATION
// =========================================

function initializeAnimeLog() {

    // Save migrated data in the current format.
    saveCollection();

    renderCollection();

    updateStatistics();

    console.log("AnimeLog initialized successfully.");
}

initializeAnimeLog();
