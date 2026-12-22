const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];

const demoTracks = [
  { id:"d1", title:"Golden Hour", artist:"MonoLife", duration:"3:42", cover:"assets/muzenergy-cover.png" },
  { id:"d2", title:"Київські ночі", artist:"Velvet Sun", duration:"4:11", cover:"assets/muzenergy-cover.png" },
  { id:"d3", title:"Stay With Me", artist:"The Wild", duration:"3:26", cover:"assets/muzenergy-cover.png" },
  { id:"d4", title:"Де ти тепер", artist:"Sonder", duration:"3:58", cover:"assets/muzenergy-cover.png" },
  { id:"d5", title:"Midnight Drive", artist:"Nova", duration:"4:04", cover:"assets/muzenergy-cover.png" }
];

let tracks = [...demoTracks];
let publicTracks = [];
let currentIndex = 0;
let favorites = new Set(JSON.parse(localStorage.getItem("me-favorites") || "[]"));
let uploadedFiles = new Map();
let db;
let audioCtx, sourceNode, filters = [], analyserNode, spectrumFrame = 0;
let folders = JSON.parse(localStorage.getItem("me-folders") || "[]");

const audio = $("#audio");
const fileInput = $("#fileInput");

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("MusicEnergyUA", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("tracks", { keyPath:"id" });
    req.onsuccess = () => { db = req.result; resolve(db); };
    req.onerror = () => reject(req.error);
  });
}

