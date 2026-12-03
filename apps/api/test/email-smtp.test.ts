import test, { after } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { pool } from "../src/db.js";
import {
  defaultEmailProviderName,
  emailProviderName,
  reconfigureMailFromEnv,
  sendEmail,
  sendTestEmail,
} from "../src/mailer.js";

/**
 * Part D #3 (Md, 3 Dec 2026): real email sending is config-ready. Log mode
 * stays the default until SMTP credentials are set; with SMTP_HOST + a sender
 * (and no explicit EMAIL_PROVIDER) mail goes out over SMTP. Proven here
 * against a minimal local SMTP server — no external service is contacted.
 */
const saved: Record<string, string | undefined> = {};
const KEYS = ["EMAIL_PROVIDER", "SMTP_HOST", "SMTP_PORT", "SMTP_FROM", "SMTP_USER", "SMTP_PASS", "SMTP_SECURE"];
for (const k of KEYS) saved[k] = process.env[k];
after(async () => {
  for (const k of KEYS) if (saved[k] === undefined) delete process.env[k];
  else process.env[k] = saved[k];
  reconfigureMailFromEnv();
  await pool.end();
});

function smtpServer(received: string[]) {
  return net.createServer((socket) => {
    let data = false;
    let buf = "";
    socket.write("220 local-test ESMTP\r\n");
    socket.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      let i: number;
      while ((i = buf.indexOf("\r\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (data) {
          if (line === ".") {
            data = false;
            socket.write("250 OK queued\r\n");
          } else received.push(line);
          continue;
        }
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === "EHLO" || cmd === "HELO") socket.write("250 local-test\r\n");
        else if (cmd === "MAIL" || cmd === "RCPT" || cmd === "RSET" || cmd === "NOOP") socket.write("250 OK\r\n");
        else if (cmd === "DATA") {
          data = true;
          socket.write("354 go ahead\r\n");
        } else if (cmd === "QUIT") {
          socket.write("221 bye\r\n");
          socket.end();
        } else socket.write("250 OK\r\n");
      }
    });
  });
}

test("EMAIL-01: the provider is log until SMTP is configured, then SMTP; an explicit EMAIL_PROVIDER wins", () => {
  assert.equal(defaultEmailProviderName({ NODE_ENV: "production" } as any), "");
  assert.equal(defaultEmailProviderName({ NODE_ENV: "development" } as any), "log");
  assert.equal(defaultEmailProviderName({ NODE_ENV: "production", SMTP_HOST: "smtp.example.test", SMTP_FROM: "no-reply@example.test" } as any), "smtp");
  assert.equal(defaultEmailProviderName({ NODE_ENV: "production", SMTP_HOST: "smtp.example.test", SMTP_USER: "user@example.test" } as any), "smtp");
  assert.equal(defaultEmailProviderName({ NODE_ENV: "production", SMTP_HOST: "smtp.example.test" } as any), "", "a host without a sender is not enough");
  assert.equal(defaultEmailProviderName({ EMAIL_PROVIDER: "log", SMTP_HOST: "h", SMTP_FROM: "f@x.test" } as any), "log");
});

test("EMAIL-02: with SMTP settings a real message is delivered over SMTP (local test server)", async () => {
  const received: string[] = [];
  const server = smtpServer(received);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    delete process.env.EMAIL_PROVIDER;
    process.env.SMTP_HOST = "127.0.0.1";
    process.env.SMTP_PORT = String((server.address() as net.AddressInfo).port);
    process.env.SMTP_FROM = "no-reply@digitalunion.test";
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    process.env.SMTP_SECURE = "false";
    reconfigureMailFromEnv();
    assert.equal(emailProviderName(), "smtp");
    const ok = await sendEmail({ to: "citizen@example.test", subject: "Synthetic subject", text: "Synthetic body line" });
    assert.equal(ok, true);
    assert.ok(received.some((l) => l.includes("Synthetic body line")), "the body reached the SMTP server");
    const t = await sendTestEmail("owner@example.test");
    assert.deepEqual(t, { sent: true, provider: "smtp" });
  } finally {
    server.close();
  }
});

test("EMAIL-03: an unreachable SMTP server gives the owner a reason, not a hang or a crash", async () => {
  delete process.env.EMAIL_PROVIDER;
  process.env.SMTP_HOST = "127.0.0.1";
  process.env.SMTP_PORT = "1"; // nothing listens on port 1
  process.env.SMTP_FROM = "no-reply@digitalunion.test";
  reconfigureMailFromEnv();
  const t = await sendTestEmail("owner@example.test");
  assert.equal(t.sent, false);
  assert.ok(t.reason && t.reason.length > 0);
  assert.equal(await sendEmail({ to: "c@example.test", subject: "s", text: "t" }), false);
});
