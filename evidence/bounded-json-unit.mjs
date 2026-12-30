import assert from "node:assert/strict";
import { readBoundedJson } from "../src/lib/server/plan-http.ts";

function jsonRequest(body, headers = {}) {
  return new Request("https://offline.test/api", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
  });
}

const valid = await readBoundedJson(jsonRequest('{"cityName":"成都"}'));
assert.equal(valid.ok, true);
assert.equal(valid.body.cityName, "成都");

const empty = await readBoundedJson(jsonRequest(""));
assert.equal(empty.ok, true);
assert.deepEqual(empty.body, {});

const chineseRaw = '{"cityName":"遂宁"}';
assert.ok(Buffer.byteLength(chineseRaw, "utf8") > chineseRaw.length);
const chineseLimited = await readBoundedJson(jsonRequest(chineseRaw), chineseRaw.length);
assert.equal(chineseLimited.ok, false, "必须按 UTF-8 字节而非 JavaScript 字符数限制");
assert.equal(chineseLimited.response.status, 413);

let readerCreated = false;
const preflightRequest = {
  headers: new Headers({ "content-length": "999999" }),
  body: {
    getReader() {
      readerCreated = true;
      throw new Error("预检失败不应创建 reader");
    },
  },
};
const preflight = await readBoundedJson(preflightRequest, 32);
assert.equal(preflight.ok, false);
assert.equal(preflight.response.status, 413);
assert.equal(readerCreated, false, "Content-Length 预检失败时不得读取流");

let cancelled = false;
let sent = 0;
const chunked = new ReadableStream({
  pull(controller) {
    sent += 1;
    controller.enqueue(new Uint8Array(6).fill(65));
  },
  cancel() {
    cancelled = true;
  },
});
const chunkedRequest = new Request("https://offline.test/api", {
  method: "POST",
  body: chunked,
  duplex: "half",
});
const overflow = await readBoundedJson(chunkedRequest, 8);
assert.equal(overflow.ok, false);
assert.equal(overflow.response.status, 413);
assert.equal(cancelled, true, "流式超限后必须立即取消后续读取");
assert.equal(sent, 2, "越过上限即停止，不能继续读完整包");

for (const raw of ["not-json", "[]", "null"]) {
  const result = await readBoundedJson(jsonRequest(raw));
  assert.equal(result.ok, false);
  assert.equal(result.response.status, 400);
}
const invalidUtf8 = new Request("https://offline.test/api", {
  method: "POST",
  body: new Uint8Array([0xff, 0xfe, 0xfd]),
});
const invalidEncoding = await readBoundedJson(invalidUtf8);
assert.equal(invalidEncoding.ok, false);
assert.equal(invalidEncoding.response.status, 400);

console.log("PASS 公共 JSON 请求体按真实字节限流，支持预检、流取消与非法输入拒绝");