async function saveTrack(track) {
  await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("tracks","readwrite");
    tx.objectStore("tracks").put(track);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

loadTracks();

async function loadTracks() {
  await openDB();
  try {
    const response = await fetch("songs/catalog.json", { cache:"no-store" });
    if (response.ok) publicTracks = await response.json();
  } catch (_) {
    publicTracks = [];
  }
  const tx = db.transaction("tracks","readonly");
  const req = tx.objectStore("tracks").getAll();
  req.onsuccess = () => {
    const uploaded = (req.result || []).map(track => {
      if (track.coverBlob) {
        track.cover = URL.createObjectURL(track.coverBlob);
      } else if (!track.cover) {
        track.cover = "assets/muzenergy-cover.png";
      }
      return track;
    });
    tracks = [...uploaded.reverse(), ...publicTracks, ...demoTracks];
    syncFolderSelect();
    if (window.matchMedia("(max-width: 900px)").matches) renderMobileView();
    else renderGrid(tracks.slice(0, 10));
  };
}

let mobileTrackList = null;

function renderMobileView(list = null) {
  const content = $("#content");
  mobileTrackList = list || tracks;
  content.innerHTML = `
    <div class="mobile-player">
      <div class="mobile-disc" id="mobileDisc"></div>
      <div class="mobile-spectrum" id="mobileSpectrum" aria-label="Еквалайзер">
        ${'<i></i>'.repeat(24)}
      </div>
      <div class="mobile-track">
        <strong id="mobileTitle">${escapeHTML(tracks[currentIndex]?.title || "Музика")}</strong>
        <span id="mobileArtist">${escapeHTML(tracks[currentIndex]?.artist || "MusicEnergy.UA")}</span>
      </div>
      <div class="mobile-progress">
        <span id="mobileCurrent">02:14</span>
        <input id="mobileProgress" type="range" min="0" max="100" value="25" />
        <span id="mobileDuration">03:45</span>
      </div>
      <div class="mobile-controls">
        <button id="mobileShuffle" title="Випадковий порядок">⇄</button>
        <button id="mobilePrev" title="Попередня">‹</button>
        <button class="mobile-play" id="mobilePlay" title="Відтворити">▶</button>
        <button id="mobileNext" title="Наступна">›</button>
        <button id="mobileRepeat" title="Повтор">↻</button>
      </div>
      <div class="mobile-tools">
        <button id="mobileFavorite" title="Обране">♡</button>
        <button id="mobileDownload" title="Скачати">⇩</button>
        <button id="mobileShare" title="Поділитися">↗</button>
      </div>
      <div class="mobile-list">
        ${mobileTrackList.map((track, i) => `
          <div class="mobile-row ${tracks.indexOf(track) === currentIndex ? "active" : ""}" data-index="${tracks.indexOf(track)}">
            <button class="row-play" data-index="${tracks.indexOf(track)}" title="Слухати"><span class="number">${i + 1}.</span></button>
            <button class="row-play" data-index="${tracks.indexOf(track)}" title="Слухати"><strong>${escapeHTML(track.title)}</strong></button>
            <button class="row-play" data-index="${tracks.indexOf(track)}" title="Слухати"><span>${track.duration || "0:00"} <em>MP3</em></span></button>
            ${track.uploaded ? `<button class="row-folder" data-index="${tracks.indexOf(track)}" title="Додати в папку">＋</button>` : '<span></span>'}
            ${track.uploaded ? `<button class="row-delete" data-index="${tracks.indexOf(track)}" title="Видалити трек">×</button>` : '<span></span>'}
          </div>
        `).join("")}
      </div>
    </div>`;

  $("#mobilePlay").onclick = () => $("#playBtn").click();
  $("#mobilePrev").onclick = () => $("#prevBtn").click();
  $("#mobileNext").onclick = () => $("#nextBtn").click();
  $("#mobileShuffle").onclick = () => $("#shuffleBtn").click();
  $("#mobileRepeat").onclick = () => $("#repeatBtn").click();
  $("#mobileFavorite").onclick = () => $("#favoriteBtn").click();
  $("#mobileDownload").onclick = () => downloadTrack(tracks[currentIndex]);
  $("#mobileShare").onclick = shareTrack;
  $("#mobileProgress").oninput = e => {
    if (audio.duration) audio.currentTime = audio.duration * (Number(e.target.value) / 100);
  };
  $$(".mobile-row .row-play", content).forEach(btn => {
    btn.onclick = () => playIndex(Number(btn.dataset.index));
  });
  $$(".mobile-row .row-delete", content).forEach(btn => {
    btn.onclick = () => deleteTrack(tracks[Number(btn.dataset.index)]);
  });
  $$(".mobile-row .row-folder", content).forEach(btn => {
    btn.onclick = () => moveTrackToFolder(tracks[Number(btn.dataset.index)]);
  });
  syncMobilePlayer();
}

function syncFolderSelect() {
  const select = $("#uploadFolder");
  const drawerSelect = $("#drawerUploadFolder");
  const options = '<option value="">Без папки</option>' + folders.map(folder =>
    `<option value="${escapeHTML(folder.id)}">${escapeHTML(folder.name)}</option>`
  ).join("");
  [select, drawerSelect].forEach(element => {
    if (!element) return;
    const current = element.value;
    element.innerHTML = options;
    if (folders.some(folder => folder.id === current)) element.value = current;
  });
}

function syncMobilePlayer() {
  const track = tracks[currentIndex];
  if (!track) return;
  if ($("#mobileTitle")) $("#mobileTitle").textContent = track.title;
  if ($("#mobileArtist")) $("#mobileArtist").textContent = track.artist;
  if ($("#mobileFavorite")) $("#mobileFavorite").textContent = favorites.has(track.id) ? "♥" : "♡";
  $$(".mobile-row").forEach(row => row.classList.toggle("active", Number(row.dataset.index) === currentIndex));
}

function formatName(fileName) {
  let name = fileName.replace(/\.[^/.]+$/, "").replace(/[_]+/g," ").trim();
  const parts = name.split(/\s+-\s+|\s*—\s*/);
  if (parts.length >= 2) return { title: parts.slice(1).join(" - ").trim() || parts[0], artist: parts[0].trim() };
  name = name.replace(/^(\d+[\s._-]+)/, "");
  return { title: name || "Без назви", artist: "Невідомий виконавець" };
}

fileInput.addEventListener("change", async () => {
  const selected = [...fileInput.files];
  const files = selected.filter(f => f.type.startsWith("audio"));
  const covers = selected.filter(f => f.type.startsWith("image"));
  const sharedCover = covers[0] || null;
  if (!files.length) return;
  if (tracks.filter(t => t.uploaded).length + files.length > 300) {
    toast("Ліміт: можна завантажити до 300 пісень");
    return;
  }
  for (const file of files) {
    const meta = formatName(file.name);
    const id = "u-" + crypto.randomUUID();
    const folderId = $("#drawerUploadFolder")?.value || $("#uploadFolder")?.value || "";
    const folder = folders.find(item => item.id === folderId);
    const track = {
      id,
      title: meta.title,
      artist: meta.artist,
      duration:"",
      uploaded:true,
      file,
      cover: folder?.cover || (sharedCover ? URL.createObjectURL(sharedCover) : "assets/muzenergy-cover.png"),
      coverBlob: sharedCover || null,
      folderId,
      folderName: folder?.name || ""
    };
    await saveTrack(track);
  }
  const folderId = $("#drawerUploadFolder")?.value || $("#uploadFolder")?.value || "";
  if (folderId) {
    const folder = folders.find(item => item.id === folderId);
    if (folder) {
      folder.count = (folder.count || 0) + files.length;
      localStorage.setItem("me-folders", JSON.stringify(folders));
    }
  }
  await loadTracks();
  toast(`Завантажено на пристрій: ${files.length}. Для інших користувачів потрібна публікація файлів.`);
  fileInput.value = "";
});

$("#uploadButton").addEventListener("click", () => fileInput.click());

function coverStyle(track) {
  return track.cover ? `background-image:url('${track.cover}')` : "";
}

function renderGrid(list) {
  const grid = $("#trackGrid");
  grid.innerHTML = list.map((track, i) => `
    <article class="track-card" data-index="${tracks.indexOf(track)}">
      <div class="card-cover" style="${coverStyle(track)}">
        ${track.uploaded ? "" : `<div style="position:absolute;inset:0;background:linear-gradient(135deg,rgba(212,175,55,.12),transparent),radial-gradient(circle at 30% 30%,rgba(255,255,255,.12),transparent 20%)"></div>`}
        <div class="card-actions">
          <button class="card-fav" title="Обране">${favorites.has(track.id) ? "♥" : "♡"}</button>
          ${track.uploaded || track.public ? '<button class="card-download" title="Скачати">⇩</button>' : ""}
          ${track.uploaded ? '<button class="card-folder" title="Додати в папку">＋</button>' : ""}
          ${track.uploaded ? '<button class="card-delete" title="Видалити трек">×</button>' : ""}
        </div>
        <button class="card-play" title="Слухати">▶</button>
      </div>
      <h3>${escapeHTML(track.title)}</h3>
      <p>${escapeHTML(track.artist)}</p>
    </article>
  `).join("");

  $$(".card-play", grid).forEach(btn => btn.onclick = e => {
    const card = e.target.closest(".track-card");
    playIndex(Number(card.dataset.index));
  });
  $$(".card-fav", grid).forEach(btn => btn.onclick = e => {
    const card = e.target.closest(".track-card");
    toggleFavorite(tracks[Number(card.dataset.index)]);
  });
  $$(".card-download", grid).forEach(btn => btn.onclick = e => {
    const card = e.target.closest(".track-card");
    downloadTrack(tracks[Number(card.dataset.index)]);
  });
  $$(".card-delete", grid).forEach(btn => btn.onclick = e => {
    const card = e.target.closest(".track-card");
    deleteTrack(tracks[Number(card.dataset.index)]);
  });
  $$(".card-folder", grid).forEach(btn => btn.onclick = e => {
    const card = e.target.closest(".track-card");
    moveTrackToFolder(tracks[Number(card.dataset.index)]);
  });
}

function renderLibrary(view = "library") {
  const content = $("#content");
  let list = tracks;
  let title = "Моя музика";
  if (view === "favorites") { list = tracks.filter(t => favorites.has(t.id)); title = "Обране"; }
  if (view === "folders") { renderFoldersView(); return; }
  content.innerHTML = `
    <section class="library-view">
      <div class="library-toolbar"><h1>${title}</h1><button class="upload-button" id="libraryUpload" style="position:static;margin:0;width:190px">＋ Завантажити</button></div>
      <div class="library-list">
        ${list.map(track => `
          <div class="library-row" data-index="${tracks.indexOf(track)}">
            <div class="row-cover" style="${coverStyle(track)}"></div>
            <div class="row-title"><strong>${escapeHTML(track.title)}</strong><span>${escapeHTML(track.artist)}</span></div>
            <div class="row-duration">${track.duration || "—"}</div>
            <div class="row-artist">${escapeHTML(track.artist)}</div>
            <div class="row-actions">
              <button class="row-play" title="Слухати">▶</button>
              <button class="row-fav" title="Обране">${favorites.has(track.id) ? "♥" : "♡"}</button>
              ${track.uploaded ? '<button class="row-folder" title="Додати в папку">＋</button>' : ""}
              ${track.uploaded ? '<button class="row-delete" title="Видалити трек">×</button>' : ""}
            </div>
          </div>
        `).join("") || '<p style="color:#777">Тут ще немає треків</p>'}
      </div>
    </section>`;
  $("#libraryUpload")?.addEventListener("click", () => fileInput.click());
  $$(".row-play", content).forEach(btn => btn.onclick = e => playIndex(Number(e.target.closest(".library-row").dataset.index)));
  $$(".row-fav", content).forEach(btn => btn.onclick = e => {
    const row = e.target.closest(".library-row");
    toggleFavorite(tracks[Number(row.dataset.index)]);
  });
  $$(".row-delete", content).forEach(btn => btn.onclick = e => {
    const row = e.target.closest(".library-row");
    deleteTrack(tracks[Number(row.dataset.index)]);
  });
  $$(".row-folder", content).forEach(btn => btn.onclick = e => {
    const row = e.target.closest(".library-row");
    moveTrackToFolder(tracks[Number(row.dataset.index)]);
  });
}

function renderFoldersView() {
  const content = $("#content");
  content.innerHTML = `
    <section class="library-view">
      <div class="library-toolbar">
        <h1>Мої папки</h1>
        <button class="folder-create" id="folderCreateBtn" style="width:190px">＋ Нова папка</button>
      </div>
      <div class="folder-grid">
        ${folders.map(folder => `
          <article class="folder-card" data-folder="${escapeHTML(folder.id)}">
            <button class="folder-open" data-folder="${escapeHTML(folder.id)}">
              <div class="folder-cover" style="background-image:url('${folder.cover || "assets/logo-mobile.png"}')"></div>
              <strong>${escapeHTML(folder.name)}</strong>
              <span>${folder.count || 0} пісень</span>
            </button>
            <button class="folder-delete" data-folder="${escapeHTML(folder.id)}" title="Видалити папку">×</button>
          </article>
        `).join("") || '<p style="color:#777">Поки немає папок</p>'}
      </div>
    </section>`;
  $("#folderCreateBtn").onclick = openFolderDialog;
  $$(".folder-open", content).forEach(card => card.onclick = () => {
    const folderId = card.dataset.folder;
    const list = tracks.filter(track => track.folderId === folderId);
    renderFolderTracks(folderId, list);
  });
  $$(".folder-delete", content).forEach(btn => btn.onclick = () => deleteFolder(btn.dataset.folder));
}

async function deleteFolder(folderId) {
  const folder = folders.find(item => item.id === folderId);
  if (!folder) return;
  if (!confirm(`Видалити папку «${folder.name}»?\nПісні залишаться в бібліотеці.`)) return;

  const linkedTracks = tracks.filter(track => track.folderId === folderId);
  for (const track of linkedTracks) {
    track.folderId = "";
    track.folderName = "";
    await saveTrack(track);
  }
  folders = folders.filter(item => item.id !== folderId);
  localStorage.setItem("me-folders", JSON.stringify(folders));
  syncFolderSelect();
  await loadTracks();

  if (window.matchMedia("(max-width: 900px)").matches) renderMobileFolders();
  else if ($(".library-view")) renderFoldersView();
  toast("Папку видалено");
}

function renderFolderTracks(folderId, list) {
  const folder = folders.find(item => item.id === folderId);
  const content = $("#content");
  content.innerHTML = `
    <section class="library-view">
      <div class="library-toolbar">
        <h1>${escapeHTML(folder?.name || "Папка")}</h1>
        <button class="text-button" id="folderBackBtn">← Усі папки</button>
      </div>
      <div class="library-list">
        ${list.map(track => `
          <div class="library-row" data-index="${tracks.indexOf(track)}">
            <div class="row-cover" style="${coverStyle(track)}"></div>
            <div class="row-title"><strong>${escapeHTML(track.title)}</strong><span>${escapeHTML(track.artist)}</span></div>
            <div class="row-duration">${track.duration || "—"}</div>
            <div class="row-artist">${escapeHTML(track.artist)}</div>
            <div class="row-actions">
              <button class="row-play" title="Слухати">▶</button>
              <button class="row-fav" title="Обране">${favorites.has(track.id) ? "♥" : "♡"}</button>
              <button class="row-delete" title="Видалити трек">×</button>
            </div>
          </div>
        `).join("") || '<p style="color:#777">У папці немає пісень</p>'}
      </div>
    </section>`;
  $("#folderBackBtn").onclick = renderFoldersView;
  $$(".row-play", content).forEach(btn => btn.onclick = e => playIndex(Number(e.target.closest(".library-row").dataset.index)));
  $$(".row-fav", content).forEach(btn => btn.onclick = e => toggleFavorite(tracks[Number(e.target.closest(".library-row").dataset.index)]));
  $$(".row-delete", content).forEach(btn => btn.onclick = e => deleteTrack(tracks[Number(e.target.closest(".library-row").dataset.index)]));
}

function toggleFavorite(track) {
  if (!track) return;
  favorites.has(track.id) ? favorites.delete(track.id) : favorites.add(track.id);
  localStorage.setItem("me-favorites", JSON.stringify([...favorites]));
  $("#favoriteBtn").textContent = favorites.has(track.id) ? "♥" : "♡";
  if ($("#mobileFavorite")) $("#mobileFavorite").textContent = favorites.has(track.id) ? "♥" : "♡";
  toast(favorites.has(track.id) ? "Додано в обране" : "Видалено з обраного");
  renderGrid(tracks.slice(0,10));
  if ($(".library-view")) renderLibrary($(".nav-item.active")?.dataset.view || "library");
}

async function playIndex(index) {
  if (index < 0 || index >= tracks.length) return;
  currentIndex = index;
  const track = tracks[index];
  $("#nowTitle").textContent = track.title;
  $("#nowArtist").textContent = track.artist;
  $("#favoriteBtn").textContent = favorites.has(track.id) ? "♥" : "♡";
  if (track.cover) {
    $("#miniCover").style.backgroundImage = `url('${track.cover}')`;
  } else {
    $("#miniCover").style.backgroundImage = "url('assets/logo.png')";
  }
  if (track.uploaded) {
    let file = track.file;
    if (!file) {
      const tx = db.transaction("tracks","readonly");
      const req = tx.objectStore("tracks").get(track.id);
      req.onsuccess = () => {
        if (req.result?.file) playBlob(req.result.file);
      };
    } else playBlob(file);
  } else if (track.public && track.audio) {
    audio.src = track.audio;
    audio.play().then(() => setPlaying(true)).catch(() => toast("Не вдалося відтворити пісню"));
  } else {
    // Demo tracks use a silent visual preview when no audio source is available.
    toast("Демо-трек обрано — завантажте власну пісню");
  }
  syncMobilePlayer();
}

function playBlob(file) {
  if (uploadedFiles.has(file.name)) URL.revokeObjectURL(uploadedFiles.get(file.name));
  const url = URL.createObjectURL(file);
  uploadedFiles.set(file.name, url);
  audio.src = url;
  audio.play().then(() => setPlaying(true)).catch(() => toast("Не вдалося відтворити файл"));
}

function setPlaying(playing) {
  $("#playBtn").textContent = playing ? "Ⅱ" : "▶";
  $("#miniCover").classList.toggle("playing", playing);
  if ($("#mobilePlay")) $("#mobilePlay").textContent = playing ? "Ⅱ" : "▶";
  if ($("#mobileDisc")) $("#mobileDisc").classList.toggle("playing", playing);
  if ($("#mobileSpectrum")) $("#mobileSpectrum").classList.toggle("playing", playing);
  if (playing) initEqualizer();
}

$("#playBtn").addEventListener("click", () => {
  if (!audio.src) { playIndex(currentIndex); return; }
  audio.paused ? audio.play().then(() => setPlaying(true)) : (audio.pause(), setPlaying(false));
});
$("#heroPlay").addEventListener("click", () => playIndex(0));
audio.addEventListener("play", () => setPlaying(true));
audio.addEventListener("pause", () => setPlaying(false));
audio.addEventListener("ended", () => playIndex((currentIndex + 1) % tracks.length));
audio.addEventListener("loadedmetadata", () => {
  $("#duration").textContent = formatTime(audio.duration);
  if ($("#mobileDuration")) $("#mobileDuration").textContent = formatTime(audio.duration);
  const track = tracks[currentIndex];
  if (track && !track.duration) track.duration = formatTime(audio.duration);
});
audio.addEventListener("timeupdate", () => {
  $("#currentTime").textContent = formatTime(audio.currentTime);
  $("#progress").value = audio.duration ? (audio.currentTime / audio.duration) * 100 : 0;
  if ($("#mobileCurrent")) $("#mobileCurrent").textContent = formatTime(audio.currentTime);
  if ($("#mobileProgress")) $("#mobileProgress").value = audio.duration ? (audio.currentTime / audio.duration) * 100 : 0;
});
$("#progress").addEventListener("input", e => {
  if (audio.duration) audio.currentTime = audio.duration * (Number(e.target.value) / 100);
});
$("#volume").addEventListener("input", e => audio.volume = Number(e.target.value));
$("#favoriteBtn").addEventListener("click", () => toggleFavorite(tracks[currentIndex]));
$("#prevBtn").addEventListener("click", () => playIndex((currentIndex - 1 + tracks.length) % tracks.length));
$("#nextBtn").addEventListener("click", () => playIndex((currentIndex + 1) % tracks.length));
$("#repeatBtn").addEventListener("click", () => { audio.loop = !audio.loop; $("#repeatBtn").style.color = audio.loop ? "var(--gold)" : "#aaa"; });
$("#shuffleBtn").addEventListener("click", () => playIndex(Math.floor(Math.random() * tracks.length)));

function downloadTrack(track) {
  if (track?.public && track.audio) {
    const a = document.createElement("a");
    a.href = track.audio;
    a.download = track.fileName || `${track.title}.mp3`;
    a.click();
    return;
  }
  if (!track?.uploaded) { toast("Для завантаження оберіть завантажену пісню"); return; }
  const tx = db.transaction("tracks","readonly");
  const req = tx.objectStore("tracks").get(track.id);
  req.onsuccess = () => {
    if (!req.result?.file) return toast("Файл недоступний");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(req.result.file);
    a.download = req.result.file.name;
    a.click();
  };
}
let pendingMoveTrack = null;

async function moveTrackToFolder(track) {
  if (!track?.uploaded) return;
  if (!folders.length) {
    openFolderDialog();
    return;
  }
  pendingMoveTrack = track;
  $("#moveTrackName").textContent = track.title;
  $("#moveTrackFolder").innerHTML = folders.map(folder =>
    `<option value="${escapeHTML(folder.id)}">${escapeHTML(folder.name)}</option>`
  ).join("");
  if (track.folderId) $("#moveTrackFolder").value = track.folderId;
  $("#moveTrackDialog").showModal();
}

$("#moveTrackClose")?.addEventListener("click", () => $("#moveTrackDialog").close());
$("#moveTrackForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  if (!pendingMoveTrack) return;
  const track = pendingMoveTrack;
  const folderId = $("#moveTrackFolder").value;
  const folder = folders.find(item => item.id === folderId);
  if (!folder) return;

  if (track.folderId) {
    const oldFolder = folders.find(item => item.id === track.folderId);
    if (oldFolder) oldFolder.count = Math.max(0, (oldFolder.count || 1) - 1);
  }
  track.folderId = folder.id;
  track.folderName = folder.name;
  track.cover = folder.cover;
  folder.count = (folder.count || 0) + 1;
  localStorage.setItem("me-folders", JSON.stringify(folders));
  await saveTrack(track);
  await loadTracks();
  syncFolderSelect();
  $("#moveTrackDialog").close();
  pendingMoveTrack = null;
  toast(`Пісню додано в «${folder.name}»`);
  if ($(".library-view")) renderLibrary($(".nav-item.active")?.dataset.view || "library");
});

