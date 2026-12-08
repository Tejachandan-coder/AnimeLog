
"use strict";

/* =========================================
   ANIMELOG 3.0
   AniList API + Personal Comments
========================================= */

const API_URL = "https://graphql.anilist.co";
const STORAGE_KEY = "anime-log-list";
const CACHE_DURATION = 5 * 60 * 1000;
const REQUEST_TIMEOUT = 12000;
const MAX_RESULTS = 8;

const animeForm = document.getElementById("animeForm");
const animeInput = document.getElementById("animeInput");
const searchButton = document.getElementById("searchButton");
const searchResults = document.getElementById("searchResults");
const message = document.getElementById("message");

const animeListElement = document.getElementById("animeList");
const totalCount = document.getElementById("totalCount");
const trackingCount = document.getElementById("trackingCount");
const collectionLabel = document.getElementById("collectionLabel");
const emptyState = document.getElementById("emptyState");

let myAnime = loadAnime();
let activeSearchController = null;
let latestSearchId = 0;

const searchCache = new Map();

/* =========================================
   1. LOCAL STORAGE
========================================= */

function loadAnime() {
    try {
        const saved = localStorage.getItem(STORAGE_KEY);

        if (!saved) return [];

        const parsed = JSON.parse(saved);

        if (!Array.isArray(parsed)) return [];

        return parsed
            .filter(item =>
                typeof item === "string" ||
                (item && typeof item === "object")
            )
            .map(item => {
                if (typeof item === "string") {
                    return {
                        mal_id: `legacy-${item.toLowerCase()}`,
                        title: item,
                        image_url: "",
                        score: null,
                        episodes: null,
                        comment: ""
                    };
                }

                return {
                    mal_id: String(item.mal_id ?? item.id ?? ""),
                    title: String(item.title || "Unknown Anime"),
                    image_url: item.image_url || "",
                    score: item.score ?? null,
                    episodes: item.episodes ?? null,
                    comment: String(item.comment || "")
                };
            })
            .filter(item => item.mal_id && item.title);

    } catch (error) {
        console.error("Storage loading error:", error);
        return [];
    }
}

function saveAnime() {
    try {
        localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify(myAnime)
        );

        return true;

    } catch (error) {
        console.error("Storage saving error:", error);
        showMessage("Unable to save changes.");
        return false;
    }
}

/* =========================================
   2. ANILIST API
========================================= */

