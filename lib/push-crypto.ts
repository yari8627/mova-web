import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";
import { PushError, PushSubscriptionData, validatePushSubscription } from "./push-policy";

export const pushHash = (value: string) => createHash("sha256").update(value).digest("hex");
export type PushSealContext = { id: string; userId: string; deviceHash: string; keyVersion: number };

/** Server-only key ring. Never log parse errors or subscription plaintext. */
export class PushCipher {
  private keys = new Map<number, Buffer>();
  constructor(serialized: string | undefined, readonly version: number) {
    try {
      const parsed = JSON.parse(serialized || "null");
      if (!parsed || Array.isArray(parsed) || typeof parsed !== "object") throw Error();
      for (const [name, value] of Object.entries(parsed)) {
        if (!/^[1-9]\d{0,3}$/.test(name) || typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value)) throw Error();
        const key = Buffer.from(value, "base64url");
        if (key.length !== 32 || key.toString("base64url") !== value) throw Error();
        this.keys.set(Number(name), key);
      }
      if (!Number.isInteger(version) || !this.keys.has(version)) throw Error();
    } catch { throw new PushError(503, "Cifratura push non configurata."); }
  }
  private aad(c: PushSealContext) { return Buffer.from(JSON.stringify(["nami-push-v2", c.id, c.userId, c.deviceHash, c.keyVersion])); }
  seal(data: PushSubscriptionData, c: PushSealContext) {
    const key = this.keys.get(c.keyVersion);
    if (!key) throw new PushError(503, "Versione cifratura non disponibile.");
    const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(this.aad(c));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(data), "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
  }
  open(value: string, c: PushSealContext): PushSubscriptionData {
    try {
      const key = this.keys.get(c.keyVersion), bytes = Buffer.from(value, "base64url");
      if (!key || bytes.length < 29 || bytes.length > 16384 || bytes.toString("base64url") !== value) throw Error();
      const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
      decipher.setAAD(this.aad(c)); decipher.setAuthTag(bytes.subarray(12, 28));
      return validatePushSubscription(JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8")));
    } catch { throw new PushError(503, "Sottoscrizione push non utilizzabile. Disattiva e riattiva le notifiche."); }
  }
}
