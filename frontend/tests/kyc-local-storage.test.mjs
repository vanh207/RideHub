import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const storage = new Map();
globalThis.localStorage = {
  getItem(key) {
    return storage.get(key) ?? null;
  },
  setItem(key, value) {
    storage.set(key, String(value));
  },
};
const { sanitizeStoredKycApprovals, stripEmbeddedKycImages } = require("../js/auth-rbac.js");

test("embedded KYC image fields are removed without changing non-image fields", () => {
  const record = {
    cccdFrontPhotoUrl: "data:image/jpeg;base64,private",
    cccdBackPhotoUrl: "blob:https://ridehub.test/legacy",
    licenseFrontPhotoUrl: "/private-uploads/kyc/licence.jpg",
    name: "Test User",
  };
  assert.equal(
    stripEmbeddedKycImages(record, [
      "cccdFrontPhotoUrl",
      "cccdBackPhotoUrl",
      "licenseFrontPhotoUrl",
    ]),
    true,
  );
  assert.equal(record.cccdFrontPhotoUrl, "");
  assert.equal(record.cccdBackPhotoUrl, "");
  assert.equal(record.licenseFrontPhotoUrl, "/private-uploads/kyc/licence.jpg");
  assert.equal(record.name, "Test User");
});

test("legacy approval images are scrubbed from localStorage on startup", () => {
  storage.set(
    "ridehub_admin_kyc_approvals",
    JSON.stringify([
      {
        id: "KYC-1",
        cccdFront: "data:image/png;base64,private",
        selfie: "blob:https://ridehub.test/legacy",
        licenseFront: "/private-uploads/kyc/licence.jpg",
        status: "PENDING",
      },
    ]),
  );
  sanitizeStoredKycApprovals();
  const [entry] = JSON.parse(storage.get("ridehub_admin_kyc_approvals"));
  assert.equal(entry.cccdFront, "");
  assert.equal(entry.selfie, "");
  assert.equal(entry.licenseFront, "/private-uploads/kyc/licence.jpg");
  assert.equal(entry.status, "PENDING");
});
