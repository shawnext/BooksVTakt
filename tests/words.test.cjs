const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const script = fs.readFileSync(path.resolve(__dirname, "../extension/words.js"), "utf8");
const { Matcher, tokens } = vm.runInNewContext(script + "\nYbrWords");

test("normalization preserves offsets including stress, soft hyphens and ё", () => {
  const text = "— Всё, что я уви\u0301дел, за\u00adпомнил.";
  const words = tokens(text);
  assert.deepEqual(Array.from(words, w => w.key), ["все", "что", "я", "увидел", "запомнил"]);
  const match = new Matcher(words);
  const index = match.accept("все что я увидел", false);
  assert.equal(text.slice(words[index].start, words[index].end), "уви\u0301дел");
  assert.equal(match.accept("все что я увидел запомнил", true), 4);
});

test("repeated phrases wait for context, partial results do not advance twice", () => {
  const match = new Matcher(tokens("Вышло солнце утром. Вышло солнце днём. За окном летели птицы."));
  assert.equal(match.accept("вышло солнце", false), -1);
  assert.equal(match.accept("вышло солнце днем", false), 5);
  assert.equal(match.accept("вышло солнце днем", true), -1);
  assert.equal(match.accept("за", false), 6);
  assert.equal(match.accept("за", false), -1);
  assert.equal(match.accept("за окном летели", false), 8);
  assert.equal(match.accept("за окном", false), -1);
  assert.equal(match.accept("за окном летели птицы", true), 9);
  match.reset();
  assert.equal(match.accept("вышло солнце утром", false), 2);
});

test("an isolated recognition error cannot anchor a distant paragraph", () => {
  const match = new Matcher(tokens("Дорожные размышления мои были не очень приятны. Да хранит вас господь."));
  assert.equal(match.accept("дороги", false), -1);
  assert.equal(match.accept("дороги вас господь", false), -1);
  assert.equal(match.accept("дорожные размышления", false), 1);
  assert.equal(match.accept("дорожные размышления были", false), 3);
  assert.equal(match.accept("размышления были ну не очень приятны", true), 6);
});

test("a full lesson needs more than an initial pair of words before scrolling", () => {
  const words = tokens("Много лет назад. ".repeat(200) + "Семейное счастье начинается дома.");
  const match = new Matcher(words);
  assert.equal(match.accept("семейное счастье", false), -1);
  assert.equal(match.accept("семейное счастье начинается", false), words.length - 2);
});

test("a transient partial cannot pull the marker away from the current line", () => {
  const words = tokens("Вышло яркое солнце над поляной. " +
    "Рано утром мы отправились по длинной дороге к далёкому побережью. " +
    "Над морем медленно плыли белые облака.");
  const match = new Matcher(words);
  assert.equal(match.accept("вышло яркое солнце", false), 2);
  assert.equal(match.accept("над морем медленно плыли", false), -1);
  assert.equal(match.accept("вышло яркое солнце над поляной", false), 4);
  assert.equal(match.accept("над морем медленно плыли", false), -1);
  assert.equal(match.accept("над морем медленно плыли белые", false), words.length - 2);
  match.reset();
  assert.equal(match.accept("вышло яркое солнце", false), 2);
});

test("chapter search waits for distinct speech and never moves a candidate's cursor", () => {
  const current = new Matcher(tokens("Далеко за городом был лес."));
  const first = { matcher: new Matcher(tokens("Вышло яркое солнце над поляной.")) };
  const second = { matcher: new Matcher(tokens("Вышло яркое солнце над рекой.")) };
  const chapters = [first, second];
  current.accept("вышло яркое", false);
  assert.equal(current.elsewhere(chapters), null);
  current.accept("вышло яркое солнце", false);
  assert.equal(current.elsewhere(chapters), null);
  current.accept("вышло яркое солнце над рекой", false);
  const found = current.elsewhere(chapters);
  assert.equal(found.chapter, second);
  assert.equal(found.index, 4);
  assert.equal(first.matcher.cursor, -1);
  assert.equal(second.matcher.cursor, -1);
  current.reset();
  assert.equal(current.elsewhere(chapters), null);
});

test("a new phrase in the same track can move to another chapter after a local match", () => {
  const current = new Matcher(tokens("Далеко за городом был лес."));
  const next = { matcher: new Matcher(tokens("На рассвете тихо падал снег.")) };
  assert.equal(current.accept("далеко за городом", true), 2);
  current.accept("на рассвете тихо падал снег", false);
  assert.equal(current.elsewhere([next]), null);
  current.accept("на рассвете тихо падал снег", true);
  assert.equal(current.elsewhere([next]).index, 4);
});