async function deleteTrack(track) {
  if (!track?.uploaded) return;
  if (!confirm(`Видалити «${track.title}»?`)) return;
  await openDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction("tracks","readwrite");
    tx.objectStore("tracks").delete(track.id);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  favorites.delete(track.id);
  localStorage.setItem("me-favorites", JSON.stringify([...favorites]));
  if (track.folderId) {
    const folder = folders.find(item => item.id === track.folderId);
    if (folder) {
      folder.count = Math.max(0, (folder.count || 1) - 1);
      localStorage.setItem("me-folders", JSON.stringify(folders));
    }
  }
  await loadTracks();
  if (window.matchMedia("(max-width: 900px)").matches) renderMobileView();
  else if ($(".library-view")) renderLibrary($(".nav-item.active")?.dataset.view || "library");
  toast("Трек видалено");
}
$("#downloadBtn").addEventListener("click", () => downloadTrack(tracks[currentIndex]));
$("#inlineDownloadBtn").addEventListener("click", () => downloadTrack(tracks[currentIndex]));

async function shareTrack() {
  const track = tracks[currentIndex];
  const data = { title: track.title, text: `${track.title} — ${track.artist} на MusicEnergy.UA`, url: location.href };
  if (navigator.share) await navigator.share(data).catch(() => {});
  else {
    await navigator.clipboard?.writeText(location.href);
    toast("Посилання скопійовано");
  }
}

