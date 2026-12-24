const calm = matchMedia("(prefers-reduced-motion: reduce)");

let spreading;
// runs change(), its result spreading out in a circle from the element
function spreadFrom(element, change) {
  if (!document.startViewTransition || calm.matches) return change();
  const box = element.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const reach = Math.hypot(
    Math.max(x, innerWidth - x),
    Math.max(y, innerHeight - y),
  );
  root.style.setProperty("--spread-at", `${x}px ${y}px`);
  root.style.setProperty("--spread-reach", `${reach}px`);
  spreading = document.startViewTransition(change);
}

// theme picker (landing page)
const picker = document.querySelector(".themes");
if (picker) {
  const mark = (name) => {
    for (const button of picker.children)
      button.ariaPressed = String(button.textContent === name);
  };
  for (const name of Object.keys(themes)) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = name;
    button.onclick = () => {
      saveTheme(name);
      spreadFrom(button, () => {
        applyTheme(name);
        mark(name);
      });
    };
    picker.append(button);
  }
  // mid-spread the page gets no clicks, only the root does: end it and pass the click on
  root.addEventListener("click", async (event) => {
    if (event.target !== root || !spreading) return;
    spreading.skipTransition();
    await spreading.finished;
    document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest(".themes button")
      ?.click();
  });
  const saved = savedTheme();
  mark(Object.hasOwn(themes, saved ?? "") ? saved : "Ivory");
  picker.hidden = false;
}

// copy buttons on code blocks
if (navigator.clipboard)
  for (const pre of document.querySelectorAll("pre")) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "copy";
    button.textContent = "Copy";
    button.onclick = async () => {
      try {
        await navigator.clipboard.writeText(pre.textContent);
        button.textContent = "Copied";
      } catch {
        button.textContent = "Copy failed";
      }
      setTimeout(() => (button.textContent = "Copy"), 1500);
    };
    pre.before(button);
  }

// rows of characters to an svg, one block per character
function draw(rows, colors, extra = "") {
  const blocks = rows.flatMap((row, y) =>
    [...row].map((c, x) =>
      colors[c]
        ? `<path fill="var(--${colors[c]})" d="M${x} ${y}h1v1h-1z"/>`
        : "",
    ),
  );
  return `<svg viewBox="0 0 ${rows[0].length} ${rows.length}" shape-rendering="crispEdges" aria-hidden="true">${blocks.join("")}${extra}</svg>`;
}

// Jay, the mascot: same sprites as src/ui/Mascot.tsx
const feathers = { "#": "accent", "+": "shade" };
const idle = [
  "...##.........",
  "....####......",
  ".....######...",
  ".....###.##...",
  ".....######+++",
  "....++++###...",
  "#..########...",
  "###+++++##....",
  ".########.....",
  "....#..#......",
];
const wingUp = [
  "...##.........",
  "....####......",
  ".++..######...",
  ".+++.###.##...",
  "..+++######+++",
  "...+++#####...",
  "#..########...",
  "##########....",
  ".########.....",
  "...#....#.....",
];
const happy = [
  "....##........",
  "....####......",
  ".++..######...",
  ".+++.##.###++.",
  "..+++#.#.##+..",
  "...+++#####++.",
  "#..########...",
  "##########....",
  ".########.....",
  "....#..#......",
];
const oops = [
  "..............",
  "..............",
  "..#########...",
  "....###.#.#...",
  "....####.##+..",
  "....###.#.#+++",
  "....++++###...",
  "...#+++++##...",
  "##########....",
  "##..#..#......",
];
const mirror = (rows) => rows.map((row) => [...row].reverse().join(""));
const eyelid = '<path class="wink" fill="var(--shade)" d="M8 3h1v1h-1z"/>';
const jay = {
  idle: draw(idle, feathers, eyelid),
  wingUp: draw(wingUp, feathers),
  happy: draw(happy, feathers),
  oops: draw(oops, feathers),
};
const dance = [
  jay.wingUp,
  jay.idle,
  draw(mirror(wingUp), feathers),
  draw(mirror(idle), feathers),
];

for (const perch of document.querySelectorAll("[data-jay]")) {
  const rest = perch.dataset.jay === "oops" ? jay.oops : jay.idle;
  perch.innerHTML = rest;
  if (perch.dataset.jay !== "greet") continue;
  // dances for two seconds on arrival, like in the app, and when hovered or tapped
  let timer;
  const greet = () => {
    if (timer || calm.matches) return;
    let beat = 0;
    timer = setInterval(() => {
      const done = beat === 8;
      perch.innerHTML = done ? rest : dance[beat++ % dance.length];
      if (!done) return;
      clearInterval(timer);
      timer = undefined;
    }, 250);
  };
  perch.onpointerenter = greet;
  greet();
}

