"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { getBuildConfig } = require("./build-config.cjs");
const valid = {TRIOZ_DESKTOP_APP_URL:"https://client.example.invalid/",TRIOZ_DESKTOP_UPDATE_URL:"https://updates.example.invalid/releases"};
test("both URLs are required and no old default is used", () => {
  assert.throws(() => getBuildConfig({}));
  assert.throws(() => getBuildConfig({TRIOZ_DESKTOP_APP_URL:valid.TRIOZ_DESKTOP_APP_URL}));
  assert.deepEqual(getBuildConfig(valid), {appOrigin:"https://client.example.invalid",updateUrl:"https://updates.example.invalid/releases/"});
});
test("rejects unsafe origins and feeds", () => {
  for (const app of ["http://example.invalid","https://@example.invalid","https://example.invalid/path","https://example.invalid?x=1","file:///x"]) assert.throws(() => getBuildConfig({...valid,TRIOZ_DESKTOP_APP_URL:app}));
  for (const feed of ["http://example.invalid/x","https://user@example.invalid/x","https://example.invalid/a/../b","https://example.invalid/a%2fb","https://example.invalid/x?key=secret"]) assert.throws(() => getBuildConfig({...valid,TRIOZ_DESKTOP_UPDATE_URL:feed}));
});
