(() => {
  const root = document.querySelector("[data-practice]");
  if (!root) return;
  const find = selector => root.querySelector(selector);
  const tracks = [...root.querySelectorAll("[data-track]")];
  const entries = [...root.querySelectorAll("[data-entry]")];
  const choices = entries.map(entry => entry.querySelector("[data-choose]"));
  const response = find("[data-response]");
  const prompt = find("[data-prompt]");
  const review = find("[data-review]");
  const flag = find("[data-flag]");
  const done = find("[data-done]");
  const reference = find("[data-reference]");
  const key = "talent.interview.practice.v1";
  let index = 0;
  const drafts = new Map();
  const completed = new Set();
  const marked = new Set();

  const finder = find("[data-finder]");
  const filter = finder.querySelector("input");
  const results = find("[data-results]");
  const titleOf = group => tracks[group].querySelector("[data-track-title]").textContent;
  const clock = find("[data-clock]");
  const timer = find("[data-timer]");
  const spent = new Map();
  let started = null;
  function elapsed() {
    return (spent.get(index) || 0) + (started === null ? 0 : Date.now() - started);
  }
  function drawClock() {
    const seconds = Math.floor(elapsed() / 1000);
    clock.textContent = String(Math.floor(seconds / 60)).padStart(2, "0") + ":" + String(seconds % 60).padStart(2, "0");
  }
  function pause() {
    if (started !== null) spent.set(index, elapsed());
    started = null;
    timer.setAttribute("aria-pressed", "false");
    drawClock();
  }
  timer.addEventListener("click", () => {
    if (started !== null) pause();
    else {
      started = Date.now();
      timer.setAttribute("aria-pressed", "true");
    }
  });
  find("[data-clock-reset]").addEventListener("click", () => {
    pause();
    spent.delete(index);
    drawClock();
  });
  setInterval(() => { if (started !== null) drawClock(); }, 500);
  document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });

  function searchBank() {
    const terms = filter.value.toLowerCase().trim().split(/\s+/);
    results.replaceChildren();
    choices.forEach((choice, i) => {
      const title = titleOf(entries[i].dataset.group);
      const label = title + " · " + choice.querySelector("[data-label]").textContent;
      const text = [label, choice.dataset.title, choice.dataset.contextText].join(" ").toLowerCase();
      if (!terms.every(term => text.includes(term))) return;
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.choose = String(i);
      button.textContent = label;
      results.append(button);
    });
    if (!results.childElementCount) {
      const message = document.createElement("p");
      message.textContent = "没有找到这道题，试试「缓存」或「预算」。";
      results.append(message);
    }
  }
  function openFinder() {
    filter.value = "";
    searchBank();
    finder.showModal();
    filter.focus();
  }
  find("[data-open-search]").addEventListener("click", openFinder);
  find("[data-close-search]").addEventListener("click", () => finder.close());
  filter.addEventListener("input", searchBank);
  filter.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.isComposing) results.querySelector("button")?.click();
  });
  document.addEventListener("keydown", event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && !finder.open) {
      event.preventDefault();
      openFinder();
    }
  });
  function updateLength() {
    find("[data-length]").textContent = response.value.length + " / " + response.maxLength;
  }

  function storageWarning() {
    find("[data-storage]").textContent = "仅本页保留，刷新后清除";
  }

  function save() {
    try {
      sessionStorage.setItem(key, JSON.stringify({
        index, drafts: [...drafts], completed: [...completed], marked: [...marked],
      }));
    } catch { storageWarning(); }
  }

  function restore() {
    const valid = i => Number.isInteger(i) && i >= 0 && i < choices.length;
    try {
      const state = JSON.parse(sessionStorage.getItem(key) || "null");
      if (!state || !valid(state.index)) return;
      for (const [i, text] of state.drafts) {
        if (valid(i) && typeof text === "string") drafts.set(i, text.slice(0, response.maxLength));
      }
      for (const i of state.completed) if (valid(i)) completed.add(i);
      for (const i of state.marked) if (valid(i)) marked.add(i);
      index = state.index;
    } catch { storageWarning(); }
  }

  function updateProgress() {
    find("[data-progress]").value = completed.size;
    find("[data-count]").textContent = completed.size + " / " + entries.length;
    flag.setAttribute("aria-pressed", String(marked.has(index)));
    flag.querySelector("span").textContent = marked.has(index) ? "取消复习" : "标记复习";
    done.setAttribute("aria-pressed", String(completed.has(index)));
    done.querySelector("span").textContent = completed.has(index) ? "已完成" : "标为完成";
    tracks.forEach((track, i) => {
      const group = entries.filter(entry => Number(entry.dataset.group) === i);
      const count = group.filter(entry => completed.has(Number(entry.dataset.entry))).length;
      track.querySelector("[data-track-count]").textContent = count + "/" + group.length;
    });
    choices.forEach((choice, i) => {
      choice.querySelector("[data-badge]").textContent =
        i === index ? "当前" : completed.has(i) ? "已完成" : marked.has(i) ? "待复习" : drafts.has(i) ? "有草稿" : "";
    });
    find("[data-empty]").hidden = marked.size > 0;
    find("[data-flag-count]").textContent = String(marked.size);
    review.replaceChildren();
    for (const i of marked) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.choose = String(i);
      button.textContent = titleOf(entries[i].dataset.group) + " · " + choices[i].dataset.title + " →";
      review.append(button);
    }
  }

  function render() {
    const group = entries[index].dataset.group;
    const track = titleOf(group);
    const size = entries.filter(e => e.dataset.group === group).length;
    const choice = choices[index];
    const row = choice.dataset;
    tracks.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.track === group)));
    entries.forEach((entry, i) => {
      entry.hidden = entry.dataset.group !== group;
      if (i === index) choices[i].setAttribute("aria-current", "true");
      else choices[i].removeAttribute("aria-current");
    });
    find("[data-heading]").textContent = track;
    find("[data-position]").textContent = track + "　" + row.number + " / " + size + "　·　" + row.title;
    prompt.textContent = choice.querySelector("[data-label]").textContent;
    find("[data-context]").textContent = row.contextText;
    find("[data-answer]").textContent = row.answerText;
    find("[data-probe]").textContent = row.probeText;
    response.value = drafts.get(index) || "";
    updateLength();
    drawClock();
    reference.open = false;
    find('[data-step="-1"]').disabled = index === 0;
    find('[data-step="1"] span').textContent = index === entries.length - 1 ? "回到首题" : "下一题";
    updateProgress();
  }

  response.addEventListener("input", () => {
    updateLength();
    if (response.value.trim()) drafts.set(index, response.value);
    else drafts.delete(index);
    save();
  });

  root.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button === flag || button === done) {
      const list = button === flag ? marked : completed;
      if (!list.delete(index)) list.add(index);
      updateProgress();
      save();
      find("[data-message]").textContent = "已完成 " + completed.size + " 题，待复习 " + marked.size + " 题。";
      return;
    }
    if (button.hasAttribute("data-reset")) {
      if (!window.confirm("清空本标签页中的所有回答、练习进度和复习标记？")) return;
      pause();
      spent.clear();
      drafts.clear();
      marked.clear();
      completed.clear();
      index = 0;
      try { sessionStorage.removeItem(key); } catch { storageWarning(); }
    } else if (button.dataset.track !== undefined) {
      if (button.dataset.track === entries[index].dataset.group) return;
      pause();
      index = entries.findIndex(entry => entry.dataset.group === button.dataset.track);
    } else if (button.dataset.choose !== undefined) {
      if (finder.open) finder.close();
      pause();
      index = Number(button.dataset.choose);
    } else if (button.dataset.step !== undefined) {
      pause();
      index = (index + Number(button.dataset.step) + entries.length) % entries.length;
    } else return;
    render();
    if (!button.hasAttribute("data-reset")) save();
    if (button.dataset.track === undefined) {
      prompt.focus({ preventScroll: true });
      find("[data-position]").scrollIntoView({ block: "nearest" });
    } else {
      find("[data-message]").textContent = prompt.textContent;
    }
  });

  restore();
  if (index || drafts.size || completed.size || marked.size) render();
})();