async function shareSite() {
  const data = {
    title: "MusicEnergy.UA",
    text: "Слухай музику на MusicEnergy.UA",
    url: location.href
  };
  if (navigator.share) await navigator.share(data).catch(() => {});
  else {
    await navigator.clipboard?.writeText(location.href);
    toast("Посилання на сайт скопійовано");
  }
}
$("#shareBtn").addEventListener("click", shareSite);
$("#playerShareBtn").addEventListener("click", shareTrack);
$("#inlineShareBtn").addEventListener("click", shareTrack);
$("#mobileSiteShare")?.addEventListener("click", shareSite);

$$(".nav-item").forEach(btn => btn.addEventListener("click", () => {
  $$(".nav-item").forEach(b => b.classList.remove("active"));
  btn.classList.add("active");
  const view = btn.dataset.view;
  if (view === "discover") location.reload();
  else renderLibrary(view);
}));
$("#brandBtn").addEventListener("click", () => location.reload());
$("#newPlaylistBtn").addEventListener("click", openFolderDialog);

function openFolderDialog() {
  $("#folderForm").reset();
  $("#folderDialog").showModal();
}
$("#folderClose").addEventListener("click", () => $("#folderDialog").close());

function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

$("#folderForm").addEventListener("submit", async e => {
  e.preventDefault();
  const name = $("#folderName").value.trim();
  const coverFile = $("#folderCover").files[0];
  const files = [...$("#folderFiles").files].filter(file => file.type.startsWith("audio"));
  if (!name) return;
  const id = "folder-" + crypto.randomUUID();
  const cover = coverFile ? await readFileAsDataURL(coverFile) : "assets/logo-mobile.png";
  folders.push({ id, name, cover, count: files.length });
  localStorage.setItem("me-folders", JSON.stringify(folders));
  syncFolderSelect();

  for (const file of files) {
    const meta = formatName(file.name);
    const trackId = "u-" + crypto.randomUUID();
    await saveTrack({
      id: trackId,
      title: meta.title,
      artist: meta.artist,
      duration: "",
      uploaded: true,
      file,
      cover,
      folderId: id,
      folderName: name
    });
  }
  await loadTracks();
  $("#folderDialog").close();
  toast(`Папку «${name}» створено`);
  if (window.matchMedia("(max-width: 900px)").matches) renderMobileFolders();
  else if ($(".nav-item.active")?.dataset.view === "folders") renderFoldersView();
});

