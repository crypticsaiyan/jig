// loaded in <head>, so a saved theme applies before the page is drawn
// same palettes as src/ui/theme.ts
const roles =
  "background surface selection text muted border accent code success warning failure".split(
    " ",
  );
const themes = {
  Ivory:
    "#171716 #222220 #33322f #d0cdc6 #96938b #3b3a36 #f7f3ea #e0d0b0 #a9c4a4 #dcc08e #dd9a92",
  "Jig Dark":
    "#181825 #162831 #1f3a44 #cdd6f4 #8b8d9f #66687b #94e2d5 #94e2d5 #a6e3a1 #f9e2af #f38ba8",
  "Jig Light":
    "#faf8f4 #f1eee7 #e4dfd5 #33302b #6b675f #d8d3c8 #1f1d1a #7a5a34 #4a6b47 #80602a #a04a42",
  Vesper:
    "#101010 #1b1b1b #2c2c2c #ececec #959595 #343434 #ffc799 #99ffe4 #8fe3c5 #ffd9a8 #ff8080",
  Kanagawa:
    "#1f1f28 #2a2a37 #363649 #dcd7ba #a09d8c #3d3d4f #7fb4ca #d3a0b4 #98bb6c #e6c384 #ff7a7f",
  "Rosé Pine":
    "#191724 #26233a #403d52 #e0def4 #908caa #403d52 #ebbcba #c4a7e7 #9ccfd8 #f6c177 #eb6f92",
  "Gruvbox Dark":
    "#282828 #32302f #504945 #ebdbb2 #b5a690 #504945 #fe8019 #8ec07c #b8bb26 #fabd2f #fb6a58",
  Nord: "#2e3440 #3b4252 #434c5e #e5e9f0 #adb7c9 #4c566a #88c0d0 #c9a6c3 #a3be8c #ebcb8b #e99ba2",
};

const root = document.documentElement;

function applyTheme(name) {
  if (!Object.hasOwn(themes, name)) return;
  themes[name]
    .split(" ")
    .forEach((color, i) => root.style.setProperty(`--${roles[i]}`, color));
  root.style.colorScheme = name === "Jig Light" ? "light" : "dark";
}

// storage can be blocked; the theme then lasts for this page only
function savedTheme() {
  try {
    return localStorage.getItem("jig-theme");
  } catch {
    return null;
  }
}
function saveTheme(name) {
  try {
    localStorage.setItem("jig-theme", name);
  } catch {}
}

applyTheme(savedTheme());