const ANIME_QUERY = `
    query ($search: String, $perPage: Int) {
        Page(perPage: $perPage) {
            media(
                search: $search,
                type: ANIME,
                sort: SEARCH_MATCH
            ) {
                id
                title {
                    english
                    romaji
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

function normalizeAnime(anime) {
    return {
        mal_id: `anilist-${anime.id}`,
        title: anime.title.english ||
               anime.title.romaji ||
               "Unknown Anime",
        image_url: anime.coverImage.large || "",
        score: anime.averageScore
            ? anime.averageScore / 10
            : null,
        episodes: anime.episodes ?? null,
        format: anime.format || ""
    };
}

async function searchAnime(query) {
    const cleanQuery = query.trim();

    if (cleanQuery.length < 2) {
        showMessage("Enter at least two characters.");
        return;
    }

    const cacheKey = cleanQuery.toLowerCase();

    const cached = searchCache.get(cacheKey);

    if (cached && Date.now() - cached.time < CACHE_DURATION) {
        displaySearchResults(cached.results);
        return;
    }

    if (activeSearchController) {
        activeSearchController.abort();
    }

    const controller = new AbortController();
    activeSearchController = controller;

    const searchId = ++latestSearchId;
    let timedOut = false;

    setSearchLoading(true);
    searchResults.replaceChildren();
    showMessage("Searching AniList...");

    const timeoutId = setTimeout(() => {
        timedOut = true;
        controller.abort();
    }, REQUEST_TIMEOUT);

    try {
        const response = await fetch(API_URL, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Accept": "application/json"
            },
            body: JSON.stringify({
                query: ANIME_QUERY,
                variables: {
                    search: cleanQuery,
                    perPage: MAX_RESULTS
                }
            }),
            signal: controller.signal
        });

        if (!response.ok) {
            throw new Error(`API error: ${response.status}`);
        }

        const result = await response.json();

        if (result.errors?.length) {
            throw new Error(result.errors[0].message);
        }

        const results = (result.data?.Page?.media || [])
            .map(normalizeAnime);

        if (searchId !== latestSearchId) return;

        searchCache.set(cacheKey, {
            results,
            time: Date.now()
        });

        displaySearchResults(results);

    } catch (error) {
        if (searchId !== latestSearchId) return;

        if (error.name === "AbortError" && !timedOut) return;

        console.error("Search error:", error);

        showMessage(
            timedOut
                ? "Search timed out. Try again."
                : "Search failed. Please try again."
        );

    } finally {
        clearTimeout(timeoutId);

        if (searchId === latestSearchId) {
            setSearchLoading(false);
            activeSearchController = null;
        }
    }
}

/* =========================================
   3. SEARCH RESULTS
========================================= */

function createPoster(imageURL, title) {
    const image = document.createElement("img");

    image.className = "anime-poster";
    image.alt = `${title} poster`;
    image.loading = "lazy";
    image.decoding = "async";

    if (imageURL) {
        image.src = imageURL;
    }

    image.addEventListener("error", () => {
        image.style.visibility = "hidden";
    }, { once: true });

    return image;
}

function displaySearchResults(results) {
    searchResults.replaceChildren();

    if (!results.length) {
        showMessage("No anime found.");
        return;
    }

    showMessage(`${results.length} anime found.`);

    const fragment = document.createDocumentFragment();

    results.forEach(anime => {
        fragment.appendChild(createSearchCard(anime));
    });

    searchResults.appendChild(fragment);
}

function createSearchCard(anime) {
    const card = document.createElement("article");
    card.className = "search-card";

    const poster = createPoster(anime.image_url, anime.title);

    const info = document.createElement("div");
    info.className = "search-card-info";

    const title = document.createElement("h3");
    title.textContent = anime.title;

    const details = document.createElement("p");
    details.className = "anime-score";

    details.textContent =
        `⭐ ${anime.score ?? "Not rated"}` +
        (anime.episodes ? ` • ${anime.episodes} episodes` : "");

    const addButton = document.createElement("button");
    addButton.className = "add-anime-btn";

    const exists = myAnime.some(
        item => item.mal_id === anime.mal_id
    );

    addButton.textContent = exists ? "Added ✓" : "+ Add";
    addButton.disabled = exists;

    addButton.addEventListener("click", () => {
        if (addAnime(anime)) {
            addButton.textContent = "Added ✓";
            addButton.disabled = true;
        }
    });

    info.append(title, details, addButton);
    card.append(poster, info);

    return card;
}

/* =========================================
   4. ADD AND REMOVE ANIME
========================================= */

function addAnime(anime) {
    if (myAnime.some(item => item.mal_id === anime.mal_id)) {
        showMessage("Anime already exists.");
        return false;
    }

    myAnime.push({
        mal_id: anime.mal_id,
        title: anime.title,
        image_url: anime.image_url,
        score: anime.score,
        episodes: anime.episodes,
        comment: ""
    });

    if (!saveAnime()) {
        myAnime.pop();
        return false;
    }

    renderCollection();
    showMessage(`${anime.title} added!`);

    return true;
}

function removeAnime(id) {
    const index = myAnime.findIndex(
        anime => anime.mal_id === id
    );

    if (index === -1) return;

    const removed = myAnime.splice(index, 1)[0];

    if (!saveAnime()) {
        myAnime.splice(index, 0, removed);
        return;
    }

    renderCollection();
    showMessage(`${removed.title} removed.`);
}

/* =========================================
   5. COMMENT SYSTEM
========================================= */

function saveComment(id, newComment) {
    const anime = myAnime.find(
        item => item.mal_id === id
    );

    if (!anime) return;

    const oldComment = anime.comment;
    anime.comment = newComment.trim();

    if (!saveAnime()) {
        anime.comment = oldComment;
        return;
    }

    renderCollection();
    showMessage(`Comment saved for ${anime.title}!`);
}


/* =========================================
   6. COLLECTION CARD
========================================= */



function createCollectionCard(anime) {
    const card = document.createElement("article");
    card.className = "anime-card";

    const poster = createPoster(anime.image_url, anime.title);

    const info = document.createElement("div");
    info.className = "anime-info";

    const title = document.createElement("h3");
    title.textContent = anime.title;

    const details = document.createElement("p");
    details.textContent =
        `⭐ ${anime.score ?? "Not rated"}` +
        (anime.episodes ? ` • ${anime.episodes} episodes` : "");

    // Comment section
    const commentSection = document.createElement("div");
    commentSection.className = "anime-comment";

    const commentHeading = document.createElement("h4");
    commentHeading.textContent = "My Comment";

    // Display saved comment
    const savedComment = document.createElement("p");
    savedComment.className = "saved-comment";

    const commentButton = document.createElement("button");

    function showCommentEditor() {
        commentSection.replaceChildren(commentHeading);

        const commentInput = document.createElement("textarea");
        commentInput.className = "comment-input";
        commentInput.placeholder = "Write your thoughts...";
        commentInput.maxLength = 1000;
        commentInput.value = anime.comment || "";

        const saveButton = document.createElement("button");
        saveButton.className = "save-comment-btn";
        saveButton.textContent = "Save Comment";

        saveButton.addEventListener("click", () => {
            if (!commentInput.value.trim()) {
                showMessage("Please write a comment first.");
                commentInput.focus();
                return;
            }

            saveComment(anime.mal_id, commentInput.value);
        });

        const cancelButton = document.createElement("button");
        cancelButton.className = "remove-btn";
        cancelButton.textContent = "Cancel";

        cancelButton.addEventListener("click", () => {
            renderCollection();
        });

        commentSection.append(
            commentInput,
            saveButton,
            cancelButton
        );
    }

    function displaySavedComment() {
        commentSection.replaceChildren(commentHeading);

        if (anime.comment && anime.comment.trim()) {
            savedComment.textContent = anime.comment;
            commentSection.appendChild(savedComment);

            commentButton.textContent = "✎";
            commentButton.title = "Edit comment";
        } else {
            savedComment.textContent = "No comment added yet.";
            commentSection.appendChild(savedComment);

           commentButton.textContent = "＋";
           commentButton.title = "Add comment";
        }

        commentButton.className = "save-comment-btn";

        commentButton.onclick = showCommentEditor;

        commentSection.appendChild(commentButton);
    }

    displaySavedComment();

    // Remove anime
    const removeButton = document.createElement("button");
    removeButton.className = "remove-btn";
    removeButton.textContent = "Remove Anime";

    removeButton.addEventListener("click", () => {
        removeAnime(anime.mal_id);
    });

    info.append(title, details, commentSection, removeButton);
    card.append(poster, info);

    return card;
}

/* =========================================
   7. RENDER COLLECTION
========================================= */

function renderCollection() {
    animeListElement.replaceChildren();

    const count = myAnime.length;

    totalCount.textContent = count;
    trackingCount.textContent = count;

    if (collectionLabel) {
        collectionLabel.textContent = `${count} Anime`;
    }

    emptyState.hidden = count !== 0;

    const fragment = document.createDocumentFragment();

    myAnime.forEach(anime => {
        fragment.appendChild(createCollectionCard(anime));
    });

    animeListElement.appendChild(fragment);
}

/* =========================================
   8. UI HELPERS
========================================= */

function showMessage(text) {
    message.textContent = text;
}

function setSearchLoading(isLoading) {
    searchButton.disabled = isLoading;
    searchButton.textContent = isLoading
        ? "Searching..."
        : "Search Anime";
}

/* =========================================
   9. EVENT LISTENERS
========================================= */

animeForm.addEventListener("submit", event => {
    event.preventDefault();
    searchAnime(animeInput.value);
});

// Start application
renderCollection();