$("#searchInput").addEventListener("input", e => {
  const q = e.target.value.trim().toLowerCase();
  if (!q) { renderGrid(tracks.slice(0,10)); return; }
  renderGrid(tracks.filter(t => `${t.title} ${t.artist}`.toLowerCase().includes(q)).slice(0,30));
});

function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2,"0")}`;
}
function escapeHTML(text) {
  const div = document.createElement("div");
  div.textContent = text || "";
  return div.innerHTML;
}
function toast(text) {
  const el = $("#toast");
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("show"), 2200);
}

const eqFrequencies = [60,170,310,600,1000,3000,6000,12000,16000];
function initEqualizer() {
  if (audioCtx) return;
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  sourceNode = audioCtx.createMediaElementSource(audio);
  analyserNode = audioCtx.createAnalyser();
  analyserNode.fftSize = 64;
  analyserNode.smoothingTimeConstant = 0.82;
  filters = eqFrequencies.map((freq,i) => {
    const filter = audioCtx.createBiquadFilter();
    filter.type = i === 0 ? "lowshelf" : i === eqFrequencies.length - 1 ? "highshelf" : "peaking";
    filter.frequency.value = freq;
    filter.Q.value = 1;
    filter.gain.value = 0;
    return filter;
  });
  sourceNode.connect(filters[0]);
  for (let i=0;i<filters.length-1;i++) filters[i].connect(filters[i+1]);
  filters.at(-1).connect(analyserNode);
  analyserNode.connect(audioCtx.destination);
  animateSpectrum();
}

function animateSpectrum() {
  if (!analyserNode) return;
  const data = new Uint8Array(analyserNode.frequencyBinCount);
  const draw = () => {
    spectrumFrame = requestAnimationFrame(draw);
    if (audio.paused) return;
    analyserNode.getByteFrequencyData(data);
    $$(".mobile-spectrum i").forEach((bar, i) => {
      const index = Math.min(data.length - 1, Math.floor(i * data.length / 24));
      const level = data[index] / 255;
      const height = 5 + level * 32;
      bar.style.height = `${height}px`;
      bar.style.transform = `scaleY(${.55 + level * 1.25})`;
    });
  };
  cancelAnimationFrame(spectrumFrame);
  draw();
}
const eqLabels = ["60","170","310","600","1k","3k","6k","12k","16k"];
$("#eqSliders").innerHTML = eqLabels.map((label,i) => `
  <div class="eq-band"><input type="range" min="-12" max="12" value="0" data-index="${i}" aria-label="${label} Hz"><span>${label}</span></div>
