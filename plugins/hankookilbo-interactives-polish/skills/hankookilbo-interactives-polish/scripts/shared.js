/** shared.js — hankookilbo-interactives 와 함께 쓰는 스크립트를 한곳에서 불러온다 (저장소의 scripts/sync-interactives.mjs 가 맞춰 둔다) */
const path = require("path");
const { readText } = require("./html.js");

/** 결과물 폴더의 brief.json. 메모장으로 저장해 BOM 이 붙어도 읽는다 */
const readBrief = (dir) => JSON.parse(readText(path.join(dir, "brief.json")));

module.exports = {
  readBrief,
  ...require("./html.js"), ...require("./browser.js"), ...require("./serve.js"), ...require("./page_info.js"), ...require("./images.js"),
  TEMPLATE: path.join(__dirname, "..", "assets", "template", "index.html"),
  KEEP_PARTS: path.join(__dirname, "..", "assets", "keep-original", "common.html"),
};
