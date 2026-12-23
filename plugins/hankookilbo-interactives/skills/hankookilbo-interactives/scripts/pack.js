#!/usr/bin/env node
/**
 * pack.js — 최종 검사를 하고, 풀어서 그대로 올릴 수 있는 zip 을 만든다 (외부 의존성 없음)
 *
 *   node pack.js <프로젝트 폴더>
 *
 * self_check.js 가 하나라도 실패하면 만들지 않는다. zip 은 프로젝트 폴더 바로 옆에 <폴더 이름>.zip 으로 생기고,
 * 안에는 <폴더 이름>/ 폴더 하나와 올릴 파일만 들어 있다. 만든 뒤 다시 읽어 내용이 원본과 같은지 확인한다.
 */

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { spawnSync } = require("child_process");
const { listFiles, readInfo } = require("./page_info.js");
const { readText } = require("./html.js");

const UTF8_NAME = 0x800; // 한글 파일 이름이 Windows·Mac 에서 모두 제대로 풀리게 하는 표시
const DEFLATE = 8;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(data) {
  let crc = ~0;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 255] ^ (crc >>> 8);
  return ~crc >>> 0;
}

/** entries: [{ name, data }] → zip Buffer */
function buildZip(entries, date = new Date()) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const body = [];
  const directory = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name.normalize("NFC")); // Mac 은 한글을 자모로 풀어 저장하기도 한다. 합친 꼴로 맞춘다
    const packed = zlib.deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(UTF8_NAME, 6);
    local.writeUInt16LE(DEFLATE, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    local.copy(central, 6, 4, 30);
    central.writeUInt32LE(offset, 42);
    body.push(local, nameBytes, packed);
    directory.push(central, nameBytes);
    offset += local.length + nameBytes.length + packed.length;
  }
  const directoryBytes = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directoryBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...body, directoryBytes, end]);
}

/** zip Buffer → Map(name → data). 만든 것을 되읽어 확인할 때 쓴다 */
function readZip(zip) {
  const end = zip.length - 22;
  const files = new Map();
  let at = zip.readUInt32LE(end + 16);
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    const [crc, packedSize, nameSize, local] = [zip.readUInt32LE(at + 16), zip.readUInt32LE(at + 20), zip.readUInt16LE(at + 28), zip.readUInt32LE(at + 42)];
    const name = zip.toString("utf8", at + 46, at + 46 + nameSize);
    const data = zlib.inflateRawSync(zip.subarray(local + 30 + nameSize, local + 30 + nameSize + packedSize));
    if (crc32(data) !== crc) throw new Error(`zip 안의 ${name} 이 깨졌습니다`);
    files.set(name, data);
    at += 46 + nameSize;
  }
  return files;
}

/** 게시일을 받지 못해 만든 날로 채워 둔 상태인가 (hankookilbo-interactives-polish 의 brief.json) */
function isDateGuessed(rootDir) {
  const file = path.join(rootDir, "brief.json");
  return fs.existsSync(file) && !JSON.parse(readText(file)).date;
}

function main() {
  const folder = process.argv[2];
  if (!folder || !fs.existsSync(path.join(folder, "index.html"))) {
    console.error("사용법: node pack.js <프로젝트 폴더>");
    process.exit(1);
  }
  const rootDir = path.resolve(folder);
  const check = spawnSync(process.execPath, [path.join(__dirname, "self_check.js"), rootDir], { stdio: "inherit" });
  if (check.status !== 0) {
    console.error("검사를 통과하지 못해 zip 을 만들지 않았습니다. ✕ 항목을 고친 뒤 다시 실행하세요.");
    process.exit(1);
  }

  const name = path.basename(rootDir);
  const entries = listFiles(rootDir).map((f) => ({ name: `${name}/${f.name}`, data: fs.readFileSync(f.file) }));
  const zip = buildZip(entries);
  const packed = readZip(zip);
  for (const e of entries) if (!packed.get(e.name.normalize("NFC"))?.equals(e.data)) throw new Error(`zip 에 ${e.name} 이 제대로 들어가지 않았습니다`);
  const zipPath = path.join(path.dirname(rootDir), `${name}.zip`);
  try {
    fs.writeFileSync(zipPath, zip);
  } catch (e) {
    console.error(`✕ ${zipPath} 에 쓸 수 없습니다 (${e.code}). 다른 프로그램에서 이 zip 을 열어 두었으면 닫고 다시 실행하세요.`);
    process.exit(1);
  }

  const info = readInfo(rootDir);
  console.log(`✓ zip: ${zipPath} (${(zip.length / 1024 / 1024).toFixed(1)}MB, 파일 ${entries.length}개)`);
  for (const e of entries) console.log(`    ${e.name}`);
  console.log(`
[인터랙티브 게재 요청]
- 인터랙티브 제목: ${info.title}
- 희망 주소: ${info.url.replace(/\/$/, "")}
- 게시 희망 일시: ${info.postDate}${isDateGuessed(rootDir) ? " (확인 필요)" : ""}
- 외부 자료 연결: ${info.external.length ? `있음 (${info.external.map((e) => e.host).join(", ")})` : "없음"}
- 기사 키: ${info.newsId ?? "미입력"}
- 담당 기자·연락처: `);
}

module.exports = { buildZip, readZip };
if (require.main === module) main();