// Jay flies to the computer as the page scrolls, and dragging Jay scrolls the page
{
  const BLOCK = 3; // screen pixels per art pixel
  const metal = { m: "muted", b: "border", g: "background", a: "accent" };
  const computer = (screen) =>
    draw(
      [
        "mmmmmmmmmmmmmmmm",
        "mggggggggggggggm",
        ...screen.map((row) => `mg${row}gm`),
        "mggggggggggggggm",
        "mmmmmmmmmmmmmmmm",
        "......bbbb......",
        "....mmmmmmmm....",
      ],
      metal,
    );
  const off = computer(Array(6).fill("gggggggggggg"));
  const on = computer([
    "gggagagggggg",
    "gggggggggggg",
    "gggagagaaagg",
    "gggagagagagg",
    "gggagagaaagg",
    "ggaaggggaagg",
  ]);

  const walk = document.createElement("div");
  walk.className = "walk";
  walk.ariaHidden = "true";
  walk.innerHTML = `<div class="track"><div class="flyer"></div><div class="computer"><span>${off}</span><span>${on}</span></div><div class="trail"></div></div>`;
  document.body.append(walk);
  const track = walk.firstChild;
  const flyer = walk.querySelector(".flyer");
  const trail = walk.querySelector(".trail");
  let x = 0;
  let last = 0;
  let frame = 0;
  let pose;
  let grab; // where on Jay the drag started, undefined when not dragging
  let left = false;
  const show = (next) => {
    if (next === pose) return;
    pose = next;
    flyer.innerHTML = jay[pose];
  };

  const reach = () => track.clientWidth - 98; // lands beside the computer

  function step(now) {
    const elapsed = Math.min(50, now - last);
    last = now;
    const length = root.scrollHeight - innerHeight;
    const progress =
      length > 0 ? Math.min(1, Math.max(0, scrollY / length)) : 0;
    const goal = progress * reach();
    const gap = goal - x;
    const move = Math.max(
      Math.abs(gap) * (1 - Math.exp(-elapsed / 160)),
      elapsed * 0.04,
    );
    const dragging = grab !== undefined;
    const there = calm.matches || dragging || Math.abs(gap) <= move;
    const landed = there && (calm.matches || !dragging);
    if (gap) left = gap < 0;
    x = there ? goal : x + Math.sign(gap) * move;
    const home = landed && progress > 0.99;

    const at = Math.round(x / BLOCK) * BLOCK; // moves in whole art pixels
    const flap = !landed && Math.floor(now / 110) % 2 === 1;
    const lift = landed ? 0 : flap ? 4 * BLOCK : 2 * BLOCK;
    show(home ? "happy" : flap ? "wingUp" : "idle");
    flyer.style.transform = `translate(${at}px, ${-lift}px)${!landed && left ? " scaleX(-1)" : ""}`;
    trail.style.width = `${at + 21}px`;
    walk.classList.toggle("shown", dragging || scrollY > 40);
    walk.classList.toggle("home", home);
    frame = landed ? 0 : requestAnimationFrame(step);
  }
  const wake = () => {
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(step);
  };
  addEventListener("scroll", wake, { passive: true });
  addEventListener("resize", wake);
  wake();

  flyer.onpointerdown = (event) => {
    if (event.button !== 0) return;
    event.preventDefault(); // no text selection
    flyer.setPointerCapture(event.pointerId);
    grab = event.clientX - x;
    wake();
  };
  flyer.onpointermove = (event) => {
    if (grab === undefined) return;
    const progress = Math.min(1, Math.max(0, (event.clientX - grab) / reach()));
    const top = progress * (root.scrollHeight - innerHeight);
    scrollTo({ top, behavior: "instant" });
  };
  flyer.onlostpointercapture = () => {
    grab = undefined;
    wake();
  };
}

// docs: mark the section being read in the sidebar
{
  const links = [...document.querySelectorAll(".toc a")];
  const sections = links.map((a) => document.querySelector(a.hash));
  const update = () => {
    const atEnd = scrollY + innerHeight >= root.scrollHeight - 2;
    const current = atEnd
      ? sections.length - 1
      : sections.findLastIndex((s) => s.getBoundingClientRect().top < 140);
    links.forEach((a, i) =>
      i === Math.max(0, current)
        ? a.setAttribute("aria-current", "true")
        : a.removeAttribute("aria-current"),
    );
  };
  if (links.length) {
    addEventListener("scroll", update, { passive: true });
    update();
  }
}