`).join("");
$("#eqBtn").addEventListener("click", () => {
  $("#equalizer").classList.toggle("open");
  $("#equalizer").setAttribute("aria-hidden", String(!$("#equalizer").classList.contains("open")));
});
$("#eqClose").addEventListener("click", () => $("#equalizer").classList.remove("open"));
$$(".eq-band input").forEach(input => input.addEventListener("input", e => {
  initEqualizer();
  filters[Number(e.target.dataset.index)]?.gain.setValueAtTime(Number(e.target.value), audioCtx.currentTime);
}));
$$(".eq-preset").forEach(btn => btn.addEventListener("click", () => {
  $$(".eq-preset").forEach(b => b.classList.remove("active"));
  btn.classList.add("active");
  initEqualizer();
  const presets = {
    flat:[0,0,0,0,0,0,0,0,0],
    bass:[7,6,4,2,0,-1,-2,-2,-3],
    vocal:[-2,-1,1,3,5,4,2,0,-1],
    party:[5,4,2,0,1,3,5,5,4]
  };
  $$(".eq-band input").forEach((input,i) => {
    input.value = presets[btn.dataset.preset][i];
    filters[i]?.gain.setValueAtTime(presets[btn.dataset.preset][i], audioCtx.currentTime);
  });
}));

window.addEventListener("resize", () => {
  if (window.matchMedia("(max-width: 900px)").matches) {
    if (!$(".mobile-player")) renderMobileView();
  } else if ($(".mobile-player")) {
    location.reload();
  }
});

function renderMobileFolders() {
  const content = $("#content");
  content.innerHTML = `
    <section class="mobile-folders">
      <div class="library-toolbar">
        <h1>Мої папки</h1>
        <button class="folder-create" id="mobileCreateFolder" style="width:auto;padding:0 14px">＋ Нова папка</button>
      </div>
      <div class="folder-grid">
        ${folders.map(folder => `
          <article class="folder-card" data-folder="${escapeHTML(folder.id)}">
            <button class="folder-open" data-folder="${escapeHTML(folder.id)}">
              <div class="folder-cover" style="background-image:url('${folder.cover || "assets/muzenergy-disc.png"}')"></div>
              <strong>${escapeHTML(folder.name)}</strong>
              <span>${folder.count || 0} пісень</span>
            </button>
            <button class="folder-delete" data-folder="${escapeHTML(folder.id)}" title="Видалити папку">×</button>
          </article>
        `).join("") || '<p style="color:#777">Поки немає папок</p>'}
      </div>
    </section>`;
  $("#mobileCreateFolder")?.addEventListener("click", openFolderDialog);
  $$(".folder-open", content).forEach(card => card.addEventListener("click", () => {
    const folderId = card.dataset.folder;
    renderMobileView(tracks.filter(track => track.folderId === folderId));
  }));
  $$(".folder-delete", content).forEach(btn => btn.addEventListener("click", () => deleteFolder(btn.dataset.folder)));
}

function openMobileDrawer() {
  syncFolderSelect();
  $("#mobileDrawer")?.classList.add("open");
  $("#drawerBackdrop")?.classList.add("open");
  $("#mobileDrawer")?.setAttribute("aria-hidden", "false");
}
function closeMobileDrawer() {
  $("#mobileDrawer")?.classList.remove("open");
  $("#drawerBackdrop")?.classList.remove("open");
  $("#mobileDrawer")?.setAttribute("aria-hidden", "true");
}

$("#mobileMenuBtn")?.addEventListener("click", openMobileDrawer);
$("#mobileDrawerClose")?.addEventListener("click", closeMobileDrawer);
$("#drawerBackdrop")?.addEventListener("click", closeMobileDrawer);
$("#drawerUpload")?.addEventListener("click", () => {
  closeMobileDrawer();
  fileInput.click();
});
$("#drawerFolder")?.addEventListener("click", () => {
  closeMobileDrawer();
  openFolderDialog();
});
$("#drawerFavorites")?.addEventListener("click", () => {
  closeMobileDrawer();
  renderMobileView(tracks.filter(track => favorites.has(track.id)));
  window.scrollTo?.(0,0);
});
$("#drawerFolders")?.addEventListener("click", () => {
  closeMobileDrawer();
  renderMobileFolders();
});
$("#drawerUploadFolder")?.addEventListener("change", e => {
  if ($("#uploadFolder")) $("#uploadFolder").value = e.target.value;
});

$("#mobileBrandBtn")?.addEventListener("click", () => {
  closeMobileDrawer();
  if (window.matchMedia("(max-width: 900px)").matches) {
    renderMobileView();
  } else {
    location.reload();
  }
  window.scrollTo?.(0, 0);
});
